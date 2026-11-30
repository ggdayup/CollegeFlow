# PRD-507: Multi-Provider Billing Engine (MoR + Stripe) & Launch Compliance

Status: Accepted
Created: 2026-11-29

## Purpose

Enable CollegeFlow to launch commercial monetization rapidly via zero-entity Merchant of Record (MoR) providers (**Dodo Payments**, **Paddle**) while preserving seamless one-switch graduation to **Stripe** once an overseas entity (US LLC or HK Ltd) is established. Simultaneously introduce a non-renewing **Admissions Season Pass** (`one_time`) alongside recurring subscriptions, and add required public legal pages for payment processor underwriting.

## Depends On

- [PRD-000: Commercial Thesis](../00-charter/PRD-000-commercial-thesis.md)
- [PRD-500: Entitlement Model](PRD-500-entitlement-model.md)
- [PRD-501: Subscription and Paywall](PRD-501-subscription-and-paywall.md)
- [ADR-004: SaaS Entitlement Boundary](../../adr/ADR-004-saas-entitlement-boundary.md)

## Requirements

### 1. Multi-Provider Billing Abstraction (`BILLING_PROVIDER`)
- Business logic and entitlements MUST remain decoupled from any single payment vendor.
- Supported providers: `dodo` (Dodo Payments), `paddle` (Paddle Billing v2), `stripe` (Stripe Checkout + Billing Portal).
- Active checkout provider is selectable via `BILLING_PROVIDER` environment variable (`dodo | paddle | stripe`) without code changes.
- Each provider exposes a dedicated raw-body webhook endpoint: `POST /api/billing/webhook/:provider` (retaining `POST /api/stripe/webhook` for backward compatibility).
- Edge proxy (`deploy/edge/nginx/collegeflow.conf` and `deploy/edge/anubis/botPolicies.yaml`) MUST bypass Anubis PoW and preserve raw request bodies for all `/api/billing/webhook/*` routes.

### 2. Pricing Tiers & Billing Modes
- **Free (`$0`)**: Existing free tier entitlements.
- **Pro Monthly (`pro_monthly`, `$19/month`, recurring)**: Full Decision Workspace for students/parents.
- **Admissions Season Pass (`pro_season_pass`, `$79 one-time / 180 days`, non-renewing)**: Grants `PRO` role and active status for 180 days from purchase without auto-renewal; compatible with Alipay/WeChat Pay and seasonal family buying habits.
- **Counselor (`counselor_monthly`, `$49/month`, recurring)**: Counselor CRM tier (up to 50 students, branded reports).
- Backward compatibility: `POST /api/subscription/checkout` continues accepting legacy `pro` and `counselor` plan aliases alongside canonical IDs.

### 3. Webhook Reliability, Idempotency & Role Sync
- Every inbound webhook MUST verify cryptographic signatures before parsing (Stripe SDK signature, Dodo Standard Webhooks HMAC-SHA256, Paddle `Paddle-Signature` HMAC-SHA256).
- Every processed event MUST be recorded in `BillingWebhookEvent` keyed by `(provider, providerEventId)` so retries are idempotent and never duplicate `SubscriptionHistory` rows.
- Subscription plan changes (`subscription.updated`) MUST sync `User.role` (e.g., `PRO` ↔ `COUNSELOR`) and downgrade to `FREE` on terminal cancellation/unpaid states.
- Failed renewals (`payment.failed`) MUST mark `subscriptionStatus = 'past_due'` and surface an in-app banner linking to the billing portal.

### 4. Payment Processor Underwriting Compliance Surfaces
- Public bilingual (zh/en) routes accessible without login:
  - `/terms` (Terms of Service)
  - `/privacy` (Privacy Policy)
  - `/refund` (Refund & Cancellation Policy)
- Public footer links on `ExploreShell` pointing to Pricing (`/subscription`), Terms, Privacy, and Refund Policy.
- Dedicated post-checkout routes `/subscription/success` and `/subscription/cancel`.

## Acceptance Criteria

- Switching `BILLING_PROVIDER` between `dodo`, `paddle`, and `stripe` routes checkout creation to the corresponding adapter without schema or UI changes.
- Tampered or expired webhook signatures return HTTP `400` across all three providers.
- Replaying the same `(provider, providerEventId)` webhook returns HTTP `200` without mutating state or duplicating history.
- Purchasing `pro_season_pass` grants `PRO` role with `subscriptionEndsAt` set to +180 days.
- `/terms`, `/privacy`, `/refund`, `/subscription/success`, and `/subscription/cancel` render cleanly in both English and Chinese.
