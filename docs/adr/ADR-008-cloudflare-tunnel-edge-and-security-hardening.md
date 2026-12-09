<!--
@intent: Define the Zero-Trust Cloudflare Tunnel, hostname-scoped Edge WAF/Cache/TLS, and pre-launch Access gate architecture for CollegeFlow Phase 1.
@adr-decision: [ADR-008] Terminate public TLS at Cloudflare Edge and route traffic over authenticated Cloudflare Tunnel to Express BFF (:38090) with hostname-scoped rulesets.
@rejected: Never expose raw origin :80/:443 behind Cloudflare without Trusted IP/Tunnel; never override Tunnel Host header to 127.0.0.1; never enable Email Obfuscation or Rocket Loader; never stack Anubis 200 PoW + Hop-2 10 r/s behind Cloudflare; never use Redis allkeys-lru for security state.
@hard-gate: Extract client IP from verified CF-Connecting-IP in BFF and Better Auth; keep pre-launch Cloudflare Access gate active until Issue #1 Wave 1+2 land in NODE_ENV=production.
@taste-rule: Keep public repository docs strictly host-agnostic (zero private account/zone/tunnel IDs, personal emails, or secrets).
-->

# ADR-008: Cloudflare Tunnel Edge Architecture & Pre-Launch Security Hardening

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** Engineering & Operations
- **Related:** [PRD-603](../prd/60-trust-operations/PRD-603-security-hardening-and-anti-scraping.md), [ADR-003](ADR-003-vite-middleware-vs-reusable-bff.md), [ADR-006](ADR-006-role-based-user-management-and-collaborative-sharing.md), [ADR-007](ADR-007-multi-channel-authentication-and-account-linking.md), [03-cloudflare-edge-operations.md](../architecture/03-cloudflare-edge-operations.md), GitHub Issue `#1`

---

## 1. Context

CollegeFlow Phase 1 exposes the Vite SPA, Express BFF (`:38090`), Better Auth, and Explore AI (`POST /api/explore/chat`) to the public internet behind **Cloudflare Public Proxy** on a shared multi-subdomain zone.

Previously, `deploy/edge/` modeled a self-hosted two-hop origin topology (`Internet -> Nginx :443 -> Anubis :8923 -> Nginx :8080 -> Express BFF :38090`). Placing Cloudflare directly in front of that unmodified topology or a raw origin creates critical security and availability failures:

1. **Client IP collapse & self-DoS:** Without restoring `CF-Connecting-IP` and aligning Express `trust proxy` + Better Auth `ipAddressHeaders`, rate limiters, ALTCHA PoW, LLM token buckets, and 24h honeypot bans collapse onto Cloudflare edge IPs or `127.0.0.1`, causing site-wide lockouts.
2. **Origin IP bypass:** Exposing `:80/:443` publicly allows attackers who discover the origin IP to bypass Cloudflare WAF and spoof `CF-Connecting-IP` headers.
3. **Shared-zone collateral damage:** Mutating zone-wide `ssl: strict` or apex HSTS on a multi-service zone can break sibling subdomains using non-strict origins.
4. **CSP & caching conflicts:** Cloudflare Email Address Obfuscation and Rocket Loader inject inline scripts that conflict with Google Strict CSP, while default/aggressive caching can serve stale HTML or authenticated API responses.

---

## 2. Decision

### 2.1 Zero-Trust Origin Access via Cloudflare Tunnel (`cloudflared`)
- Terminate public HTTPS at Cloudflare Edge and route `https://<app-hostname>` over an authenticated outbound QUIC **Cloudflare Tunnel** directly to `http://127.0.0.1:38090` (Express BFF), with **zero** public `:80/:443` origin ports exposed.
- Preserve the incoming `Host` header verbatim on the Tunnel ingress rule (do **not** set `httpHostHeader: 127.0.0.1:38090`) so Better Auth `trustedOrigins`, CORS allowlists, and OAuth `redirect_uri` generation match the public HTTPS origin.

### 2.2 Hostname-Scoped Edge Rulesets over Zone-Wide Mutations
Apply all application edge controls as **hostname-scoped rulesets** matching `(http.host eq "<app-hostname>")` so sibling subdomains on the shared zone remain unaffected:
1. **Zone Minimum TLS (`1.2`):** Enforce `min_tls_version = "1.2"` at the zone level.
2. **Configuration Rule (`http_config_settings`):** Enforce `ssl: "strict"`, `automatic_https_rewrites: true`, `bic: true`, and explicitly disable `email_obfuscation: false` and `rocket_loader: false` to preserve Strict CSP compatibility.
3. **HTTPS Redirect (`http_request_dynamic_redirect`):** Force `301` redirect from HTTP to HTTPS preserving path and query string.
4. **Cache Rules (`http_request_cache_settings`):** Bypass cache (`cache: false`) for all non-`/assets/*` routes (`/api/*` and HTML entrypoints) while caching content-hashed Vite assets under `/assets/*`.
5. **HSTS Response Transform (`http_response_headers_transform`):** Inject `Strict-Transport-Security: max-age=31536000; includeSubDomains` on the app hostname only.
6. **Edge WAF & Rate Limiting (`http_request_firewall_custom`, `http_ratelimit`):** Block `/.env*`, `/.git*`, and honeypot endpoints (`/api/universities/export-all`, `/api/v1/dump`) at the edge; apply edge burst rate limiting on `/api/auth/*` and `/api/explore/chat`.

### 2.3 Real-IP Trust Chain Alignment
- In direct Cloudflare Tunnel mode, Express BFF and Better Auth MUST extract the client IP from the Cloudflare-verified `CF-Connecting-IP` header (and align `TRUST_PROXY_HOPS` + Better Auth `advanced.ipAddress.ipAddressHeaders: ["cf-connecting-ip"]`).
- If an intermediate VPS Nginx reverse proxy (`deploy/edge/`) is used instead of a direct Tunnel, Hop 1 MUST restrict `set_real_ip_from` to official Cloudflare CIDR ranges, set `real_ip_header CF-Connecting-IP`, and overwrite `X-Forwarded-For $remote_addr` instead of appending untrusted client headers.

### 2.4 Pre-Launch Zero Trust Access Gate
- While pre-launch hardening (Issue `#1` Wave 1 + Wave 2) or non-production BFF instances are reachable through the tunnel, gate the entire hostname (`/` and `/api/*`) behind a `self_hosted` **Cloudflare Zero Trust Access** policy (One-Time PIN allowlist). Remove this gate only after `NODE_ENV=production` and Wave 1 + Wave 2 verification checks pass.

### 2.5 AI Judgment & `gemini-decision-1` Boundary (Decision-1-First Invariant)
- **Where `gemini-decision-1` applies:** Explore AI closed-set NLU classification, academic scope gating, and prompt-injection detection continue to route through `gemini-decision-1` (`server/exploreDecisionNlu.ts`, `server/decisionClient.ts`) with explicit metering of `usage.total_input_tokens` inside the four-layer token quota and deterministic fallback rules when the Decisions API times out or is unconfigured.
- **Explicit exclusion rationale:** Network-edge controls in this ADR (TLS minimum version, HTTP-to-HTTPS redirect, cache bypass, HSTS header injection, WAF dotfile/honeypot blocking, edge rate limiting, and Zero Trust Access authentication) are deterministic infrastructure rules evaluated at Cloudflare Edge. `gemini-decision-1` is explicitly excluded because deterministic rules provide sub-millisecond, auditable, non-probabilistic enforcement with zero inference cost.

---

## 3. Rejected Alternatives

- **Raw `:80/:443` origin behind Cloudflare without Tunnel / mTLS:** Rejected because origin-IP discovery permits direct attacker traffic bypassing Cloudflare WAF and spoofing `CF-Connecting-IP`.
- **Stacking Anubis HTTP `200` PoW + Nginx Hop-2 `limit_req` (`$binary_remote_addr`) behind Cloudflare:** Rejected because Hop 2 sees only Anubis's single container IP (capping the whole site at 10 req/s) and HTTP `200` PoW pages risk CDN caching.
- **Overriding `httpHostHeader` on Tunnel ingress to `127.0.0.1:38090`:** Rejected because Better Auth OAuth callbacks, CORS checks, and password-reset URLs depend on the public `Host`.
- **Keeping `email_obfuscation` or `rocket_loader` enabled:** Rejected because Cloudflare injects inline `<script>` / script rewrites that break Google Strict CSP (`'nonce-...' 'strict-dynamic'`).
- **Zone-wide `ssl: strict` / apex HSTS `includeSubDomains` on a multi-service zone:** Rejected to avoid breaking sibling subdomains that terminate TLS differently.
- **Using Redis `maxmemory-policy allkeys-lru` for security state:** Rejected because cache pressure can evict daily LLM token counters, ALTCHA replay keys, and IP ban records.

---

## 4. Consequences & Verification

- **Positive:** Zero open origin ports; instant blast-radius isolation per hostname; non-`/assets/*` CDN cache poisoning prevented; unified pre-launch protection via Cloudflare Access.
- **Operational requirement:** Concrete per-host resource IDs (Zone ID, Tunnel UUID, Ruleset IDs, Access App ID) and personal operator emails must remain strictly in host-local private ops storage outside the public repository.
- **Verification:** Confirm HTTP `301` redirect, WAF `403` on `/.env`, `cf-cache-status: DYNAMIC` on `/api/health`, `Strict-Transport-Security` header presence, and `302` Cloudflare Access interception while the pre-launch gate is active.
