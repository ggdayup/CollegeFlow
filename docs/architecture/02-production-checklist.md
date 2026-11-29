# 02 — Production Deployment Checklist

> For local setup, ports, and the full environment variable template, see [README.md](../../README.md) and [.env.example](../../.env.example).

## Production Topology

```text
                ┌─────────────────────┐
                │   Load Balancer     │
                │   (Nginx / Cloud)   │
                └──────────┬──────────┘
                           │
              ┌────────────┼────────────┐
              │                         │
    ┌─────────▼─────────┐   ┌──────────▼─────────┐
    │  Express BFF      │   │  FastAPI Pipeline   │
    │  (Node 22)        │   │  (Python 3.11-3.12) │
    │  :38090           │   │  :38080             │
    │  Serves built SPA │   │  uv + Scrapy/Celery │
    └─────────┬─────────┘   └──────────┬─────────┘
              │                        │
    ┌─────────▼────────────────────────▼─────────┐
    │  PostgreSQL 16 + pgvector                  │
    │  - public: Prisma app tables               │
    │  - ipeds_raw / ipeds_meta / ipeds_curated  │
    └─────────────────────────────────────────────┘
    ┌─────────────────────────────────────────────┐
    │  Redis (cache; optional in-memory fallback) │
    └─────────────────────────────────────────────┘
```

## Pre-Launch Checklist

- [ ] `NODE_ENV=production` set on the Express BFF.
- [ ] `BETTER_AUTH_SECRET` generated with `openssl rand -base64 32` and stored in secrets manager (never committed).
- [ ] `BETTER_AUTH_URL` and `FRONTEND_URL` set to production HTTPS domains.
- [ ] `DATABASE_URL` points to managed PostgreSQL with SSL and automated backups.
- [ ] `REDIS_URL` points to managed Redis with auth enabled.
- [ ] `EMAIL_DEV_MODE=false` and production SMTP credentials configured (`EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_FROM`).
- [ ] Stripe production keys and webhook endpoint configured (`STRIPE_SECRET_KEY`, `STRIPE_PRO_PRICE_ID`, `STRIPE_COUNSELOR_PRICE_ID`, `STRIPE_WEBHOOK_SECRET`).
- [ ] Conversational discovery LLM credentials configured (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_TIMEOUT_MS`).
- [ ] `INTERNAL_FASTAPI_SECRET` configured between BFF and FastAPI pipeline.
- [ ] HTTPS/SSL, CORS allowlist, rate limiting, and error monitoring enabled.

## Related ADRs

- [ADR-003](../adr/ADR-003-vite-middleware-vs-reusable-bff.md) — Production BFF requirement (Decision Gate #3).
