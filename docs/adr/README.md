# Architecture Decision Records (ADRs) Pack

This directory holds the official Architecture Decision Records (ADRs) and Decision Gates for **CollegeFlow** to ensure governance, single-source-of-truth compliance, and durable engineering decisions.

## ADR Index

| Index | Title | Scope | Status | Date |
|---|---|---|---|---|
| **[ADR-001](ADR-001-postgresql-source-of-truth.md)** | PostgreSQL as Business Source of Truth | Data Sovereignty | **Accepted** | 2026-05-24 |
| **[ADR-002](ADR-002-ranking-lineage-model.md)** | University Ranking Lineage & Audit Provenance | Data Trust & Audit | **Accepted** | 2026-05-24 |
| **[ADR-003](ADR-003-vite-middleware-vs-reusable-bff.md)** | BFF/Express Architecture vs Vite Middleware | Runtime Architecture | **Accepted** | 2026-05-24 |
| **[ADR-004](ADR-004-saas-entitlement-boundary.md)** | SaaS Entitlement Gating before Billing Integration | SaaS & Monetization | **Accepted** | 2026-05-24 |
| **[ADR-005](ADR-005-ipeds-raw-mirror-and-product-projection.md)** | IPEDS Raw Mirror And Product Projection | Government Data & Provenance | **Accepted** | 2026-05-24 |
| **[ADR-006](ADR-006-role-based-user-management-and-collaborative-sharing.md)** | Role-Based User Workspaces, Paywall Gating, and Collaborative Sharing | SaaS & Security Boundary | **Accepted** | 2026-05-24 |
| **[ADR-007](ADR-007-multi-channel-authentication-and-account-linking.md)** | Multi-Channel Authentication, Locale-Aware Login & Account Linking | Auth & Identity Boundary | **Accepted** | 2026-12-02 |
| **[ADR-008](ADR-008-cloudflare-tunnel-edge-and-security-hardening.md)** | Cloudflare Tunnel Edge Architecture & Pre-Launch Security Hardening | Edge Proxy, Real-IP & Zero Trust | **Accepted** | 2026-12-09 |

---

## Decision Gates (Compliance Acceptance)

1. **Billing Gateway Integration (Passed)**: Entitlement engine defined in [ADR-004](ADR-004-saas-entitlement-boundary.md) is enforced in `server/server.ts` (`requireEntitlement`) and `src/utils/useEntitlements.ts`; Stripe integration lives behind it in `server/stripe.ts`.
2. **Historical Ranking Display Expansion**: Any expansion must use the ranking lineage model defined in [ADR-002](ADR-002-ranking-lineage-model.md).
3. **Production Deployment**: Production deployments must serve via the Express BFF defined in [ADR-003](ADR-003-vite-middleware-vs-reusable-bff.md), never the Vite dev server middleware.
4. **IPEDS-Derived Product Fields**: No IPEDS-derived product field shall be exposed without the raw mirror, release metadata, metric definition registry, missing-value policy, and provenance requirements defined in [ADR-005](ADR-005-ipeds-raw-mirror-and-product-projection.md).
5. **Cloudflare Edge & Real-IP Boundary**: Public proxy deployments must follow [ADR-008](ADR-008-cloudflare-tunnel-edge-and-security-hardening.md) and [03-cloudflare-edge-operations.md](../architecture/03-cloudflare-edge-operations.md) — extract client IP from `CF-Connecting-IP`, keep edge rules hostname-scoped, disable Email Obfuscation / Rocket Loader, and hold pre-launch Cloudflare Access gating until Wave 1 + Wave 2 hardening passes in `NODE_ENV=production`.
