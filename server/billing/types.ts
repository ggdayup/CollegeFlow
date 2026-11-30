/**
 * @intent: Core domain types, plan catalog, and adapter contract for multi-provider billing (PRD-507).
 * @adr-decision: [ADR-004] Provider adapters normalize vendor events into a single discriminated union before entitlement updates.
 */

export type BillingProviderId = 'dodo' | 'paddle' | 'stripe';

export const BILLING_PROVIDERS: readonly BillingProviderId[] = ['dodo', 'paddle', 'stripe'] as const;

export function isBillingProviderId(value: string): value is BillingProviderId {
  return (BILLING_PROVIDERS as readonly string[]).includes(value);
}

export type PlanId = 'pro_monthly' | 'pro_season_pass' | 'counselor_monthly';
export type BillingMode = 'subscription' | 'one_time';
export type EntitlementRole = 'PRO' | 'COUNSELOR';

export interface PlanDefinition {
  id: PlanId;
  role: EntitlementRole;
  mode: BillingMode;
  priceUsd: number;
  durationDays?: number;
}

export const PLAN_CATALOG: Record<PlanId, PlanDefinition> = {
  pro_monthly: {
    id: 'pro_monthly',
    role: 'PRO',
    mode: 'subscription',
    priceUsd: 19,
  },
  pro_season_pass: {
    id: 'pro_season_pass',
    role: 'PRO',
    mode: 'one_time',
    priceUsd: 79,
    durationDays: 180,
  },
  counselor_monthly: {
    id: 'counselor_monthly',
    role: 'COUNSELOR',
    mode: 'subscription',
    priceUsd: 49,
  },
};

const PLAN_ALIASES: Record<string, PlanId> = {
  pro: 'pro_monthly',
  counselor: 'counselor_monthly',
  pro_monthly: 'pro_monthly',
  pro_season_pass: 'pro_season_pass',
  counselor_monthly: 'counselor_monthly',
};

export function normalizePlanId(raw: string): PlanId | null {
  return PLAN_ALIASES[raw] ?? null;
}

export type WebhookHeaders = Record<string, string | string[] | undefined>;

export interface CheckoutRequest {
  userId: string;
  email: string;
  planId: PlanId;
  existingCustomerId?: string | null;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutResult {
  checkoutUrl: string;
  customerId?: string;
}

export type NormalizedBillingEvent =
  | {
      kind: 'checkout.completed';
      provider: BillingProviderId;
      eventId: string;
      eventType: string;
      userId?: string;
      customerId: string;
      subscriptionId?: string;
      planId?: PlanId;
      billingMode: BillingMode;
      status: string;
      currentPeriodEnd?: Date | null;
      cancelAtPeriodEnd?: boolean;
    }
  | {
      kind: 'subscription.updated';
      provider: BillingProviderId;
      eventId: string;
      eventType: string;
      userId?: string;
      customerId?: string;
      subscriptionId: string;
      planId?: PlanId;
      status: string;
      currentPeriodEnd?: Date | null;
      cancelAtPeriodEnd?: boolean;
    }
  | {
      kind: 'subscription.canceled';
      provider: BillingProviderId;
      eventId: string;
      eventType: string;
      userId?: string;
      customerId?: string;
      subscriptionId: string;
      currentPeriodEnd?: Date | null;
    }
  | {
      kind: 'payment.succeeded';
      provider: BillingProviderId;
      eventId: string;
      eventType: string;
      userId?: string;
      customerId?: string;
      subscriptionId?: string;
      planId?: PlanId;
      billingMode?: BillingMode;
      currentPeriodEnd?: Date | null;
    }
  | {
      kind: 'payment.failed';
      provider: BillingProviderId;
      eventId: string;
      eventType: string;
      userId?: string;
      customerId?: string;
      subscriptionId?: string;
    }
  | {
      kind: 'ignored';
      provider: BillingProviderId;
      eventId: string;
      eventType: string;
    };

export interface BillingProviderAdapter {
  readonly id: BillingProviderId;
  isConfigured(): boolean;
  createCheckoutSession(req: CheckoutRequest): Promise<CheckoutResult>;
  createPortalSession(customerId: string, returnUrl: string): Promise<string>;
  verifyAndParseWebhook(rawBody: Buffer, headers: WebhookHeaders): Promise<NormalizedBillingEvent>;
}
