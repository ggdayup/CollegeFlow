/**
 * @intent: Backward-compatible Stripe facade delegating to the multi-provider billing service (PRD-507).
 * @adr-decision: [ADR-004] Retains legacy exports while routing all checkout, portal, and webhook operations through `server/billing/service.ts`.
 */
import type { PrismaClient } from '@prisma/client';
import {
  createCheckout,
  getBillingAdapter,
  processWebhook,
  setBillingPrisma,
} from './billing/service';

export function setPrisma(prisma: PrismaClient): void {
  setBillingPrisma(prisma);
}

export async function createCheckoutSession(
  userId: string,
  email: string,
  planType: 'pro' | 'counselor' | 'pro_monthly' | 'pro_season_pass' | 'counselor_monthly',
  successUrl: string,
  cancelUrl: string,
): Promise<string> {
  const { checkoutUrl } = await createCheckout(userId, email, planType, successUrl, cancelUrl, 'stripe');
  return checkoutUrl;
}

export async function createBillingPortalSession(stripeCustomerId: string): Promise<string> {
  const returnUrl = `${process.env.FRONTEND_URL || 'http://localhost:38030'}/subscription`;
  return getBillingAdapter('stripe').createPortalSession(stripeCustomerId, returnUrl);
}

export async function handleWebhookEvent(rawBody: Buffer, signature: string): Promise<void> {
  await processWebhook('stripe', rawBody, { 'stripe-signature': signature });
}
