/**
 * @intent: Multi-provider billing orchestration, atomic webhook idempotency, and User role/entitlement synchronization (PRD-507).
 * @adr-decision: [ADR-004] All provider webhooks pass through a single transactional state machine backed by BillingWebhookEvent idempotency.
 * @hard-gate: Require `setBillingPrisma()` before handling requests; execute all webhook mutations inside `prisma.$transaction`.
 */
import type { PrismaClient } from '@prisma/client';
import {
  PLAN_CATALOG,
  isBillingProviderId,
  normalizePlanId,
  type BillingProviderAdapter,
  type BillingProviderId,
  type NormalizedBillingEvent,
  type PlanId,
  type WebhookHeaders,
} from './types';
import { DodoBillingAdapter } from './adapters/dodoAdapter';
import { PaddleBillingAdapter } from './adapters/paddleAdapter';
import { StripeBillingAdapter } from './adapters/stripeAdapter';

const DAY_MS = 86_400_000;
const TERMINAL_SUBSCRIPTION_STATUSES = new Set(['canceled', 'cancelled', 'unpaid', 'expired', 'incomplete_expired']);

let prismaInstance: PrismaClient | null = null;

const ADAPTERS: Record<BillingProviderId, BillingProviderAdapter> = {
  dodo: new DodoBillingAdapter(),
  paddle: new PaddleBillingAdapter(),
  stripe: new StripeBillingAdapter(),
};

export function setBillingPrisma(prisma: PrismaClient): void {
  prismaInstance = prisma;
}

function getPrisma(): PrismaClient {
  if (!prismaInstance) {
    throw new Error('[Billing] Prisma client not initialized — call setBillingPrisma() first');
  }
  return prismaInstance;
}

export function getBillingAdapter(providerId: BillingProviderId): BillingProviderAdapter {
  return ADAPTERS[providerId];
}

export function getActiveProviderId(): BillingProviderId {
  const configured = process.env.BILLING_PROVIDER?.trim().toLowerCase();
  if (configured && isBillingProviderId(configured)) {
    return configured;
  }
  if (ADAPTERS.stripe.isConfigured() && !ADAPTERS.dodo.isConfigured()) {
    return 'stripe';
  }
  return 'dodo';
}

export function getBillingPublicConfig() {
  const provider = getActiveProviderId();
  const adapter = getBillingAdapter(provider);
  return {
    provider,
    configured: adapter.isConfigured(),
    plans: Object.values(PLAN_CATALOG),
  };
}

export async function createCheckout(
  userId: string,
  email: string,
  rawPlanType: string,
  successUrl: string,
  cancelUrl: string,
  providerOverride?: BillingProviderId,
): Promise<{ checkoutUrl: string; provider: BillingProviderId }> {
  const planId = normalizePlanId(rawPlanType);
  if (!planId) {
    throw new Error('INVALID_PLAN');
  }

  const provider = providerOverride ?? getActiveProviderId();
  const adapter = getBillingAdapter(provider);
  const prisma = getPrisma();

  const existing = await prisma.billingSubscription.findUnique({
    where: { userId_provider: { userId, provider } },
  });

  const result = await adapter.createCheckoutSession({
    userId,
    email,
    planId,
    existingCustomerId: existing?.providerCustomerId,
    successUrl,
    cancelUrl,
  });

  if (result.customerId) {
    await prisma.billingSubscription.upsert({
      where: { userId_provider: { userId, provider } },
      create: {
        userId,
        provider,
        providerCustomerId: result.customerId,
        planType: planId,
        billingMode: PLAN_CATALOG[planId].mode,
        status: existing?.status || 'incomplete',
      },
      update: {
        providerCustomerId: result.customerId,
      },
    });
  }

  return { checkoutUrl: result.checkoutUrl, provider };
}

export async function createPortal(userId: string, returnUrl?: string): Promise<string> {
  const prisma = getPrisma();
  const resolvedReturnUrl = returnUrl || `${process.env.FRONTEND_URL || 'http://localhost:38030'}/subscription`;

  const sub = await prisma.billingSubscription.findFirst({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
  });

  if (sub?.providerCustomerId && isBillingProviderId(sub.provider)) {
    const adapter = getBillingAdapter(sub.provider);
    return adapter.createPortalSession(sub.providerCustomerId, resolvedReturnUrl);
  }

  const legacySub = await prisma.stripeSubscription.findFirst({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
  });
  if (legacySub?.stripeCustomerId) {
    return ADAPTERS.stripe.createPortalSession(legacySub.stripeCustomerId, resolvedReturnUrl);
  }

  throw new Error('NO_SUBSCRIPTION');
}

export async function getSubscriptionStatus(userId: string) {
  const prisma = getPrisma();
  const [sub, user] = await Promise.all([
    prisma.billingSubscription.findFirst({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, subscriptionStatus: true, subscriptionEndsAt: true },
    }),
  ]);

  if (sub) {
    return {
      status: sub.status || user?.subscriptionStatus || 'none',
      planType: sub.planType,
      provider: sub.provider,
      billingMode: sub.billingMode,
      currentPeriodEnd: (sub.currentPeriodEnd ?? user?.subscriptionEndsAt)?.toISOString() || null,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      role: user?.role || 'FREE',
    };
  }

  const legacySub = await prisma.stripeSubscription.findFirst({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
  });

  return {
    status: legacySub?.status || user?.subscriptionStatus || 'none',
    planType: legacySub?.planType || null,
    provider: legacySub ? 'stripe' : null,
    billingMode: legacySub ? 'subscription' : null,
    currentPeriodEnd: (legacySub?.currentPeriodEnd ?? user?.subscriptionEndsAt)?.toISOString() || null,
    cancelAtPeriodEnd: legacySub?.cancelAtPeriodEnd ?? false,
    role: user?.role || 'FREE',
  };
}

type TxClient = Pick<PrismaClient, 'billingSubscription' | 'billingWebhookEvent' | 'user' | 'subscriptionHistory'>;

async function findSubscriptionForEvent(
  tx: TxClient,
  provider: BillingProviderId,
  subscriptionId?: string,
  userId?: string,
  customerId?: string,
) {
  if (subscriptionId) {
    const bySub = await tx.billingSubscription.findUnique({
      where: { provider_providerSubscriptionId: { provider, providerSubscriptionId: subscriptionId } },
    });
    if (bySub) return bySub;
  }
  if (userId) {
    const byUser = await tx.billingSubscription.findUnique({
      where: { userId_provider: { userId, provider } },
    });
    if (byUser) return byUser;
  }
  if (customerId) {
    return tx.billingSubscription.findFirst({
      where: { provider, providerCustomerId: customerId },
    });
  }
  return null;
}

function computePeriodEnd(planId: PlanId, providedEnd?: Date | null): Date | null {
  const plan = PLAN_CATALOG[planId];
  if (plan.durationDays) {
    return new Date(Date.now() + plan.durationDays * DAY_MS);
  }
  return providedEnd ?? null;
}

export async function applyNormalizedBillingEvent(
  event: NormalizedBillingEvent,
  prismaOverride?: PrismaClient,
): Promise<{ received: true; duplicate: boolean; eventId: string }> {
  const prisma = prismaOverride ?? getPrisma();

  const existingEvent = await prisma.billingWebhookEvent.findUnique({
    where: {
      provider_providerEventId: {
        provider: event.provider,
        providerEventId: event.eventId,
      },
    },
  });

  if (existingEvent) {
    return { received: true, duplicate: true, eventId: event.eventId };
  }

  await prisma.$transaction(async (tx) => {
    const changedBy = `${event.provider}_webhook`;

    switch (event.kind) {
      case 'checkout.completed': {
        const existingSub = await findSubscriptionForEvent(
          tx,
          event.provider,
          event.subscriptionId,
          event.userId,
          event.customerId,
        );
        const userId = event.userId || existingSub?.userId;
        if (!userId) break;

        const planId: PlanId =
          event.planId ??
          (existingSub?.planType ? normalizePlanId(existingSub.planType) : null) ??
          'pro_monthly';
        const plan = PLAN_CATALOG[planId];
        const endsAt = computePeriodEnd(planId, event.currentPeriodEnd);

        await tx.billingSubscription.upsert({
          where: { userId_provider: { userId, provider: event.provider } },
          create: {
            userId,
            provider: event.provider,
            providerCustomerId: event.customerId || existingSub?.providerCustomerId || `cust_${userId}`,
            providerSubscriptionId: event.subscriptionId ?? null,
            planType: planId,
            billingMode: event.billingMode || plan.mode,
            status: 'active',
            currentPeriodEnd: endsAt,
            cancelAtPeriodEnd: Boolean(event.cancelAtPeriodEnd),
          },
          update: {
            providerCustomerId: event.customerId || existingSub?.providerCustomerId || `cust_${userId}`,
            providerSubscriptionId: event.subscriptionId ?? existingSub?.providerSubscriptionId ?? null,
            planType: planId,
            billingMode: event.billingMode || plan.mode,
            status: 'active',
            currentPeriodEnd: endsAt,
            cancelAtPeriodEnd: Boolean(event.cancelAtPeriodEnd),
          },
        });

        await tx.user.update({
          where: { id: userId },
          data: {
            role: plan.role,
            subscriptionStatus: 'active',
            subscriptionEndsAt: endsAt,
          },
        });

        await tx.subscriptionHistory.create({
          data: {
            userId,
            changedBy,
            field: 'subscription',
            oldValue: existingSub?.planType || 'none',
            newValue: planId,
            reason: `${event.eventType}: ${event.eventId}`,
          },
        });
        break;
      }

      case 'subscription.updated': {
        const sub = await findSubscriptionForEvent(
          tx,
          event.provider,
          event.subscriptionId,
          event.userId,
          event.customerId,
        );
        if (!sub) break;

        const nextPlanId =
          event.planId ?? normalizePlanId(sub.planType) ?? 'pro_monthly';
        const normalizedStatus = event.status.toLowerCase();
        const isTerminal = TERMINAL_SUBSCRIPTION_STATUSES.has(normalizedStatus);

        await tx.billingSubscription.update({
          where: { id: sub.id },
          data: {
            planType: nextPlanId,
            status: isTerminal ? 'canceled' : normalizedStatus,
            cancelAtPeriodEnd: event.cancelAtPeriodEnd ?? sub.cancelAtPeriodEnd,
            currentPeriodEnd: event.currentPeriodEnd ?? sub.currentPeriodEnd,
          },
        });

        if (isTerminal) {
          await tx.user.update({
            where: { id: sub.userId },
            data: {
              role: 'FREE',
              subscriptionStatus: 'canceled',
              subscriptionEndsAt: event.currentPeriodEnd ?? new Date(),
            },
          });
        } else {
          await tx.user.update({
            where: { id: sub.userId },
            data: {
              role: PLAN_CATALOG[nextPlanId].role,
              subscriptionStatus: normalizedStatus,
              ...(event.currentPeriodEnd ? { subscriptionEndsAt: event.currentPeriodEnd } : {}),
            },
          });
        }

        if (sub.planType !== nextPlanId || sub.status !== normalizedStatus) {
          await tx.subscriptionHistory.create({
            data: {
              userId: sub.userId,
              changedBy,
              field: sub.planType !== nextPlanId ? 'planType' : 'subscriptionStatus',
              oldValue: sub.planType !== nextPlanId ? sub.planType : sub.status,
              newValue: sub.planType !== nextPlanId ? nextPlanId : isTerminal ? 'canceled' : normalizedStatus,
              reason: `${event.eventType}: ${event.eventId}`,
            },
          });
        }
        break;
      }

      case 'subscription.canceled': {
        const sub = await findSubscriptionForEvent(
          tx,
          event.provider,
          event.subscriptionId,
          event.userId,
          event.customerId,
        );
        if (!sub) break;

        const endsAt = event.currentPeriodEnd ?? new Date();
        await tx.billingSubscription.update({
          where: { id: sub.id },
          data: { status: 'canceled', currentPeriodEnd: endsAt },
        });

        await tx.user.update({
          where: { id: sub.userId },
          data: {
            role: 'FREE',
            subscriptionStatus: 'canceled',
            subscriptionEndsAt: endsAt,
          },
        });

        await tx.subscriptionHistory.create({
          data: {
            userId: sub.userId,
            changedBy,
            field: 'subscriptionStatus',
            oldValue: sub.status,
            newValue: 'canceled',
            reason: `${event.eventType}: ${event.eventId}`,
          },
        });
        break;
      }

      case 'payment.succeeded': {
        const sub = await findSubscriptionForEvent(
          tx,
          event.provider,
          event.subscriptionId,
          event.userId,
          event.customerId,
        );
        if (!sub) break;

        const nextPlanId = event.planId ?? normalizePlanId(sub.planType) ?? undefined;
        await tx.billingSubscription.update({
          where: { id: sub.id },
          data: {
            status: 'active',
            ...(nextPlanId ? { planType: nextPlanId } : {}),
            ...(event.currentPeriodEnd ? { currentPeriodEnd: event.currentPeriodEnd } : {}),
          },
        });

        await tx.user.update({
          where: { id: sub.userId },
          data: {
            ...(nextPlanId ? { role: PLAN_CATALOG[nextPlanId].role } : {}),
            subscriptionStatus: 'active',
            ...(event.currentPeriodEnd ? { subscriptionEndsAt: event.currentPeriodEnd } : {}),
          },
        });
        break;
      }

      case 'payment.failed': {
        const sub = await findSubscriptionForEvent(
          tx,
          event.provider,
          event.subscriptionId,
          event.userId,
          event.customerId,
        );
        if (!sub) break;

        await tx.billingSubscription.update({
          where: { id: sub.id },
          data: { status: 'past_due' },
        });

        await tx.user.update({
          where: { id: sub.userId },
          data: { subscriptionStatus: 'past_due' },
        });

        await tx.subscriptionHistory.create({
          data: {
            userId: sub.userId,
            changedBy,
            field: 'subscriptionStatus',
            oldValue: sub.status,
            newValue: 'past_due',
            reason: `${event.eventType}: ${event.eventId}`,
          },
        });
        break;
      }

      case 'ignored':
        break;
    }

    await tx.billingWebhookEvent.create({
      data: {
        provider: event.provider,
        providerEventId: event.eventId,
        eventType: event.eventType,
      },
    });
  });

  return { received: true, duplicate: false, eventId: event.eventId };
}

export async function processWebhook(
  providerId: BillingProviderId,
  rawBody: Buffer,
  headers: WebhookHeaders,
): Promise<{ received: true; duplicate: boolean; eventId: string }> {
  const adapter = getBillingAdapter(providerId);
  const event = await adapter.verifyAndParseWebhook(rawBody, headers);
  return applyNormalizedBillingEvent(event);
}
