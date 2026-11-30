/**
 * @intent: Dodo Payments MoR billing adapter using Standard Webhooks HMAC-SHA256 verification and REST API.
 * @adr-decision: [ADR-004] Uses native fetch + crypto with zero third-party vendor SDK dependencies.
 */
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
import { getHeaderValue, verifyStandardWebhookSignature } from '../crypto';

function getDodoBaseUrl(): string {
  return process.env.DODO_ENVIRONMENT === 'live_mode'
    ? 'https://live.dodopayments.com'
    : 'https://test.dodopayments.com';
}

function getDodoProductMap(): Record<PlanId, string> {
  return {
    pro_monthly: process.env.DODO_PRO_PRODUCT_ID || '',
    pro_season_pass: process.env.DODO_SEASON_PASS_PRODUCT_ID || '',
    counselor_monthly: process.env.DODO_COUNSELOR_PRODUCT_ID || '',
  };
}

export function resolveDodoPlanByProductId(productId: string | undefined): PlanId | undefined {
  if (!productId) return undefined;
  const map = getDodoProductMap();
  for (const [planId, configuredId] of Object.entries(map) as [PlanId, string][]) {
    if (configuredId && configuredId === productId) {
      return planId;
    }
  }
  return undefined;
}

function parseIsoDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function mapDodoStatus(raw: unknown): string {
  const status = String(raw || '').toLowerCase();
  if (status === 'active') return 'active';
  if (status === 'on_hold' || status === 'failed' || status === 'past_due') return 'past_due';
  if (status === 'cancelled' || status === 'canceled' || status === 'expired') return 'canceled';
  return status || 'active';
}

export function normalizeDodoEvent(
  payload: Record<string, unknown>,
  headerWebhookId?: string,
): NormalizedBillingEvent {
  const eventType = String(payload.type || '');
  const data = (payload.data as Record<string, unknown> | undefined) || {};
  const metadata = (data.metadata as Record<string, string> | undefined) || {};
  const customer = (data.customer as Record<string, unknown> | undefined) || {};

  const eventId =
    headerWebhookId ||
    String(payload.event_id || payload.id || data.payment_id || data.subscription_id || `${eventType}:${Date.now()}`);

  const customerId = String(customer.customer_id || data.customer_id || '');
  const subscriptionId = typeof data.subscription_id === 'string' && data.subscription_id ? data.subscription_id : undefined;
  const productCart = data.product_cart as Array<{ product_id?: string }> | undefined;
  const productId =
    (typeof data.product_id === 'string' ? data.product_id : undefined) || productCart?.[0]?.product_id;

  const planId =
    normalizePlanId(metadata.planId || metadata.planType || '') ?? resolveDodoPlanByProductId(productId);
  const userId = metadata.userId;
  const nextBillingDate = parseIsoDate(data.next_billing_date || data.current_period_end);

  switch (eventType) {
    case 'payment.succeeded': {
      const isOneTime = planId ? PLAN_CATALOG[planId].mode === 'one_time' : !subscriptionId;
      if (isOneTime) {
        return {
          kind: 'checkout.completed',
          provider: 'dodo',
          eventId,
          eventType,
          userId,
          customerId,
          subscriptionId,
          planId,
          billingMode: 'one_time',
          status: 'active',
        };
      }
      return {
        kind: 'payment.succeeded',
        provider: 'dodo',
        eventId,
        eventType,
        userId,
        customerId: customerId || undefined,
        subscriptionId,
        planId,
        billingMode: 'subscription',
        currentPeriodEnd: nextBillingDate,
      };
    }

    case 'subscription.active':
      return {
        kind: 'checkout.completed',
        provider: 'dodo',
        eventId,
        eventType,
        userId,
        customerId,
        subscriptionId,
        planId,
        billingMode: 'subscription',
        status: 'active',
        currentPeriodEnd: nextBillingDate,
        cancelAtPeriodEnd: Boolean(data.cancel_at_next_billing_date),
      };

    case 'subscription.renewed':
      return {
        kind: 'payment.succeeded',
        provider: 'dodo',
        eventId,
        eventType,
        userId,
        customerId: customerId || undefined,
        subscriptionId,
        planId,
        billingMode: 'subscription',
        currentPeriodEnd: nextBillingDate,
      };

    case 'subscription.updated':
      return {
        kind: 'subscription.updated',
        provider: 'dodo',
        eventId,
        eventType,
        userId,
        customerId: customerId || undefined,
        subscriptionId: subscriptionId || '',
        planId,
        status: mapDodoStatus(data.status),
        currentPeriodEnd: nextBillingDate,
        cancelAtPeriodEnd: Boolean(data.cancel_at_next_billing_date),
      };

    case 'subscription.on_hold':
    case 'subscription.failed':
      return {
        kind: 'payment.failed',
        provider: 'dodo',
        eventId,
        eventType,
        userId,
        customerId: customerId || undefined,
        subscriptionId,
      };

    case 'subscription.cancelled':
    case 'subscription.expired':
      return {
        kind: 'subscription.canceled',
        provider: 'dodo',
        eventId,
        eventType,
        userId,
        customerId: customerId || undefined,
        subscriptionId: subscriptionId || '',
        currentPeriodEnd: nextBillingDate,
      };

    default:
      return {
        kind: 'ignored',
        provider: 'dodo',
        eventId,
        eventType,
      };
  }
}

export class DodoBillingAdapter implements BillingProviderAdapter {
  readonly id = 'dodo' as const;

  isConfigured(): boolean {
    const apiKey = process.env.DODO_API_KEY;
    if (!apiKey) return false;
    const products = getDodoProductMap();
    return Boolean(products.pro_monthly || products.pro_season_pass || products.counselor_monthly);
  }

  async createCheckoutSession(req: CheckoutRequest): Promise<CheckoutResult> {
    const apiKey = process.env.DODO_API_KEY;
    if (!apiKey) {
      throw new Error('[Billing:Dodo] DODO_API_KEY is not configured');
    }
    const productId = getDodoProductMap()[req.planId];
    if (!productId) {
      throw new Error(`[Billing:Dodo] No product ID configured for plan: ${req.planId}`);
    }

    const res = await fetch(`${getDodoBaseUrl()}/checkouts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        product_cart: [{ product_id: productId, quantity: 1 }],
        customer: { email: req.email },
        metadata: { userId: req.userId, planId: req.planId },
        return_url: req.successUrl,
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`[Billing:Dodo] Checkout creation failed (${res.status}): ${text}`);
    }

    const data = (await res.json()) as { checkout_url?: string; url?: string; customer_id?: string };
    const checkoutUrl = data.checkout_url || data.url;
    if (!checkoutUrl) {
      throw new Error('[Billing:Dodo] Checkout response missing checkout_url');
    }
    return { checkoutUrl, customerId: data.customer_id };
  }

  async createPortalSession(customerId: string, returnUrl: string): Promise<string> {
    const apiKey = process.env.DODO_API_KEY;
    if (!apiKey) {
      throw new Error('[Billing:Dodo] DODO_API_KEY is not configured');
    }

    const res = await fetch(
      `${getDodoBaseUrl()}/customers/${encodeURIComponent(customerId)}/customer-portal/session`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ return_url: returnUrl }),
      },
    );

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`[Billing:Dodo] Portal session creation failed (${res.status}): ${text}`);
    }

    const data = (await res.json()) as { link?: string; url?: string };
    const portalUrl = data.link || data.url;
    if (!portalUrl) {
      throw new Error('[Billing:Dodo] Portal response missing link');
    }
    return portalUrl;
  }

  async verifyAndParseWebhook(rawBody: Buffer, headers: WebhookHeaders): Promise<NormalizedBillingEvent> {
    const secret = process.env.DODO_WEBHOOK_SECRET;
    if (!secret) {
      throw new Error('[Billing:Dodo] DODO_WEBHOOK_SECRET not configured');
    }
    const valid = verifyStandardWebhookSignature(rawBody, headers, secret);
    if (!valid) {
      throw new Error('[Billing:Dodo] Invalid webhook signature');
    }

    const payload = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
    const webhookId = getHeaderValue(headers, 'webhook-id');
    return normalizeDodoEvent(payload, webhookId);
  }
}
