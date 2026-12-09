<!--
@intent: Provide the host-agnostic Cloudflare Tunnel & Edge security operations runbook for CollegeFlow Phase 1.
@adr-decision: [ADR-008] Route public traffic via Cloudflare Edge -> Cloudflare Tunnel -> Express BFF (:38090) with hostname-scoped rulesets and pre-launch Access gating.
@rejected: Never commit concrete account/zone/tunnel/access IDs, personal emails, or .env/.env.local secrets into this public repository; never apply unvalidated rulesets blindly over existing sibling rules.
@hard-gate: Run --validate-only before applying any Cloudflare ruleset; verify Access gate returns 302 on / and /api/health before exposing any pre-hardening runtime; remove Access gate only after Issue #1 Wave 1+2 pass in NODE_ENV=production.
-->

# 03 — Cloudflare Edge Operations Runbook

> **Architecture Decision:** [ADR-008](../adr/ADR-008-cloudflare-tunnel-edge-and-security-hardening.md) · **Security Baseline:** [PRD-603](../prd/60-trust-operations/PRD-603-security-hardening-and-anti-scraping.md) · **Checklist:** [02-production-checklist.md](02-production-checklist.md)

This runbook documents the **Cloudflare Public Proxy + Cloudflare Tunnel** operating model for CollegeFlow Phase 1. All resource identifiers, domain-specific bindings, and credentials remain strictly outside this public repository in host-local private ops files (e.g. `~/.cloudflared/collegeflow-ops.md`).

---

## 1. Deployment Topologies

### Mode A — Cloudflare Tunnel Direct to Express BFF (Active Phase 1 Model)

```text
Internet
   │  HTTPS (TLS >= 1.2)
   ▼
Cloudflare Edge (WAF + Rate Limit + Cache Rules + HSTS + Pre-Launch Access)
   │  Authenticated QUIC Tunnel (no public :80/:443 origin ports)
   ▼
cloudflared (host/container daemon)
   │  HTTP loopback (Host header preserved verbatim; client IP in CF-Connecting-IP)
   ▼
Express BFF (127.0.0.1:38090, NODE_ENV=production)
   ├── Serves built Vite SPA (dist/)
   ├── Better Auth (uses CF-Connecting-IP for rate limits)
   └── Explore AI (/api/explore/*, ALTCHA + Redis quota pools + Decision 1)
```

- **Tunnel ingress rule requirement:** Forward `https://<app-hostname>` directly to `http://127.0.0.1:38090` **without** overriding `httpHostHeader` so Better Auth and CORS see the public hostname.
- **BFF trust-proxy requirement:** Extract client IP from `CF-Connecting-IP` (Express + Better Auth `advanced.ipAddress.ipAddressHeaders`) so all visitors do not collapse onto `127.0.0.1`.

### Mode B — Self-Hosted VPS Nginx + `deploy/edge/` Fallback

Use [`deploy/edge/docker-compose.edge.yml`](../../deploy/edge/docker-compose.edge.yml) only when not using Cloudflare Tunnel:
1. Lock origin firewall to Cloudflare IP ranges or enable **Authenticated Origin Pulls (mTLS)**.
2. Restore real IP in Nginx Hop 1 (`set_real_ip_from` Cloudflare CIDRs + `real_ip_header CF-Connecting-IP; real_ip_recursive on;`) and overwrite `proxy_set_header X-Forwarded-For $remote_addr;`.
3. Remove per-IP `limit_req` from Hop 2 (`:8080`) where traffic shares the Anubis container IP, and prevent CDN caching of Anubis HTTP `200` PoW responses.

---

## 2. Declarative Cloudflare Edge Baseline (`cf` CLI `v1.0.0`)

Always scope rules to `(http.host eq "<app-hostname>")` on shared zones so sibling subdomains are untouched, and **always run `--validate-only` before applying**.

| Control | Cloudflare Phase | Required Configuration |
| :--- | :--- | :--- |
| **Min TLS Version** | Zone setting | `min_tls_version = "1.2"` |
| **App Security Config** | `http_config_settings` | `ssl: "strict"`, `automatic_https_rewrites: true`, `bic: true`, `email_obfuscation: false`, `rocket_loader: false` |
| **Always Use HTTPS** | `http_request_dynamic_redirect` | `(http.host eq "<host>" and not ssl)` -> `301` `https://` preserving path & query |
| **Cache Rules** | `http_request_cache_settings` | Rule 1: `not starts_with(http.request.uri.path, "/assets/")` -> `cache: false` (bypass `/api/*` & HTML)<br>Rule 2: `starts_with(http.request.uri.path, "/assets/")` -> `cache: true` (30d edge TTL, respect origin) |
| **HSTS Header** | `http_response_headers_transform` | Set `Strict-Transport-Security: max-age=31536000; includeSubDomains` |
| **Custom WAF** | `http_request_firewall_custom` | `block` requests to `/.env*`, `/.git*`, `/api/universities/export-all`, `/api/v1/dump` |
| **Edge Rate Limit** | `http_ratelimit` | `block` bursts on `/api/auth/*` and `/api/explore/chat` (e.g. 20 req / 10s per `["cf.colo.id", "ip.src"]`) |

> **Safe update rule for shared zones:** When updating an existing ruleset (such as `http_request_cache_settings`), fetch the current ruleset via `cf rulesets get <ruleset-id>` and preserve all sibling rules intact when calling `cf rulesets replace <ruleset-id> --validate-only` -> apply.

---

## 3. Pre-Launch Zero Trust Access Gate SOP

Before **Wave 1 + Wave 2** security fixes are complete and verified under `NODE_ENV=production`, keep the entire application hostname gated behind a `self_hosted` **Cloudflare Zero Trust Access** policy:

1. **Enable Gate:** Create a `self_hosted` Access application covering `<app-hostname>` with an `allow` policy restricted to authorized operator email(s) via One-Time PIN (`onetimepin`).
2. **Verify Interception:** Both `/` and `/api/health` must return `HTTP/2 302` redirecting to Cloudflare Access login when unauthenticated.
3. **Go-Live Gate Removal (only after passing all checks below):**
   - Issue `#1` Wave 1 & Wave 2 merged, `npm audit --omit=dev` has 0 Critical/High CVEs, `npm test` + `npm run build` + `npm run preflight:prod` pass.
   - BFF running in `NODE_ENV=production` with `ALTCHA_DISABLED=false`, strong `ALTCHA_HMAC_SECRET` / `BETTER_AUTH_SECRET`, least-privilege DB roles (`bff_app_rw` + `bff_explore_ro` + RLS), and `noeviction` Redis.
   - Delete the temporary Access application using the host-local command recorded in the private ops file.

---

## 4. Live Edge Verification Playbook

Run after any DNS, Tunnel, or Cloudflare ruleset change (when Access gate is off, or using an Access service/session token):

```bash
HOST="<app-hostname>"

# 1. DNS resolves to Cloudflare proxied edge IPs
dig +short "$HOST"

# 2. HTTP redirects 301 -> HTTPS with HSTS
curl -sI --max-time 10 "http://$HOST/" | grep -iE "^(HTTP/|location:|strict-transport-security:)"

# 3. Edge WAF blocks sensitive dotfiles (403)
curl -sI --max-time 10 "https://$HOST/.env" | head -n 5

# 4. API responses bypass CDN cache (cf-cache-status: DYNAMIC) and emit HSTS
curl -sI --max-time 10 "https://$HOST/api/health" | grep -iE "^(HTTP/|cf-cache-status:|strict-transport-security:)"
```

---

## 5. Secret & Git Hygiene Invariants

- `.env` and `.env.local` must **never** be tracked in Git (`git ls-files .env .env.local` must always be empty).
- If any secret is ever committed to a public branch:
  1. Immediately revoke/rotate the exposed credential at the upstream provider.
  2. Delete stale feature branches containing the commit (or rewrite history with `git filter-repo` if on `main`), untrack the file via `git rm --cached`, and push cleanly.
  3. Store actual rotated keys only in gitignored `.env.local` / `.env.production` or a secrets manager.
