# 02 — Production Deployment Checklist

> For local setup, ports, and the full environment variable template, see [README.md](../../README.md) and [.env.example](../../.env.example).

## Production Topology

```text
                ┌──────────────────────────────────────────┐
                │   Edge Anti-Scraping Stack (deploy/edge) │
                │   Nginx (:80/:443 TLS + CrowdSec WAF)    │
                │   → Anubis (:8923 SHA-256 PoW)           │
                │   → Nginx Internal Router (:8080)        │
                └─────────────────────┬────────────────────┘
                                      │
                       ┌──────────────┴──────────────┐
                       │                             │
             ┌─────────▼─────────┐        ┌──────────▼─────────┐
             │  Express BFF      │        │  FastAPI Pipeline   │
             │  (Node 22)        │        │  (Python 3.11-3.12) │
             │  :38090           │        │  :38080 (internal)  │
             │  Serves built SPA │        │  uv + Scrapy/Celery │
             └─────────┬─────────┘        └──────────┬─────────┘
                       │                             │
             ┌─────────▼─────────────────────────────▼─────────┐
             │  PgBouncer (transaction pool, scram-sha-256)    │
             │  → PostgreSQL 16 + pgvector + pgaudit + RLS     │
             │    - least-privilege roles (bff_app_rw,         │
             │      bff_explore_ro, etl_pipeline, db_migrator) │
             │    - pgBackRest encrypted PITR backups          │
             └─────────────────────────────────────────────────┘
             ┌─────────────────────────────────────────────────┐
             │  Redis (ACL-protected, internal-only network)   │
             └─────────────────────────────────────────────────┘
```

## Pre-Launch Checklist

### Container Build & Preflight Validation
- [ ] Build the host-agnostic application image from the root [`Dockerfile`](../../Dockerfile): `docker build -t collegeflow-app .` (multi-stage Node 22 build with `dist/`, Prisma client, and `server/`).
- [ ] Create `.env.production` from [`.env.production.example`](../../.env.production.example) (gitignored) and verify `npm run preflight:prod -- --env-file .env.production` exits `0` (add `--live` once PostgreSQL/Redis are reachable).

### Core Application & Secrets
- [ ] `NODE_ENV=production` set on the Express BFF.
- [ ] `BETTER_AUTH_SECRET` and distinct `ALTCHA_HMAC_SECRET` generated with `openssl rand -base64 32` and stored in secrets manager (never committed; BFF fails fast on startup if missing or weak).
- [ ] `BETTER_AUTH_URL` and `FRONTEND_URL` set to production HTTPS domains (`https://...`).
- [ ] `EMAIL_DEV_MODE=false` and production SMTP credentials configured (`EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_FROM`).
- [ ] Billing stays frozen in Phase 1 (`BILLING_ENABLED=false`) unless production keys (`BILLING_PROVIDER`, Dodo/Paddle/Stripe secrets) are configured.
- [ ] Conversational discovery LLM credentials configured (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_TIMEOUT_MS`, `LLM_DAILY_GLOBAL_TOKEN_LIMIT`, isolated `ANON`/`FREE`/`PAID` pools).
- [ ] `INTERNAL_FASTAPI_SECRET` configured between BFF and FastAPI pipeline (FastAPI rejects unauthenticated internal calls and private-network SSRF crawl targets).
- [ ] `npm run preflight:prod -- --env-file .env.production` passes cleanly.

### Edge Anti-Scraping & WAF (`deploy/edge/` or Cloudflare Tunnel)
> **Cloudflare Public Proxy / Tunnel deployments:** Follow [03-cloudflare-edge-operations.md](03-cloudflare-edge-operations.md) and [ADR-008](../adr/ADR-008-cloudflare-tunnel-edge-and-security-hardening.md) (Cloudflare Tunnel directly to `:38090` with `CF-Connecting-IP` extraction, hostname-scoped Edge WAF/Cache/HSTS rules, and pre-launch Zero Trust Access gate) instead of stacking unmodified Anubis + Hop-2 `limit_req` behind Cloudflare.
- [ ] Deploy the modular edge stack from [`deploy/edge/docker-compose.edge.yml`](../../deploy/edge/docker-compose.edge.yml) following [`deploy/edge/README.md`](../../deploy/edge/README.md) (use Cloudflare Tunnel or Authenticated Origin Pulls + Cloudflare IP allowlist).
- [ ] Mount production TLS certificates (`fullchain.pem`, `privkey.pem`), verify HTTP -> HTTPS 301 redirect, verify canonical `Host` enforcement (`444` on unknown hosts), and verify `Cache-Control: private, no-store` on `/api/*` and HTML entrypoints.
- [ ] Configure Cloudflare SSL/TLS `Full (Strict)`, disable Rocket Loader / Email Address Obfuscation (for Strict CSP), and bypass cache on `/api/*` and HTML.
- [ ] Configure unique `CROWDSEC_BOUNCER_KEY` and verify CrowdSec collections (`nginx`, `http-cve`, `base-http-scenarios`, `appsec-virtual-patching`, `appsec-generic-rules`) are active.
- [ ] Configure Anubis (`ANUBIS_COOKIE_DOMAIN`, `ANUBIS_DIFFICULTY`, `ANUBIS_ED25519_PRIVATE_KEY_HEX`) and verify `deploy/edge/anubis/botPolicies.yaml` challenges untrusted scrapers while allowing verified search crawlers on public HTML.
- [ ] Verify `POST /api/stripe/webhook` bypasses Anubis PoW and preserves raw request bodies for Stripe signature verification.
- [ ] Verify OAuth callbacks (`/api/auth/callback/*` and `/api/auth/oauth2/callback/*`, including Apple Sign-In `form_post` per [ADR-007](../adr/ADR-007-multi-channel-authentication-and-account-linking.md)) bypass Anubis PoW in [`deploy/edge/nginx/collegeflow.conf`](../../deploy/edge/nginx/collegeflow.conf) and [`deploy/edge/anubis/botPolicies.yaml`](../../deploy/edge/anubis/botPolicies.yaml).
- [ ] Verify `X-Robots-Tag: noindex, nofollow` is returned on `/api/*` responses.
- [ ] Set `TRUST_PROXY_HOPS=1` on Express BFF to match Hop 1 `CF-Connecting-IP` real-IP restoration.

### Application-Layer API Hardening
- [ ] Configure `ALTCHA_HMAC_SECRET` (distinct from `BETTER_AUTH_SECRET`) and ensure `ALTCHA_DISABLED` is unset / `false` in production.
- [ ] Verify Strict nonce CSP, Fetch Metadata middleware, HSTS `preload`, `Permissions-Policy`, strict CORS allowlist, tiered Redis-backed rate limits, honeypot IP blocking, and anonymous pagination caps on `/api/explore/universities`.
- [ ] Confirm legacy endpoints (`GET /api/universities`, `GET /api/users/:email`, `POST /api/users`) return `404` and `/api/proxy` requires `ADMIN` authentication.

### Core Database & Infrastructure Hardening (`deploy/db/` & `prisma/sql/`)
- [ ] Apply least-privilege PostgreSQL roles (`prisma/sql/security-roles.sql`) and eliminate runtime `postgres` superuser usage.
- [ ] Configure `DATABASE_URL` (`bff_app_rw`) and dedicated read-only `DATABASE_EXPLORE_URL` (`bff_explore_ro`) with SSL (`sslmode=prefer` internal Docker / `require` remote).
- [ ] Apply PostgreSQL Row-Level Security policies (`prisma/sql/security-rls.sql`) with `FORCE ROW LEVEL SECURITY` on all tenant-owned tables.
- [ ] Deploy `PgBouncer` (`pool_mode = transaction`, `scram-sha-256`, `max_db_connections = 80`), `pgaudit`, `pg_stat_statements`, and `pgBackRest` encrypted PITR backups (see `deploy/db/`).
- [ ] Configure Redis ACL credentials (`REDIS_URL`, `REDIS_USERNAME`, `REDIS_PASSWORD`) with `noeviction` and isolate PostgreSQL/Redis on `internal: true` Docker networks with zero public host ports.

## Related ADRs & PRDs

- [ADR-003](../adr/ADR-003-vite-middleware-vs-reusable-bff.md) — Production BFF requirement (Decision Gate #3).
- [PRD-603](../prd/60-trust-operations/PRD-603-security-hardening-and-anti-scraping.md) — Platform Security Hardening, Anti-Scraping, and Core Database Protection.
