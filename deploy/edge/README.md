# CollegeFlow Edge Stack (`deploy/edge/`)

Implements **Phase 2** edge hardening for [PRD-603](../../docs/prd/60-trust-operations/PRD-603-security-hardening-and-anti-scraping.md) behind **Cloudflare Public Proxy** or **Cloudflare Tunnel**.

## Architecture Profiles

### 1. Default: Cloudflare Public Proxy / Tunnel -> Edge Nginx -> Express BFF
Cloudflare WAF/Turnstile + BFF ALTCHA (`requireAltcha`) handle bot verification without a double-hop PoW proxy:

```text
Internet -> Cloudflare Proxy (:443) -> Edge Nginx (:443, CF-Connecting-IP real-ip, Host allowlist)
                                            ├── Billing webhooks ──► Express BFF (:38090)
                                            └── /api/* & SPA     ──► Express BFF (:38090)
```

### 2. Optional Two-Hop Anubis PoW (`--profile anubis`)
```text
Internet -> Cloudflare Proxy (:443)
         -> Nginx Hop 1 (:443, CF-Connecting-IP real-ip)
              ├── Billing webhooks & /api/auth/callback/* & /api/health ──► Express BFF (:38090)
              └── All other routes ──► Anubis (:8923) ──► Nginx Hop 2 (:8080, no site-wide cf_api cap) ──► Express BFF (:38090)
```

Note on `--profile crowdsec`: stock `openresty/openresty:1.27.1.1-alpine` does not bundle the CrowdSec Lua bouncer module. Keep `crowdsec` disabled unless using a custom OpenResty image with `crowdsec-openresty-bouncer` installed.

## Prerequisites

1. **TLS certificates** mounted at `./certs/fullchain.pem` and `./certs/privkey.pem` (or override `EDGE_SSL_CERT_DIR`).
2. **Cloudflare Origin Protection**: Either enable `--profile tunnel` with `CLOUDFLARE_TUNNEL_TOKEN` (closing VPS `:80/:443` publicly), or enable Cloudflare Authenticated Origin Pulls (mTLS) + firewall allowlist restricted to Cloudflare IPs.
3. **BFF `TRUST_PROXY_HOPS`**: Set `TRUST_PROXY_HOPS=1` on the Express BFF (Hop 1 restores `CF-Connecting-IP` and sets `X-Forwarded-For: $remote_addr`; Hop 2 preserves `$http_x_real_ip` without appending an internal hop).

## Deployment

```bash
# Default Cloudflare Proxy mode (Nginx only)
docker compose -f deploy/edge/docker-compose.edge.yml config
docker compose -f deploy/edge/docker-compose.edge.yml up -d

# With Cloudflare Tunnel
CLOUDFLARE_TUNNEL_TOKEN=... docker compose -f deploy/edge/docker-compose.edge.yml --profile tunnel up -d

# With Anubis PoW two-hop topology
EDGE_NGINX_CONF=./nginx/collegeflow.conf ANUBIS_ED25519_PRIVATE_KEY_HEX=$(openssl rand -hex 32) \
  docker compose -f deploy/edge/docker-compose.edge.yml --profile anubis up -d
```

## Smoke Tests

```bash
# 1. Unknown Host header is dropped (444 / connection closed)
curl -ik -H "Host: evil.example.com" https://localhost/

# 2. HTTP -> canonical HTTPS redirect
curl -I -H "Host: collegeflow.app" http://localhost/

# 3. API responses include X-Robots-Tag: noindex, nofollow and Cache-Control: private, no-store
curl -ik -H "Host: collegeflow.app" https://localhost/api/health

# 4. Billing webhooks bypass Anubis and preserve raw body
curl -ik -H "Host: collegeflow.app" -X POST https://localhost/api/billing/webhook/dodo \
  -H "Content-Type: application/json" -d '{"id":"evt_smoke_test"}'
```
