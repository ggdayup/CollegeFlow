/**
 * @intent: Paddle Billing v2 MoR adapter using Paddle-Signature HMAC-SHA256 verification and REST API.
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
import { getHeaderValue, verifyPaddleSignature } from '../crypto';

function getPaddleBaseUrl(): string {
  return process.env.PADDLE_ENVIRONMENT === 'production'
    ? 'https://api.paddle.com'
    : 'https://sandbox-api.paddle.com';
}

function getPaddlePriceMap(): Record<PlanId, string> {
  return {
    pro_monthly: process.env.PADDLE_PRO_PRICE_ID || '',
    pro_season_pass: process.env.PADDLE_SEASON_PASS_PRICE_ID || '',
    counselor_monthly: process.env.PADDLE_COUNSELOR_PRICE_ID || '',
  };
}

export function resolvePaddlePlanByPriceId(priceId: string | undefined): PlanId | undefined {
  if (!priceId) return undefined;
  const map = getPaddlePriceMap();
  for (const [planId, configuredId] of Object.entries(map) as [PlanId, string][]) {
    if (configuredId && configuredId === priceId) {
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

function extractPaddlePriceId(data: Record<string, unknown>): string | undefined {
  const items = data.items as Array<{ price?: { id?: string }; price_id?: string }> | undefined;
  return items?.[0]?.price?.id || items?.[0]?.price_id;
}

export function normalizePaddleEvent(payload: Record<string, unknown>): NormalizedBillingEvent {
  const eventType = String(payload.event_type || '');
  const eventId = String(payload.event_id || `${eventType}:${Date.now()}`);
  const data = (payload.data as Record<string, unknown> | undefined) || {};
  const customData = (data.custom_data as Record<string, string> | undefined) || {};

  const priceId = extractPaddlePriceId(data);
  const planId =
    resolvePaddlePlanByPriceId(priceId) ??
    normalizePlanId(customData.planId || customData.planType || '') ??
    undefined;
  const userId = customData.userId;
  const customerId = String(data.customer_id || '');
  const billingPeriod = data.current_billing_period as { ends_at?: string } | undefined;
  const currentPeriodEnd = parseIsoDate(billingPeriod?.ends_at);

  switch (eventType) {
    case 'transaction.completed': {
      const subscriptionId =
        typeof data.subscription_id === 'string' && data.subscription_id ? data.subscription_id : undefined;
      const isOneTime = planId ? PLAN_CATALOG[planId].mode === 'one_time' : !subscriptionId;

      if (!isOneTime && data.origin === 'subscription_recurring') {
        return {
          kind: 'payment.succeeded',
          provider: 'paddle',
          eventId,
          eventType,
          userId,
          customerId: customerId || undefined,
          subscriptionId,
          planId,
          billingMode: 'subscription',
          currentPeriodEnd,
        };
      }

      return {
        kind: 'checkout.completed',
        provider: 'paddle',
        eventId,
        eventType,
        userId,
        customerId,
        subscriptionId,
        planId,
        billingMode: isOneTime ? 'one_time' : 'subscription',
        status: 'active',
        currentPeriodEnd,
      };
    }

    case 'transaction.payment_failed':
      return {
        kind: 'payment.failed',
        provider: 'paddle',
        eventId,
        eventType,
        userId,
        customerId: customerId || undefined,
        subscriptionId: typeof data.subscription_id === 'string' ? data.subscription_id : undefined,
      };

    case 'subscription.activated':
      return {
        kind: 'checkout.completed',
        provider: 'paddle',
        eventId,
        eventType,
        userId,
        customerId,
        subscriptionId: String(data.id || ''),
        planId,
        billingMode: 'subscription',
        status: 'active',
        currentPeriodEnd,
      };

    case 'subscription.updated': {
      const scheduledChange = data.scheduled_change as { action?: string } | null | undefined;
      return {
        kind: 'subscription.updated',
        provider: 'paddle',
        eventId,
        eventType,
        userId,
        customerId: customerId || undefined,
        subscriptionId: String(data.id || ''),
        planId,
        status: String(data.status || 'active'),
        currentPeriodEnd,
        cancelAtPeriodEnd: scheduledChange?.action === 'cancel',
      };
    }

    case 'subscription.past_due':
      return {
        kind: 'payment.failed',
        provider: 'paddle',
        eventId,
        eventType,
        userId,
        customerId: customerId || undefined,
        subscriptionId: String(data.id || ''),
      };

    case 'subscription.canceled':
      return {
        kind: 'subscription.canceled',
        provider: 'paddle',
        eventId,
        eventType,
        userId,
        customerId: customerId || undefined,
        subscriptionId: String(data.id || ''),
        currentPeriodEnd,
      };

    default:
      return {
        kind: 'ignored',
        provider: 'paddle',
        eventId,
        eventType,
      };
  }
}

export class PaddleBillingAdapter implements BillingProviderAdapter {
  readonly id = 'paddle' as const;

  isConfigured(): boolean {
    const apiKey = process.env.PADDLE_API_KEY;
    if (!apiKey) return false;
    const prices = getPaddlePriceMap();
    return Boolean(prices.pro_monthly || prices.pro_season_pass || prices.counselor_monthly);
  }

  async createCheckoutSession(req: CheckoutRequest): Promise<CheckoutResult> {
    const apiKey = process.env.PADDLE_API_KEY;
    if (!apiKey) {
      throw new Error('[Billing:Paddle] PADDLE_API_KEY is not configured');
    }
    const priceId = getPaddlePriceMap()[req.planId];
    if (!priceId) {
      throw new Error(`[Billing:Paddle] No price ID configured for plan: ${req.planId}`);
    }

    const res = await fetch(`${getPaddleBaseUrl()}/transactions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        items: [{ price_id: priceId, quantity: 1 }],
        custom_data: { userId: req.userId, planId: req.planId },
        checkout: { url: req.successUrl },
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`[Billing:Paddle] Transaction creation failed (${res.status}): ${text}`);
    }

    const body = (await res.json()) as {
      data?: { checkout?: { url?: string }; customer_id?: string };
    };
    const checkoutUrl = body.data?.checkout?.url;
    if (!checkoutUrl) {
      throw new Error('[Billing:Paddle] Transaction response missing data.checkout.url');
    }
    return { checkoutUrl, customerId: body.data?.customer_id };
  }

  async createPortalSession(customerId: string, _returnUrl: string): Promise<string> {
    const apiKey = process.env.PADDLE_API_KEY;
    if (!apiKey) {
      throw new Error('[Billing:Paddle] PADDLE_API_KEY is not configured');
    }

    const res = await fetch(
      `${getPaddleBaseUrl()}/customers/${encodeURIComponent(customerId)}/portal-sessions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      },
    );

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`[Billing:Paddle] Portal session creation failed (${res.status}): ${text}`);
    }

    const body = (await res.json()) as {
      data?: { urls?: { general?: { overview?: string } } };
    };
    const portalUrl = body.data?.urls?.general?.overview;
    if (!portalUrl) {
      throw new Error('[Billing:Paddle] Portal response missing data.urls.general.overview');
    }
    return portalUrl;
  }

  async verifyAndParseWebhook(rawBody: Buffer, headers: WebhookHeaders): Promise<NormalizedBillingEvent> {
    const secret = process.env.PADDLE_WEBHOOK_SECRET;
    if (!secret) {
      throw new Error('[Billing:Paddle] PADDLE_WEBHOOK_SECRET not configured');
    }
    const sig = getHeaderValue(headers, 'paddle-signature');
    const valid = verifyPaddleSignature(rawBody, sig, secret);
    if (!valid) {
      throw new Error('[Billing:Paddle] Invalid webhook signature');
    }

    const payload = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
    return normalizePaddleEvent(payload);
  }
}
