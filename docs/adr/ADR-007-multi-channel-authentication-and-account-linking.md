# ADR-007: Multi-Channel Authentication, Locale-Aware Login & Account Linking

*   **Status:** Accepted
*   **Scope:** Authentication, Identity Architecture & Security Boundary
*   **Author:** Antigravity (AI Architect)
*   **Date:** 2026-12-02

---

## Context

CollegeFlow serves both international/overseas families (`en`) and Chinese-speaking families (`zh` / `zht`) on a single site with dynamic language switching. Currently, [server/server.ts](../../server/server.ts) runs **Better Auth (`v1.6.11`)** backed by PostgreSQL (unified `User` model + Better Auth `account`/`session`/`verification` tables) and Redis, but only exposes `emailAndPassword` login. Additionally, `/api/auth/me` looks up `prisma.user` by `baUser.email`, which prevents email-less sign-in methods (phone number, WeChat).

We need a mature, industry-standard authentication architecture that:
1. Presents login options dynamically based on the active site language (`en` vs `zh`/`zht`) on the same deployment.
2. Ships **Phase 1** immediately: **Google**, **Apple**, **Facebook**, **Email OTP**, and existing **Email + Password**, plus multi-method **Account Linking** in Account Settings.
3. Reserves clean, zero-refactor extension points for **Phase 2** (pending Mainland China business verification): **WeChat Open Platform QR login** and **Phone Number SMS OTP**.
4. Allows users to sign in without an email address while preserving full compatibility with Better Auth and existing user/workspace/billing relations.

---

## Architectural Decision

We keep **Better Auth (`v1.6.11`)** as the single unified identity layer (extracted from `server/server.ts` into `server/auth.ts`), rather than adopting a third-party hosted Auth SaaS (Clerk / Auth0 / Authing), to avoid migration cost, MAU lock-in, and domestic/overseas network fragmentation.

```mermaid
flowchart LR
  UI["Frontend LoginPage / SettingsDrawer\nDynamic order by locale (en vs zh/zht)"] --> BFF["Express BFF /api/auth/*\n(server/auth.ts)"]
  BFF --> BA["Better Auth 1.6.11"]
  BA --> P1["Phase 1 Active\nGoogle · Apple · Facebook\nEmail OTP · Email+Password"]
  BA --> P2["Phase 2 Reserved\nWeChat (genericOAuth)\nPhone OTP (phoneNumber)"]
  BA --> DB[("PostgreSQL\nUser + account + session + verification")]
  BA --> Redis[("Redis\nSession Cache + OTP Rate Limit")]
```

### 1. Unified Identity & Email-Less User Support

1. **Switch `/api/auth/me` Lookup Primary Key to `user.id`**
   - Replace `prisma.user.findUnique({ where: { email: baUser.email.toLowerCase() } })` with `prisma.user.findUnique({ where: { id: baUser.id } })`.
   - Keep `User` as the single source of truth for `role`, `userType`, workspaces, and billing subscriptions.
2. **Internal Placeholder Email Strategy**
   - Because Better Auth's core schema requires a non-null unique `User.email`, email-less accounts (Phase 2 Phone OTP / WeChat) use Better Auth's official temp-email pattern: `phone_<hash>@users.collegeflow.local` and `wx_<hash>@users.collegeflow.local`.
   - Extend Prisma `User` with:
     - `phoneNumber String? @unique`
     - `phoneNumberVerified Boolean @default(false)`
   - `/api/auth/me` returns a derived `hasRealEmail: boolean` (false when ending in `@users.collegeflow.local`). The UI renders "No email linked" and allows binding a real email at any time.

### 2. Phase 1 Channels (Immediate Implementation)

| Channel | Better Auth Mechanism | Key Implementation Notes |
| :--- | :--- | :--- |
| **Google** | `socialProviders.google` | Standard OAuth 2.0 (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`). Trusted email provider. |
| **Apple** | `socialProviders.apple` | Sign in with Apple (`APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`). Dynamically sign ES256 client-secret JWT on demand (avoids 6-month manual rotation). Add `https://appleid.apple.com` to `trustedOrigins` for `form_post` callbacks. |
| **Facebook** | `socialProviders.facebook` | Standard OAuth 2.0 (`FACEBOOK_CLIENT_ID`, `FACEBOOK_CLIENT_SECRET`, scope `email,public_profile`). Not in `trustedProviders` for auto-merge because Facebook emails may be unverified. |
| **Email OTP** | `emailOTP()` plugin | 6-digit numeric OTP, 5-minute TTL, Redis-backed rate limiting (60s cooldown, brute-force cap). Auto-creates account on first OTP sign-in or signs into existing account. |
| **Email + Password** | `emailAndPassword` (existing) | Retained for backward compatibility and enterprise/counselor users. |

### 3. Production Transactional Email Recommendation

Existing [server/email.ts](../../server/email.ts) uses standard `nodemailer` SMTP transport with `EMAIL_DEV_MODE=true` console fallback.

*   **Recommended Primary (Launch & Growth): Resend (via SMTP)**
    *   **Zero code change**: Resend exposes native SMTP (`smtp.resend.com`, port `465`, user `resend`, password `<RESEND_API_KEY>`), plugging directly into existing `nodemailer`.
    *   **Deliverability & DX**: Strong inbox placement across Gmail, Outlook, iCloud, QQ Mail, and 163 Mail; built-in SPF/DKIM/DMARC wizard; free tier (3,000 emails/month, 100/day) covers early launch, with predictable \$20/mo Pro tier.
*   **High-Volume Scale Alternative: Amazon SES (SMTP)**
    *   Switchable purely via env vars (`EMAIL_HOST=email-smtp.<region>.amazonaws.com`) if monthly transactional volume exceeds ~100k emails (\$0.10 per 1,000 emails).
*   **Local Development**: Keep `EMAIL_DEV_MODE=true` (prints verification links and 6-digit OTPs to BFF console).

### 4. Account Linking & Anti-Lockout Policy

Configure Better Auth `account.accountLinking`:
*   `enabled: true`
*   `trustedProviders: ['google', 'apple', 'email-otp']` — safe automatic linking when verified emails match.
*   `allowDifferentEmails: true` — allows a signed-in user to link Google, Apple Private Relay, Facebook, Phone, and WeChat under one `User`.
*   **UI Entry Point**: Add a **Connected Accounts / 已绑定登录方式** section inside `SettingsDrawer` → `SecurityTab`.
*   **Anti-Lockout Guard**: Disallow unlinking the user's last remaining credential/provider (must have at least 1 other linked OAuth provider, verified email+password, or verified phone).

### 5. Locale-Aware Presentation & Capability Discovery

Expose `GET /api/auth/providers` returning runtime-enabled providers (derived from configured env vars):
*   **English (`en`)**: Top primary buttons for **Google / Apple / Facebook** → divider → **Email OTP / Password** tabs.
*   **Chinese (`zh` / `zht`)**: Top primary entry for **WeChat QR / Phone OTP** (when Phase 2 enabled) and **Email OTP / Password** → secondary collapsed/footer row for **Google / Apple / Facebook** (serving overseas Chinese students/parents).
*   Unconfigured providers are omitted by the API so no dead OAuth buttons ever appear in dev or staging.

### 6. Phase 2 Reserved Interfaces (China Compliance Ready)

1.  **Phone Number OTP (`server/sms.ts` + Better Auth `phoneNumber` plugin)**
    *   Define `SmsProvider` interface (`sendOtp(phoneE164: string, code: string, locale: 'zh' | 'en'): Promise<void>`).
    *   Ship `DevConsoleSmsProvider` in Phase 1; add `AliyunSmsProvider` / `TencentSmsProvider` once Mainland SMS signature & template approvals are complete, activated via `SMS_PROVIDER=aliyun|tencent`.
    *   Route by country calling code (`+86` → Aliyun/Tencent; optional non-`+86` → Twilio/AWS SNS).
2.  **WeChat Open Platform QR Login (`server/authProviders/wechat.ts` + `genericOAuth` plugin)**
    *   Encapsulate WeChat's non-standard OAuth 2.0 parameters (`appid`/`secret` instead of `client_id`/`client_secret`, `text/plain` JSON response parsing, `snsapi_login` scope).
    *   Normalize external identity to `unionid || openid` so future WeChat H5 / Mini Program logins map to the same `account` row without duplicating users.
    *   Auto-mounted only when `WECHAT_OPEN_APP_ID` and `WECHAT_OPEN_APP_SECRET` are set.

---

## Decision-1 (`gemini-decision-1`) Evaluation & Exclusion Rationale

*   **Status:** Explicitly Excluded.
*   **Rationale:** Authentication, OAuth 2.0 / OIDC token verification, cryptographic JWT signing (Apple `.p8`), OTP validation, rate limiting, and account-linking security boundaries are strictly deterministic security operations. Probabilistic or black-box model judgment is inappropriate and prohibited on identity/auth control paths.

---

## Environment Variables (Planned)

```bash
# Phase 1 — Social OAuth
GOOGLE_CLIENT_ID=""
GOOGLE_CLIENT_SECRET=""
FACEBOOK_CLIENT_ID=""
FACEBOOK_CLIENT_SECRET=""
APPLE_CLIENT_ID=""
APPLE_TEAM_ID=""
APPLE_KEY_ID=""
APPLE_PRIVATE_KEY=""

# Transactional Email (Production: Resend SMTP recommended)
EMAIL_DEV_MODE="false"
EMAIL_FROM="CollegeFlow <noreply@yourdomain.com>"
EMAIL_HOST="smtp.resend.com"
EMAIL_PORT="465"
EMAIL_SECURE="true"
EMAIL_USER="resend"
EMAIL_PASSWORD="" # Resend API Key

# Phase 2 — Reserved (China Domestic)
SMS_PROVIDER="console" # console | aliyun | tencent
WECHAT_OPEN_APP_ID=""
WECHAT_OPEN_APP_SECRET=""
```

---

## Consequences

*   **Positive**: Zero user migration; single unified `User` & session model across all regions; seamless future activation of WeChat and domestic SMS via env config; Resend SMTP integrates with zero new email dependencies.
*   **Trade-offs**: Apple Sign-In requires managing a `.p8` private key and `https://appleid.apple.com` CORS/origin handling; placeholder emails require consistent `hasRealEmail` checks in UI/email-sending code paths so notifications are never sent to `*.collegeflow.local`.
