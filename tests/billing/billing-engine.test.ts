import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type Stripe from 'stripe';
import { verifyPaddleSignature, verifyStandardWebhookSignature } from '../../server/billing/crypto';
import { normalizeDodoEvent } from '../../server/billing/adapters/dodoAdapter';
import { normalizePaddleEvent } from '../../server/billing/adapters/paddleAdapter';
import { normalizeStripeEvent } from '../../server/billing/adapters/stripeAdapter';
import { applyNormalizedBillingEvent, processWebhook, setBillingPrisma } from '../../server/billing/service';
import { normalizePlanId } from '../../server/billing/types';

function signStandardWebhook(rawBody: string, id: string, ts: number, secret: string): string {
  const stripped = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  const sig = crypto
    .createHmac('sha256', Buffer.from(stripped, 'base64'))
    .update(`${id}.${ts}.${rawBody}`, 'utf8')
    .digest('base64');
  return `v1,${sig}`;
}

function signPaddleWebhook(rawBody: string, ts: number, secret: string): string {
  const h1 = crypto.createHmac('sha256', secret).update(`${ts}:${rawBody}`, 'utf8').digest('hex');
  return `ts=${ts};h1=${h1}`;
}

function testPlanNormalization() {
  assert.equal(normalizePlanId('pro'), 'pro_monthly');
  assert.equal(normalizePlanId('counselor'), 'counselor_monthly');
  assert.equal(normalizePlanId('pro_monthly'), 'pro_monthly');
  assert.equal(normalizePlanId('pro_season_pass'), 'pro_season_pass');
  assert.equal(normalizePlanId('counselor_monthly'), 'counselor_monthly');
  assert.equal(normalizePlanId('invalid_plan'), null);
}

function testDodoSignatureVerification() {
  const secret = `whsec_${Buffer.from('dodo-super-secret-key').toString('base64')}`;
  const rawBody = JSON.stringify({ type: 'payment.succeeded', data: { payment_id: 'pay_1' } });
  const nowSec = Math.floor(Date.now() / 1000);
  const webhookId = 'msg_01JTEST';
  const validSig = signStandardWebhook(rawBody, webhookId, nowSec, secret);

  assert.equal(
    verifyStandardWebhookSignature(
      Buffer.from(rawBody),
      {
        'webhook-id': webhookId,
        'webhook-timestamp': String(nowSec),
        'webhook-signature': validSig,
      },
      secret,
    ),
    true,
    'valid Dodo Standard Webhook signature should verify',
  );

  assert.equal(
    verifyStandardWebhookSignature(
      Buffer.from(rawBody),
      {
        'webhook-id': webhookId,
        'webhook-timestamp': String(nowSec),
        'webhook-signature': validSig,
      },
      `whsec_${Buffer.from('wrong-secret').toString('base64')}`,
    ),
    false,
    'wrong Dodo secret should fail verification',
  );

  assert.equal(
    verifyStandardWebhookSignature(
      Buffer.from(`${rawBody} `),
      {
        'webhook-id': webhookId,
        'webhook-timestamp': String(nowSec),
        'webhook-signature': validSig,
      },
      secret,
    ),
    false,
    'tampered Dodo payload should fail verification',
  );

  const expiredTs = nowSec - 600;
  const expiredSig = signStandardWebhook(rawBody, webhookId, expiredTs, secret);
  assert.equal(
    verifyStandardWebhookSignature(
      Buffer.from(rawBody),
      {
        'webhook-id': webhookId,
        'webhook-timestamp': String(expiredTs),
        'webhook-signature': expiredSig,
      },
      secret,
    ),
    false,
    'expired Dodo timestamp should fail verification',
  );
}

function testPaddleSignatureVerification() {
  const secret = 'pdl_ntfset_test_secret_123';
  const rawBody = JSON.stringify({ event_id: 'evt_1', event_type: 'transaction.completed', data: {} });
  const nowSec = Math.floor(Date.now() / 1000);
  const validHeader = signPaddleWebhook(rawBody, nowSec, secret);

  assert.equal(
    verifyPaddleSignature(Buffer.from(rawBody), validHeader, secret),
    true,
    'valid Paddle signature should verify',
  );
  assert.equal(
    verifyPaddleSignature(Buffer.from(rawBody), validHeader, 'wrong_secret'),
    false,
    'wrong Paddle secret should fail verification',
  );
  assert.equal(
    verifyPaddleSignature(Buffer.from(`${rawBody}!`), validHeader, secret),
    false,
    'tampered Paddle payload should fail verification',
  );

  const expiredTs = nowSec - 600;
  const expiredHeader = signPaddleWebhook(rawBody, expiredTs, secret);
  assert.equal(
    verifyPaddleSignature(Buffer.from(rawBody), expiredHeader, secret),
    false,
    'expired Paddle timestamp should fail verification',
  );
}

function testEventNormalization() {
  process.env.STRIPE_COUNSELOR_PRICE_ID = 'price_stripe_counselor';
  process.env.DODO_COUNSELOR_PRODUCT_ID = 'prod_dodo_counselor';
  process.env.PADDLE_COUNSELOR_PRICE_ID = 'pri_paddle_counselor';

  const dodoSeasonPass = normalizeDodoEvent(
    {
      type: 'payment.succeeded',
      data: {
        payment_id: 'pay_season_1',
        customer: { customer_id: 'cus_dodo_1' },
        metadata: { userId: 'u1', planId: 'pro_season_pass' },
      },
    },
    'wh_dodo_1',
  );
  assert.equal(dodoSeasonPass.kind, 'checkout.completed');
  if (dodoSeasonPass.kind === 'checkout.completed') {
    assert.equal(dodoSeasonPass.billingMode, 'one_time');
    assert.equal(dodoSeasonPass.planId, 'pro_season_pass');
  }

  const dodoUpgrade = normalizeDodoEvent(
    {
      type: 'subscription.updated',
      data: {
        subscription_id: 'sub_dodo_1',
        product_id: 'prod_dodo_counselor',
        status: 'active',
        next_billing_date: '2027-01-01T00:00:00Z',
      },
    },
    'wh_dodo_2',
  );
  assert.equal(dodoUpgrade.kind, 'subscription.updated');
  if (dodoUpgrade.kind === 'subscription.updated') {
    assert.equal(dodoUpgrade.planId, 'counselor_monthly');
  }

  const dodoFailed = normalizeDodoEvent(
    {
      type: 'subscription.on_hold',
      data: { subscription_id: 'sub_dodo_1' },
    },
    'wh_dodo_3',
  );
  assert.equal(dodoFailed.kind, 'payment.failed');

  const dodoCanceled = normalizeDodoEvent(
    {
      type: 'subscription.cancelled',
      data: { subscription_id: 'sub_dodo_1' },
    },
    'wh_dodo_4',
  );
  assert.equal(dodoCanceled.kind, 'subscription.canceled');

  const paddleSeasonPass = normalizePaddleEvent({
    event_id: 'evt_paddle_1',
    event_type: 'transaction.completed',
    data: {
      customer_id: 'ctm_1',
      custom_data: { userId: 'u2', planId: 'pro_season_pass' },
    },
  });
  assert.equal(paddleSeasonPass.kind, 'checkout.completed');
  if (paddleSeasonPass.kind === 'checkout.completed') {
    assert.equal(paddleSeasonPass.billingMode, 'one_time');
    assert.equal(paddleSeasonPass.planId, 'pro_season_pass');
  }

  const paddleUpgrade = normalizePaddleEvent({
    event_id: 'evt_paddle_2',
    event_type: 'subscription.updated',
    data: {
      id: 'sub_paddle_1',
      status: 'active',
      items: [{ price: { id: 'pri_paddle_counselor' } }],
      scheduled_change: { action: 'cancel' },
    },
  });
  assert.equal(paddleUpgrade.kind, 'subscription.updated');
  if (paddleUpgrade.kind === 'subscription.updated') {
    assert.equal(paddleUpgrade.planId, 'counselor_monthly');
    assert.equal(paddleUpgrade.cancelAtPeriodEnd, true);
  }

  const paddleFailed = normalizePaddleEvent({
    event_id: 'evt_paddle_3',
    event_type: 'subscription.past_due',
    data: { id: 'sub_paddle_1' },
  });
  assert.equal(paddleFailed.kind, 'payment.failed');

  const paddleCanceled = normalizePaddleEvent({
    event_id: 'evt_paddle_4',
    event_type: 'subscription.canceled',
    data: { id: 'sub_paddle_1' },
  });
  assert.equal(paddleCanceled.kind, 'subscription.canceled');

  const stripeSeasonPass = normalizeStripeEvent({
    id: 'evt_stripe_1',
    type: 'checkout.session.completed',
    data: {
      object: {
        customer: 'cus_stripe_1',
        mode: 'payment',
        payment_status: 'paid',
        metadata: { userId: 'u3', planId: 'pro_season_pass' },
      },
    },
  } as unknown as Stripe.Event);
  assert.equal(stripeSeasonPass.kind, 'checkout.completed');
  if (stripeSeasonPass.kind === 'checkout.completed') {
    assert.equal(stripeSeasonPass.billingMode, 'one_time');
    assert.equal(stripeSeasonPass.planId, 'pro_season_pass');
  }

  const stripeUnpaidCheckout = normalizeStripeEvent({
    id: 'evt_stripe_unpaid',
    type: 'checkout.session.completed',
    data: {
      object: {
        customer: 'cus_stripe_unpaid',
        mode: 'payment',
        payment_status: 'unpaid',
        metadata: { userId: 'u3', planId: 'pro_season_pass' },
      },
    },
  } as unknown as Stripe.Event);
  assert.equal(stripeUnpaidCheckout.kind, 'ignored');

  const stripeUpgrade = normalizeStripeEvent({
    id: 'evt_stripe_2',
    type: 'customer.subscription.updated',
    data: {
      object: {
        id: 'sub_stripe_1',
        customer: 'cus_stripe_1',
        status: 'active',
        cancel_at_period_end: false,
        items: { data: [{ price: { id: 'price_stripe_counselor' }, current_period_end: 1800000000 }] },
      },
    },
  } as unknown as Stripe.Event);
  assert.equal(stripeUpgrade.kind, 'subscription.updated');
  if (stripeUpgrade.kind === 'subscription.updated') {
    assert.equal(stripeUpgrade.planId, 'counselor_monthly');
    assert.ok(stripeUpgrade.currentPeriodEnd instanceof Date);
  }

  const stripeFailed = normalizeStripeEvent({
    id: 'evt_stripe_3',
    type: 'invoice.payment_failed',
    data: { object: { subscription: 'sub_stripe_1', customer: 'cus_stripe_1' } },
  } as unknown as Stripe.Event);
  assert.equal(stripeFailed.kind, 'payment.failed');

  const stripeCanceled = normalizeStripeEvent({
    id: 'evt_stripe_4',
    type: 'customer.subscription.deleted',
    data: { object: { id: 'sub_stripe_1', customer: 'cus_stripe_1' } },
  } as unknown as Stripe.Event);
  assert.equal(stripeCanceled.kind, 'subscription.canceled');
}

function createMockPrisma() {
  const users = new Map<string, { id: string; role: string; subscriptionStatus: string; subscriptionEndsAt: Date | null }>([
    ['u1', { id: 'u1', role: 'FREE', subscriptionStatus: 'none', subscriptionEndsAt: null }],
  ]);
  const subs = new Map<
    string,
    {
      id: string;
      userId: string;
      provider: string;
      providerCustomerId: string;
      providerSubscriptionId: string | null;
      planType: string;
      billingMode: string;
      status: string;
      currentPeriodEnd: Date | null;
      cancelAtPeriodEnd: boolean;
    }
  >();
  const events = new Set<string>();
  const history: Array<Record<string, unknown>> = [];

  const mock = {
    billingWebhookEvent: {
      async findUnique({ where }: { where: { provider_providerEventId: { provider: string; providerEventId: string } } }) {
        const key = `${where.provider_providerEventId.provider}:${where.provider_providerEventId.providerEventId}`;
        return events.has(key) ? { id: key } : null;
      },
      async create({ data }: { data: { provider: string; providerEventId: string } }) {
        const key = `${data.provider}:${data.providerEventId}`;
        events.add(key);
        return { id: key, ...data };
      },
    },
    billingSubscription: {
      async findUnique({ where }: { where: Record<string, Record<string, string>> }) {
        if (where.userId_provider) {
          return subs.get(`${where.userId_provider.userId}:${where.userId_provider.provider}`) ?? null;
        }
        if (where.provider_providerSubscriptionId) {
          const { provider, providerSubscriptionId } = where.provider_providerSubscriptionId;
          for (const sub of subs.values()) {
            if (sub.provider === provider && sub.providerSubscriptionId === providerSubscriptionId) return sub;
          }
        }
        return null;
      },
      async findFirst({ where }: { where: { provider?: string; providerCustomerId?: string } }) {
        for (const sub of subs.values()) {
          if (
            (!where.provider || sub.provider === where.provider) &&
            (!where.providerCustomerId || sub.providerCustomerId === where.providerCustomerId)
          ) {
            return sub;
          }
        }
        return null;
      },
      async upsert({
        where,
        create,
        update,
      }: {
        where: { userId_provider: { userId: string; provider: string } };
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      }) {
        const key = `${where.userId_provider.userId}:${where.userId_provider.provider}`;
        const existing = subs.get(key);
        const next = existing
          ? { ...existing, ...update }
          : { id: `sub_row_${subs.size + 1}`, ...(create as object) };
        subs.set(key, next as typeof existing & object);
        return next;
      },
      async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) {
        for (const [key, sub] of subs.entries()) {
          if (sub.id === where.id) {
            const next = { ...sub, ...data };
            subs.set(key, next);
            return next;
          }
        }
        throw new Error('Subscription not found');
      },
    },
    user: {
      async findUnique({ where }: { where: { id: string } }) {
        return users.get(where.id) ?? null;
      },
      async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) {
        const user = users.get(where.id);
        if (!user) throw new Error('User not found');
        const next = { ...user, ...data };
        users.set(where.id, next);
        return next;
      },
    },
    subscriptionHistory: {
      async create({ data }: { data: Record<string, unknown> }) {
        history.push(data);
        return data;
      },
    },
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(mock);
    },
  };

  return { mock: mock as unknown as PrismaClient, users, subs, events, history };
}

async function testTransactionalIdempotencyAndRoleSync() {
  const { mock, users, subs, history } = createMockPrisma();
  setBillingPrisma(mock);

  const secret = `whsec_${Buffer.from('dodo-idempotency-secret').toString('base64')}`;
  process.env.DODO_WEBHOOK_SECRET = secret;
  const nowSec = Math.floor(Date.now() / 1000);
  const rawBody = JSON.stringify({
    type: 'payment.succeeded',
    data: {
      payment_id: 'pay_pass_1',
      customer: { customer_id: 'cus_dodo_u1' },
      metadata: { userId: 'u1', planId: 'pro_season_pass' },
    },
  });
  const headers = {
    'webhook-id': 'msg_season_pass_001',
    'webhook-timestamp': String(nowSec),
    'webhook-signature': signStandardWebhook(rawBody, 'msg_season_pass_001', nowSec, secret),
  };

  const first = await processWebhook('dodo', Buffer.from(rawBody), headers);
  assert.equal(first.duplicate, false, 'first delivery must process event');
  assert.equal(users.get('u1')?.role, 'PRO', 'season pass grants PRO role');
  assert.equal(users.get('u1')?.subscriptionStatus, 'active');
  const endsAt = users.get('u1')?.subscriptionEndsAt;
  assert.ok(endsAt instanceof Date, 'season pass sets subscriptionEndsAt');
  const daysRemaining = (endsAt.getTime() - Date.now()) / 86_400_000;
  assert.ok(daysRemaining > 179 && daysRemaining <= 180.1, 'season pass duration must be 180 days');
  assert.equal(history.length, 1, 'first delivery records one history entry');

  const replay = await processWebhook('dodo', Buffer.from(rawBody), headers);
  assert.equal(replay.duplicate, true, 'duplicate webhook eventId must be ignored');
  assert.equal(history.length, 1, 'duplicate replay must not create duplicate history rows');

  await applyNormalizedBillingEvent({
    kind: 'checkout.completed',
    provider: 'dodo',
    eventId: 'msg_sub_start_002',
    eventType: 'subscription.active',
    userId: 'u1',
    customerId: 'cus_dodo_u1',
    subscriptionId: 'sub_dodo_u1',
    planId: 'pro_monthly',
    billingMode: 'subscription',
    status: 'active',
  });
  assert.equal(subs.get('u1:dodo')?.providerSubscriptionId, 'sub_dodo_u1');

  await applyNormalizedBillingEvent({
    kind: 'subscription.updated',
    provider: 'dodo',
    eventId: 'msg_sub_upgrade_003',
    eventType: 'subscription.updated',
    subscriptionId: 'sub_dodo_u1',
    planId: 'counselor_monthly',
    status: 'active',
  });
  assert.equal(users.get('u1')?.role, 'COUNSELOR', 'plan upgrade must sync User.role to COUNSELOR');

  await applyNormalizedBillingEvent({
    kind: 'payment.failed',
    provider: 'dodo',
    eventId: 'msg_sub_fail_004',
    eventType: 'subscription.on_hold',
    subscriptionId: 'sub_dodo_u1',
  });
  assert.equal(users.get('u1')?.subscriptionStatus, 'past_due', 'payment failure must mark past_due');

  await applyNormalizedBillingEvent({
    kind: 'subscription.canceled',
    provider: 'dodo',
    eventId: 'msg_sub_cancel_005',
    eventType: 'subscription.cancelled',
    subscriptionId: 'sub_dodo_u1',
  });
  assert.equal(users.get('u1')?.role, 'FREE', 'cancellation must downgrade role to FREE');
  assert.equal(users.get('u1')?.subscriptionStatus, 'canceled');

  users.set('admin_u1', { id: 'admin_u1', role: 'ADMIN', subscriptionStatus: 'none', subscriptionEndsAt: null });
  await applyNormalizedBillingEvent({
    kind: 'checkout.completed',
    provider: 'dodo',
    eventId: 'msg_admin_checkout_006',
    eventType: 'subscription.active',
    userId: 'admin_u1',
    customerId: 'cus_dodo_admin',
    subscriptionId: 'sub_dodo_admin',
    planId: 'pro_monthly',
    billingMode: 'subscription',
    status: 'active',
  });
  assert.equal(users.get('admin_u1')?.role, 'ADMIN', 'checkout activation must preserve ADMIN role');
  assert.equal(users.get('admin_u1')?.subscriptionStatus, 'active');

  await applyNormalizedBillingEvent({
    kind: 'subscription.canceled',
    provider: 'dodo',
    eventId: 'msg_admin_cancel_007',
    eventType: 'subscription.cancelled',
    subscriptionId: 'sub_dodo_admin',
  });
  assert.equal(users.get('admin_u1')?.role, 'ADMIN', 'subscription cancellation must preserve ADMIN role');
  assert.equal(users.get('admin_u1')?.subscriptionStatus, 'canceled');
}

async function main() {
  testPlanNormalization();
  testDodoSignatureVerification();
  testPaddleSignatureVerification();
  testEventNormalization();
  await testTransactionalIdempotencyAndRoleSync();
  console.log('ALL BILLING ENGINE TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
