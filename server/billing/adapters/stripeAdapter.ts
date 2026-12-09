/**
 * @intent: Stripe billing adapter supporting recurring subscriptions and one-time Season Pass checkouts.
 * @adr-decision: [ADR-004] Normalizes Stripe webhook events into provider-agnostic NormalizedBillingEvent payloads.
 */
import Stripe from 'stripe';
import {
  PLAN_CATALOG,
  normalizePlanId,
  type BillingProviderAdapter,
  type CheckoutRequest,
  type CheckoutResult,
  type NormalizedBillingEvent,
  type PlanId,
  type WebhookHeaders,
} from '../types';
import { getHeaderValue } from '../crypto';

function getStripePriceMap(): Record<PlanId, string> {
  return {
    pro_monthly: process.env.STRIPE_PRO_PRICE_ID || '',
    pro_season_pass: process.env.STRIPE_SEASON_PASS_PRICE_ID || '',
    counselor_monthly: process.env.STRIPE_COUNSELOR_PRICE_ID || '',
  };
}

export function resolveStripePlanByPriceId(priceId: string | undefined): PlanId | undefined {
  if (!priceId) return undefined;
  const map = getStripePriceMap();
  for (const [planId, configuredPriceId] of Object.entries(map) as [PlanId, string][]) {
    if (configuredPriceId && configuredPriceId === priceId) {
      return planId;
    }
  }
  return undefined;
}

function createStripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || key.includes('placeholder')) {
    throw new Error('[Billing:Stripe] STRIPE_SECRET_KEY is not configured');
  }
  return new Stripe(key);
}

function toDateFromUnix(seconds: number | null | undefined): Date | null {
  return typeof seconds === 'number' && Number.isFinite(seconds) ? new Date(seconds * 1000) : null;
}

function extractSubscriptionIdFromInvoice(invoice: Record<string, unknown>): string | undefined {
  const direct = invoice.subscription;
  if (typeof direct === 'string') return direct;
  if (direct && typeof direct === 'object' && 'id' in direct && typeof direct.id === 'string') {
    return direct.id;
  }
  const parent = invoice.parent as Record<string, unknown> | undefined;
  const subDetails = parent?.subscription_details as Record<string, unknown> | undefined;
  const nestedSub = subDetails?.subscription;
  if (typeof nestedSub === 'string') return nestedSub;
  if (nestedSub && typeof nestedSub === 'object' && 'id' in nestedSub && typeof nestedSub.id === 'string') {
    return nestedSub.id;
  }
  return undefined;
}

function extractPeriodEndFromSubscription(sub: Record<string, unknown>): Date | null {
  if (typeof sub.current_period_end === 'number') {
    return toDateFromUnix(sub.current_period_end);
  }
  const items = sub.items as { data?: Array<{ current_period_end?: number }> } | undefined;
  const itemEnd = items?.data?.[0]?.current_period_end;
  return toDateFromUnix(itemEnd);
}

function extractPriceIdFromSubscription(sub: Record<string, unknown>): string | undefined {
  const items = sub.items as { data?: Array<{ price?: { id?: string } }> } | undefined;
  return items?.data?.[0]?.price?.id;
}

export function normalizeStripeEvent(event: Stripe.Event): NormalizedBillingEvent {
  const rawObj = event.data.object as unknown as Record<string, unknown>;
  const metadata = (rawObj.metadata as Record<string, string> | undefined) || {};
  const metaPlanId = normalizePlanId(metadata.planId || metadata.planType || '') ?? undefined;

  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      if (rawObj.payment_status !== 'paid') {
        return {
          kind: 'ignored',
          provider: 'stripe',
          eventId: event.id,
          eventType: event.type,
        };
      }
      const customerId =
        typeof rawObj.customer === 'string'
          ? rawObj.customer
          : ((rawObj.customer as { id?: string } | null)?.id ?? '');
      const subscriptionId =
        typeof rawObj.subscription === 'string'
          ? rawObj.subscription
          : ((rawObj.subscription as { id?: string } | null)?.id ?? undefined);
      const billingMode =
        metaPlanId
          ? PLAN_CATALOG[metaPlanId].mode
          : rawObj.mode === 'payment'
            ? 'one_time'
            : 'subscription';

      return {
        kind: 'checkout.completed',
        provider: 'stripe',
        eventId: event.id,
        eventType: event.type,
        userId: metadata.userId,
        customerId,
        subscriptionId,
        planId: metaPlanId,
        billingMode,
        status: 'active',
      };
    }

    case 'invoice.paid': {
      const subscriptionId = extractSubscriptionIdFromInvoice(rawObj);
      const customerId =
        typeof rawObj.customer === 'string'
          ? rawObj.customer
          : ((rawObj.customer as { id?: string } | null)?.id ?? undefined);
      const lines = rawObj.lines as { data?: Array<{ period?: { end?: number } }> } | undefined;
      const currentPeriodEnd = toDateFromUnix(lines?.data?.[0]?.period?.end);

      return {
        kind: 'payment.succeeded',
        provider: 'stripe',
        eventId: event.id,
        eventType: event.type,
        customerId,
        subscriptionId,
        currentPeriodEnd,
      };
    }

    case 'invoice.payment_failed': {
      const subscriptionId = extractSubscriptionIdFromInvoice(rawObj);
      const customerId =
        typeof rawObj.customer === 'string'
          ? rawObj.customer
          : ((rawObj.customer as { id?: string } | null)?.id ?? undefined);

      return {
        kind: 'payment.failed',
        provider: 'stripe',
        eventId: event.id,
        eventType: event.type,
        customerId,
        subscriptionId,
      };
    }

    case 'customer.subscription.updated': {
      const priceId = extractPriceIdFromSubscription(rawObj);
      const planId = resolveStripePlanByPriceId(priceId) ?? metaPlanId;
      const customerId =
        typeof rawObj.customer === 'string'
          ? rawObj.customer
          : ((rawObj.customer as { id?: string } | null)?.id ?? undefined);

      return {
        kind: 'subscription.updated',
        provider: 'stripe',
        eventId: event.id,
        eventType: event.type,
        userId: metadata.userId,
        customerId,
        subscriptionId: String(rawObj.id || ''),
        planId,
        status: String(rawObj.status || 'active'),
        currentPeriodEnd: extractPeriodEndFromSubscription(rawObj),
        cancelAtPeriodEnd: Boolean(rawObj.cancel_at_period_end),
      };
    }

    case 'customer.subscription.deleted': {
      const customerId =
        typeof rawObj.customer === 'string'
          ? rawObj.customer
          : ((rawObj.customer as { id?: string } | null)?.id ?? undefined);

      return {
        kind: 'subscription.canceled',
        provider: 'stripe',
        eventId: event.id,
        eventType: event.type,
        userId: metadata.userId,
        customerId,
        subscriptionId: String(rawObj.id || ''),
        currentPeriodEnd: extractPeriodEndFromSubscription(rawObj),
      };
    }

    default:
      return {
        kind: 'ignored',
        provider: 'stripe',
        eventId: event.id,
        eventType: event.type,
      };
  }
}

export class StripeBillingAdapter implements BillingProviderAdapter {
  readonly id = 'stripe' as const;

  isConfigured(): boolean {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key || key.includes('placeholder')) return false;
    const prices = getStripePriceMap();
    return Boolean(prices.pro_monthly || prices.pro_season_pass || prices.counselor_monthly);
  }

  async createCheckoutSession(req: CheckoutRequest): Promise<CheckoutResult> {
    const stripe = createStripeClient();
    const priceId = getStripePriceMap()[req.planId];
    if (!priceId) {
      throw new Error(`[Billing:Stripe] No price ID configured for plan: ${req.planId}`);
    }

    let customerId = req.existingCustomerId || undefined;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: req.email,
        metadata: { userId: req.userId },
      });
      customerId = customer.id;
    }

    const plan = PLAN_CATALOG[req.planId];
    const automaticTaxEnabled = process.env.STRIPE_AUTOMATIC_TAX === 'true';

    const params: Stripe.Checkout.SessionCreateParams = {
      customer: customerId,
      mode: plan.mode === 'one_time' ? 'payment' : 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      billing_address_collection: 'required',
      allow_promotion_codes: true,
      success_url: req.successUrl,
      cancel_url: req.cancelUrl,
      metadata: {
        userId: req.userId,
        planId: req.planId,
        planType: req.planId,
      },
      ...(automaticTaxEnabled ? { automatic_tax: { enabled: true } } : {}),
      ...(plan.mode === 'subscription'
        ? {
            subscription_data: {
              metadata: {
                userId: req.userId,
                planId: req.planId,
              },
            },
          }
        : {}),
    };

    const session = await stripe.checkout.sessions.create(params);
    if (!session.url) {
      throw new Error('[Billing:Stripe] Checkout session missing URL');
    }
    return { checkoutUrl: session.url, customerId };
  }

  async createPortalSession(customerId: string, returnUrl: string): Promise<string> {
    const stripe = createStripeClient();
    const portal = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl,
    });
    return portal.url;
  }

  async verifyAndParseWebhook(rawBody: Buffer, headers: WebhookHeaders): Promise<NormalizedBillingEvent> {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      throw new Error('[Billing:Stripe] STRIPE_WEBHOOK_SECRET not configured');
    }
    const sig = getHeaderValue(headers, 'stripe-signature');
    if (!sig) {
      throw new Error('[Billing:Stripe] Missing stripe-signature header');
    }
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_test_webhook_verify');
    const event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
    return normalizeStripeEvent(event);
  }
}
