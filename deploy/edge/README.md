# CollegeFlow Edge Anti-Scraping Stack (`deploy/edge/`)

Implements **Phase 2** of [PRD-603](../../docs/prd/60-trust-operations/PRD-603-security-hardening-and-anti-scraping.md): a modular, permissively licensed edge defense stack combining **Nginx (OpenResty)**, **CrowdSec (LAPI + AppSec WAF)**, and **Anubis (MIT SHA-256 PoW reverse proxy)**.

## Architecture (Two-Hop Topology)

```text
Internet (:80/:443)
   │
   ▼
Nginx Hop 1 (:443 TLS + CrowdSec bouncer + baseline rate limits)
   ├── POST /api/stripe/webhook ──────────────────────────► Express BFF (:38090)
   │   (bypasses Anubis; strict rate limit + raw body)
   │
   └── All other routes
          │
          ▼
       Anubis (:8923, SHA-256 PoW + AI scraper block)
          │
          ▼
       Nginx Hop 2 (:8080 internal-only router)
          ├── /api/*  (adds X-Robots-Tag: noindex, nofollow)
          └── /*      (SPA assets & HTML)
          │
          ▼
       Express BFF (host.docker.internal:38090)
```

## Prerequisites

1. **TLS certificates** mounted at `./certs/fullchain.pem` and `./certs/privkey.pem` (or override `EDGE_SSL_CERT_DIR`).
2. **Environment variables** (create `deploy/edge/.env` — never commit):
   ```bash
   CROWDSEC_BOUNCER_KEY=<generate-strong-random-key>
   ANUBIS_COOKIE_DOMAIN=collegeflow.app
   ANUBIS_DIFFICULTY=4
   ANUBIS_ED25519_PRIVATE_KEY_HEX=$(openssl rand -hex 32)
   ```
3. **BFF `TRUST_PROXY_HOPS`**: Hop 2 preserves `X-Forwarded-For` from Hop 1 (`$http_x_forwarded_for`), so set `TRUST_PROXY_HOPS=1` on the Express BFF (or increase if an external cloud load balancer sits in front of Nginx).

## Deployment

```bash
# 1. Validate Compose configuration
docker compose -f deploy/edge/docker-compose.edge.yml config

# 2. Start the edge stack
docker compose -f deploy/edge/docker-compose.edge.yml up -d

# 3. Verify CrowdSec collections and register/check the Nginx bouncer key
docker exec collegeflow_edge_crowdsec cscli collections list
docker exec collegeflow_edge_crowdsec cscli bouncers list
```

## Smoke Tests

```bash
# 1. HTTP -> HTTPS 301 redirect
curl -I http://localhost/

# 2. Untrusted scripted client hitting /api/explore/universities receives Anubis PoW challenge
curl -ik https://localhost/api/explore/universities

# 3. Internal Hop 2 adds X-Robots-Tag: noindex, nofollow on /api/*
docker exec collegeflow_edge_nginx wget -S -O /dev/null http://127.0.0.1:8080/api/explore/universities 2>&1 | grep -i x-robots-tag

# 4. Stripe webhook bypasses Anubis (reaches BFF directly; invalid signature returns 400 from BFF, not Anubis PoW HTML)
curl -ik -X POST https://localhost/api/stripe/webhook \
  -H "Content-Type: application/json" \
  -d '{"id":"evt_smoke_test"}'

# 5. Inspect CrowdSec metrics and active decisions
docker exec collegeflow_edge_crowdsec cscli metrics
docker exec collegeflow_edge_crowdsec cscli decisions list
```
