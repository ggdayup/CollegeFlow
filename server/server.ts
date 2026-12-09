/**
 * @intent: Express BFF hosting Better Auth unified sessions, multi-channel auth & account linking (ADR-007), entitlement middleware, workspace/comparison/report APIs, and `/api/explore` router.
 * @adr-decision: [ADR-001] [ADR-003] [ADR-004] [ADR-006] [ADR-007] Unified Prisma `User` table; Better Auth manages `account`/`session`/`verification` via raw `pg.Pool`; Prisma 7 uses `@prisma/adapter-pg`.
 * @rejected: Never instantiate `new PrismaClient()` without `@prisma/adapter-pg`; never move Better Auth tables into Prisma; never reintroduce `syncAppUserFromAuthUser()`.
 * @hard-gate: Mount `requireSession` + `requireEntitlement('PRO' | 'COUNSELOR')` (`GUEST < FREE < PRO < COUNSELOR < ADMIN`) on paid routes; register all API routes before static file serving.
 */
import './loadEnv';
import crypto from 'crypto';
import fs from 'fs/promises';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import pg from 'pg';
import pLimit from 'p-limit';
import { z } from 'zod';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { hashPassword } from 'better-auth/crypto';
import {
  createAuthInstance,
  getAuthProviderCapabilities,
  isPlaceholderEmail,
} from './auth';
import { escapeHtml } from './email';
import {
  setBillingPrisma,
  isBillingEnabled,
  getBillingPublicConfig,
  createCheckout,
  createPortal,
  getSubscriptionStatus,
  processWebhook,
  WebhookVerificationError,
} from './billing/service';
import { isBillingProviderId, normalizePlanId } from './billing/types';
import { generateComparisonPdf } from './pdfGenerator';
import { createExploreRouter } from './exploreRoutes';
import { expressProxyMiddleware } from './apiProxy';
import {
  altchaChallengeHandler,
  altchaChallengeRateLimiter,
  billingWebhookRateLimiter,
  checkIpBlockMiddleware,
  consumePdfUserRateLimit,
  consumeResendVerificationEmailLimit,
  corsMiddleware,
  createHoneypotRouter,
  cspNonceMiddleware,
  exploreCatalogRateLimiter,
  extraSecurityHeadersMiddleware,
  fetchMetadataMiddleware,
  getClientRateLimitKey,
  getSecurityRedis,
  globalApiRateLimiter,
  helmetMiddleware,
  normalizeClientIp,
  requireAltcha,
  resendVerificationIpRateLimiter,
  validateProductionSecurityEnv,
} from './security';
import {
  forTenant,
  setRlsPrisma,
  withInviteAcceptTx,
  withInviteTokenTx,
  withTenantTx,
} from './prismaRls';
import { getDecisionRuntimeConfig } from './decisionClient';

function isExploreFastFilterBypassEnabled(): boolean {
  const raw = (process.env.EXPLORE_FAST_FILTER_BYPASS ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

const IS_PROD = process.env.NODE_ENV === 'production';
if (IS_PROD) {
  const envCheck = validateProductionSecurityEnv();
  if (!envCheck.ok) {
    console.error('[BFF] FATAL production security env validation failed:', envCheck.errors.join(' | '));
    process.exit(1);
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.BFF_PORT || 38090;
const pdfConcurrencyLimit = pLimit(2);

app.disable('x-powered-by');
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 1));
app.use(cspNonceMiddleware);
app.use(helmetMiddleware);
app.use(extraSecurityHeadersMiddleware);
app.use(corsMiddleware);
app.use(fetchMetadataMiddleware);

// Create connection pool and Prisma client with PG adapter for Prisma 7
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
});
const explorePool = process.env.DATABASE_EXPLORE_URL
  ? new pg.Pool({ connectionString: process.env.DATABASE_EXPLORE_URL })
  : null;
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

setBillingPrisma(prisma);
setRlsPrisma(prisma);

// Mounted before express.json() so raw request bodies are preserved for webhook HMAC verification
app.post(
  '/api/billing/webhook/:provider',
  billingWebhookRateLimiter,
  express.raw({ type: 'application/json', limit: '256kb' }),
  async (req, res) => {
    if (!isBillingEnabled()) {
      return res.status(503).json({ error: 'BILLING_DISABLED', message: 'Billing is currently disabled.' });
    }
    const provider = String(req.params.provider || '').toLowerCase();
    if (!isBillingProviderId(provider)) {
      return res.status(400).json({ error: 'UNSUPPORTED_BILLING_PROVIDER' });
    }
    try {
      const result = await processWebhook(provider, req.body as Buffer, req.headers);
      res.json(result);
    } catch (err: unknown) {
      if (err instanceof WebhookVerificationError) {
        console.warn(`[BFF] Billing webhook verification failed (${provider}):`, err.message);
        return res.status(400).json({ error: 'WEBHOOK_VERIFICATION_FAILED' });
      }
      console.error(`[BFF] Billing webhook processing error (${provider}):`, err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  },
);

app.post(
  '/api/stripe/webhook',
  billingWebhookRateLimiter,
  express.raw({ type: 'application/json', limit: '256kb' }),
  async (req, res) => {
    if (!isBillingEnabled()) {
      return res.status(503).json({ error: 'BILLING_DISABLED', message: 'Billing is currently disabled.' });
    }
    try {
      const result = await processWebhook('stripe', req.body as Buffer, req.headers);
      res.json(result);
    } catch (err: unknown) {
      if (err instanceof WebhookVerificationError) {
        console.warn('[BFF] Stripe webhook verification failed:', err.message);
        return res.status(400).json({ error: 'WEBHOOK_VERIFICATION_FAILED' });
      }
      console.error('[BFF] Stripe webhook processing error:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  },
);

// Tighter pre-global 16kb JSON body limits for AI/public interactive Explore routes
const exploreJson16kb = express.json({ limit: '16kb' });
app.use('/api/explore/chat', exploreJson16kb);
app.use('/api/explore/chat/preview', exploreJson16kb);
app.use('/api/explore/copilot/draft', exploreJson16kb);
app.use('/api/explore/shortlists/:token/feedback', exploreJson16kb);

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// Honeypot trap routes (immediately block caller IP for 24h and return 404)
app.use(createHoneypotRouter());

// Enforce 24h honeypot IP bans across /api
app.use('/api', checkIpBlockMiddleware);

// Self-hosted invisible ALTCHA Proof-of-Work challenge endpoint
app.get('/api/security/altcha-challenge', altchaChallengeRateLimiter, altchaChallengeHandler);

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Global API rate limiter
app.use('/api', globalApiRateLimiter);

// ============================================
// Better Auth Configuration (ADR-007)
// ============================================

const {
  auth,
  emailTransporter,
  emailIsDevMode,
} = createAuthInstance({ pool, isProd: IS_PROD });
export { auth };

// ============================================
// Auth & Session Helpers
// ============================================

const SAFE_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  userType: true,
  schoolName: true,
  gradYear: true,
  counselorSpecialty: true,
  teacherSubject: true,
  customNote: true,
  counselorInviteCode: true,
  subscriptionStatus: true,
  subscriptionEndsAt: true,
  emailVerified: true,
  emailVerifiedAt: true,
  phoneNumber: true,
  phoneNumberVerified: true,
  disabled: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

type SafeUser = Prisma.UserGetPayload<{ select: typeof SAFE_USER_SELECT }>;

function isValidUuid(val: unknown): val is string {
  return typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
}

/** Extract current session user info from Better Auth via request cookies. */
async function fetchSession(
  req: express.Request,
): Promise<{ id?: string; email?: string; name?: string | null; emailVerified?: boolean } | null> {
  try {
    const baseUrl = process.env.BETTER_AUTH_URL || 'http://localhost:38090';
    const url = `${baseUrl}/api/auth/get-session`;

    const requestHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (value !== undefined && key !== 'content-length' && key !== 'host') {
        requestHeaders[key] = Array.isArray(value) ? value.join(', ') : String(value);
      }
    }

    const sessionRes = await auth.handler(new Request(url, { headers: requestHeaders }));
    if (!sessionRes.ok) return null;

    const text = await sessionRes.text();
    const data = JSON.parse(text) as {
      user?: { id?: string; email?: string; name?: string | null; emailVerified?: boolean };
    };
    return data.user || null;
  } catch {
    return null;
  }
}

async function resolveActiveSessionUser(req: express.Request): Promise<{
  user: SafeUser | null;
  disabled: boolean;
  session: { id?: string; email?: string; name?: string | null; emailVerified?: boolean } | null;
}> {
  const session = await fetchSession(req);
  if (!session?.id && !session?.email) {
    return { user: null, disabled: false, session: null };
  }

  let dbUser = session.id
    ? await prisma.user.findUnique({ where: { id: session.id }, select: SAFE_USER_SELECT })
    : null;

  if (!dbUser && session.email) {
    dbUser = await prisma.user.findUnique({
      where: { email: session.email.toLowerCase() },
      select: SAFE_USER_SELECT,
    });
  }

  if (!dbUser) {
    return { user: null, disabled: false, session };
  }
  if (dbUser.disabled) {
    return { user: null, disabled: true, session };
  }
  return { user: dbUser, disabled: false, session };
}

async function revokeAllUserSessions(userId: string): Promise<void> {
  try {
    const sessRes = await pool.query<{ token: string }>(
      `DELETE FROM "session" WHERE "userId" = $1 RETURNING "token"`,
      [userId],
    );
    const redis = getSecurityRedis();
    if (redis) {
      const keysToDelete: string[] = [`ba:active-sessions-${userId}`];
      for (const row of sessRes.rows) {
        if (row.token) {
          keysToDelete.push(`ba:${row.token}`);
        }
      }
      if (keysToDelete.length > 0) {
        await redis.del(...keysToDelete).catch(() => {});
      }
    }
  } catch (err) {
    console.warn('[BFF] Failed to revoke sessions for user:', userId, err);
  }
}

function clearBetterAuthSessionCookies(res: express.Response): void {
  const cookieNames = [
    'better-auth.session_token',
    '__Secure-better-auth.session_token',
    'better-auth.session_data',
    '__Secure-better-auth.session_data',
  ];
  for (const name of cookieNames) {
    res.clearCookie(name, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: IS_PROD,
    });
  }
}

// ============================================
// Auth Routes
// ============================================

// GET /api/auth/providers - dynamic runtime login provider capabilities (ADR-007)
app.get('/api/auth/providers', (_req, res) => {
  res.json(getAuthProviderCapabilities());
});

// GET /api/auth/linked-accounts - list linked OAuth/credential accounts for current user
app.get('/api/auth/linked-accounts', async (req, res) => {
  try {
    const { user: dbUser, disabled } = await resolveActiveSessionUser(req);
    if (disabled) {
      return res.status(403).json({ error: 'Account has been disabled', code: 'ACCOUNT_DISABLED' });
    }
    if (!dbUser) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const [accountsRes, pwRow] = await Promise.all([
      pool.query<{
        id: string;
        providerId: string;
        accountId: string;
        createdAt: Date;
      }>(
        `SELECT id, "providerId", "accountId", "createdAt"
         FROM account
         WHERE "userId" = $1
         ORDER BY "createdAt" ASC`,
        [dbUser.id],
      ),
      prisma.user.findUnique({
        where: { id: dbUser.id },
        select: { passwordHash: true },
      }),
    ]);

    const hasCredentialRow = accountsRes.rows.some((row) => row.providerId === 'credential');
    const hasPassword = hasCredentialRow || Boolean(pwRow?.passwordHash);
    const hasRealEmail = !isPlaceholderEmail(dbUser.email);

    res.json({
      accounts: accountsRes.rows.map((row) => ({
        id: row.id,
        providerId: row.providerId,
        accountId: row.accountId,
        createdAt: row.createdAt,
      })),
      hasPassword,
      hasRealEmail,
      email: hasRealEmail ? dbUser.email : null,
      emailVerified: hasRealEmail ? dbUser.emailVerified : false,
      phoneNumber: dbUser.phoneNumber || null,
      phoneNumberVerified: dbUser.phoneNumberVerified,
      capabilities: getAuthProviderCapabilities(),
    });
  } catch (e: unknown) {
    console.error('[BFF] Error fetching linked accounts:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// POST /api/auth/unlink-account - safely unlink a connected OAuth provider with anti-lockout guard
app.post('/api/auth/unlink-account', async (req, res) => {
  try {
    const { user: dbUser, disabled } = await resolveActiveSessionUser(req);
    if (disabled) {
      return res.status(403).json({ error: 'Account has been disabled', code: 'ACCOUNT_DISABLED' });
    }
    if (!dbUser) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const providerId = typeof req.body?.providerId === 'string' ? req.body.providerId.trim() : '';
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId.trim() : undefined;
    if (!providerId) {
      return res.status(400).json({ error: 'providerId is required' });
    }
    if (providerId === 'credential') {
      return res.status(400).json({ error: 'Cannot unlink password credential directly.' });
    }

    const accountsRes = await pool.query<{ id: string; providerId: string; accountId: string }>(
      `SELECT id, "providerId", "accountId" FROM account WHERE "userId" = $1`,
      [dbUser.id],
    );

    const target = accountsRes.rows.find(
      (row) => row.providerId === providerId && (!accountId || row.accountId === accountId),
    );
    if (!target) {
      return res.status(404).json({ error: 'Linked account not found.' });
    }

    // Anti-lockout guard: ensure at least 1 other usable sign-in method remains after unlinking
    const remainingAccountRows = accountsRes.rows.filter((row) => row.id !== target.id);
    const hasEmailOtpFallback = !isPlaceholderEmail(dbUser.email) && dbUser.emailVerified;
    const hasPhoneFallback = dbUser.phoneNumberVerified;
    const totalRemainingMethods =
      remainingAccountRows.length +
      (hasEmailOtpFallback && !remainingAccountRows.some((r) => r.providerId === 'credential') ? 1 : 0) +
      (hasPhoneFallback ? 1 : 0);

    if (totalRemainingMethods < 1) {
      return res.status(400).json({
        error: 'Cannot unlink your last remaining sign-in method. Link another account or verify an email first.',
        code: 'LAST_AUTH_METHOD',
      });
    }

    await pool.query(`DELETE FROM account WHERE id = $1 AND "userId" = $2`, [target.id, dbUser.id]);
    res.json({ success: true, unlinkedProviderId: providerId });
  } catch (e: unknown) {
    console.error('[BFF] Error unlinking account:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/auth/me - return current authenticated user info (ID-first lookup for email-less users)
// Must be BEFORE the generic /api/auth middleware so it's not intercepted
app.get('/api/auth/me', async (req, res) => {
  try {
    const { user: dbUser, disabled, session: baUser } = await resolveActiveSessionUser(req);

    if (disabled) {
      return res.status(403).json({ error: 'Account has been disabled', code: 'ACCOUNT_DISABLED' });
    }

    if (!baUser) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    // If the Prisma User doesn't exist yet (legacy account), create it using SAFE_USER_SELECT
    if (!dbUser && baUser.email) {
      const newUser = await prisma.user.create({
        data: {
          ...(baUser.id ? { id: baUser.id } : {}),
          email: baUser.email.toLowerCase(),
          name: baUser.name || null,
          role: 'FREE',
          userType: 'STUDENT',
          subscriptionStatus: 'none',
          passwordHash: '',
          emailVerified: !!baUser.emailVerified,
          emailVerifiedAt: baUser.emailVerified ? new Date() : null,
        },
        select: SAFE_USER_SELECT,
      });
      const hasRealEmail = !isPlaceholderEmail(newUser.email);
      return res.json({
        ...newUser,
        hasRealEmail,
        emailVerified: hasRealEmail ? (baUser.emailVerified || newUser.emailVerified) : false,
      });
    }

    if (!dbUser) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const hasRealEmail = !isPlaceholderEmail(dbUser.email);
    return res.json({
      ...dbUser,
      hasRealEmail,
      emailVerified: hasRealEmail ? (baUser.emailVerified || dbUser.emailVerified) : false,
      emailVerifiedAt:
        hasRealEmail && baUser.emailVerified && !dbUser.emailVerifiedAt
          ? new Date()
          : dbUser.emailVerifiedAt,
    });
  } catch (e: unknown) {
    console.error('[BFF] Error fetching session:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// Mount Better Auth handler at /api/auth/*
// Handles: POST /api/auth/sign-up/email, POST /api/auth/sign-in/email,
//          POST /api/auth/sign-out, GET /api/auth/get-session, etc.
app.use('/api/auth', async (req, res, next) => {
  const localAuthRoutes = new Set([
    'GET /verify-status',
    'PATCH /resend-verification',
    'POST /verify-email',
  ]);
  if (localAuthRoutes.has(`${req.method} ${req.path}`)) {
    return next();
  }

  const baseUrl = process.env.BETTER_AUTH_URL || 'http://localhost:38090';
  const url = `${baseUrl}${req.originalUrl}`;

  // Intercept sign-in for disabled account check
  const isSignIn =
    req.method === 'POST' &&
    (req.path === '/sign-in/email' || req.path === '/sign-in/email-otp');
  const isSignUp = req.method === 'POST' && req.path === '/sign-up/email';
  if (isSignIn && typeof req.body?.email === 'string') {
    const user = await prisma.user.findUnique({
      where: { email: req.body.email.trim().toLowerCase() },
      select: { disabled: true },
    });
    if (user?.disabled) {
      return res.status(403).json({
        error: 'Account has been disabled. Please contact support.',
        code: 'ACCOUNT_DISABLED',
      });
    }
  }

  const requestHeaders: Record<string, string> = {};
  const hasBody = !['GET', 'HEAD'].includes(req.method) && req.body && Object.keys(req.body).length > 0;
  const incomingContentType = String(req.headers['content-type'] || '').toLowerCase();
  const isFormUrlEncoded = incomingContentType.includes('application/x-www-form-urlencoded');

  for (const [key, value] of Object.entries(req.headers)) {
    if (value !== undefined && key !== 'content-length' && key !== 'host') {
      // Only forward Content-Type if there's actually a body
      if (key === 'content-type' && !hasBody) continue;
      requestHeaders[key] = Array.isArray(value) ? value.join(', ') : String(value);
    }
  }
  // Overwrite forwarded client IP headers with normalized CF-Connecting-IP / trusted-proxy IP to stop rate-limit spoofing
  const normalizedIp = getClientRateLimitKey(req);
  requestHeaders['cf-connecting-ip'] = normalizedIp;
  requestHeaders['x-real-ip'] = normalizedIp;
  requestHeaders['x-forwarded-for'] = normalizedIp;

  // Ensure Content-Type matches body serialization (preserve form_post for Sign in with Apple)
  if (hasBody && !requestHeaders['content-type']) {
    requestHeaders['content-type'] = isFormUrlEncoded
      ? 'application/x-www-form-urlencoded'
      : 'application/json';
  }
  // Note: intentionally do NOT inject synthetic Origin/Referer headers so Better Auth enforces browser CSRF checks

  let serializedBody: string | undefined;
  if (hasBody) {
    if (isFormUrlEncoded) {
      const formParams = new URLSearchParams();
      for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
        if (v !== undefined && v !== null) {
          formParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
        }
      }
      serializedBody = formParams.toString();
    } else {
      serializedBody = JSON.stringify(req.body);
    }
  }

  const webRequest = new Request(url, {
    method: req.method,
    headers: requestHeaders,
    body: serializedBody,
  });

  const response = await auth.handler(webRequest);

  const responseText = await response.text();
  let responseJson: unknown = null;
  if (responseText) {
    try {
      responseJson = JSON.parse(responseText);
    } catch {
      responseJson = null;
    }
  }

  // After successful sign-up or sign-in, update lastLoginAt
  if ((isSignUp || isSignIn) && response.ok && typeof req.body?.email === 'string') {
    const email = req.body.email.trim().toLowerCase();
    prisma.user.update({
      where: { email },
      data: { lastLoginAt: new Date() },
    }).catch(() => { /* ignore - user may not exist yet */ });
  }

  res.status(response.status);
  // Forward Set-Cookie headers (special handling needed - not included in entries())
  const setCookies = response.headers.getSetCookie?.();
  if (setCookies && setCookies.length > 0) {
    for (const cookie of setCookies) {
      res.appendHeader('Set-Cookie', cookie);
    }
  }
  // Forward other headers
  response.headers.forEach((value, key) => {
    if (key !== 'set-cookie') {
      res.setHeader(key, value);
    }
  });

  if (responseText) {
    if (responseJson !== null) {
      res.json(responseJson);
    } else {
      res.send(responseText);
    }
  } else {
    res.end();
  }
});

// ============================================
// Email Verification Endpoints
// ============================================

// GET /api/auth/verify-status - returns email verification status for current user
app.get('/api/auth/verify-status', async (req, res) => {
  try {
    const { user, disabled } = await resolveActiveSessionUser(req);
    if (disabled) {
      return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account has been disabled' });
    }
    if (!user) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const hasRealEmail = !isPlaceholderEmail(user.email);
    const isVerified = hasRealEmail && Boolean(user.emailVerified);

    res.json({
      emailVerified: isVerified,
      emailVerifiedAt: user.emailVerifiedAt || null,
      email: hasRealEmail ? user.email : null,
    });
  } catch (e: unknown) {
    console.error('[BFF] Error fetching verify status:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// PATCH /api/auth/resend-verification - resend verification email (IP rate limited + ALTCHA + per-email cooldown)
app.patch(
  '/api/auth/resend-verification',
  resendVerificationIpRateLimiter,
  requireAltcha,
  async (req, res) => {
    try {
      const { user: activeUser, disabled } = await resolveActiveSessionUser(req);
      if (disabled) {
        return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account has been disabled' });
      }

      const rawEmail = activeUser?.email
        ? activeUser.email
        : typeof req.body?.email === 'string'
          ? req.body.email
          : '';
      const parsedEmail = z.string().trim().email().max(254).safeParse(rawEmail.toLowerCase());
      if (!parsedEmail.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Valid email is required' });
      }
      const email = parsedEmail.data;

      const allowed = await consumeResendVerificationEmailLimit(email);
      if (!allowed) {
        return res.status(429).json({
          error: 'TOO_MANY_REQUESTS',
          message: 'Verification email requested too frequently. Please try again later.',
        });
      }

      const dbUser = await prisma.user.findUnique({
        where: { email },
        select: { emailVerified: true, disabled: true },
      });

      const genericSuccessPayload = {
        ok: true,
        message: 'If your account requires verification, an email has been sent.',
      };

      if (!dbUser || dbUser.disabled || dbUser.emailVerified || isPlaceholderEmail(email)) {
        return res.json(genericSuccessPayload);
      }

      // Generate a new verification token via Better Auth
      const baseUrl = process.env.BETTER_AUTH_URL || 'http://localhost:38090';
      const requestHeaders: Record<string, string> = {};
      for (const [key, value] of Object.entries(req.headers)) {
        if (value !== undefined && key !== 'content-length' && key !== 'host') {
          requestHeaders[key] = Array.isArray(value) ? value.join(',') : String(value);
        }
      }
      if (!requestHeaders['origin']) requestHeaders['origin'] = baseUrl;
      if (!requestHeaders['content-type']) requestHeaders['content-type'] = 'application/json';
      const normalizedIp = normalizeClientIp(req.ip || req.socket.remoteAddress);
      requestHeaders['x-real-ip'] = normalizedIp;
      requestHeaders['x-forwarded-for'] = normalizedIp;

      const resendReq = new Request(`${baseUrl}/api/auth/send-verification-email`, {
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify({ email }),
      });

      await auth.handler(resendReq);
      res.json(genericSuccessPayload);
    } catch (e: unknown) {
      console.error('[BFF] Error resending verification:', e);
      res.status(500).json({ error: 'Internal Server Error' });
    }
  },
);

// POST /api/auth/verify-email - verify email using token from verification link
app.post('/api/auth/verify-email', async (req, res) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token) {
      return res.status(400).json({ error: 'Token is required' });
    }

    // Use Better Auth's email verification endpoint
    const baseUrl = process.env.BETTER_AUTH_URL || 'http://localhost:38090';
    const requestHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (value !== undefined && key !== 'content-length' && key !== 'host') {
        requestHeaders[key] = Array.isArray(value) ? value.join(',') : String(value);
      }
    }
    if (!requestHeaders['origin']) requestHeaders['origin'] = baseUrl;
    if (!requestHeaders['content-type']) requestHeaders['content-type'] = 'application/json';

    const verifyReq = new Request(`${baseUrl}/api/auth/verify-email?token=${encodeURIComponent(token)}`, {
      method: 'GET',
      headers: requestHeaders,
    });

    const verifyRes = await auth.handler(verifyReq);

    if (!verifyRes.ok) {
      const errorText = await verifyRes.text();
      let errorBody: Record<string, unknown> = {};
      try { errorBody = JSON.parse(errorText); } catch { /* ignore */ }
      return res.status(verifyRes.status).json({
        error: (errorBody.message as string) || 'Verification failed',
      });
    }

    const setCookies = verifyRes.headers.getSetCookie?.();
    if (setCookies && setCookies.length > 0) {
      for (const cookie of setCookies) {
        res.appendHeader('Set-Cookie', cookie);
      }
    }

    const responseText = await verifyRes.text();
    let responseData: { user?: { email?: string } } = {};
    try { responseData = JSON.parse(responseText); } catch { /* ignore */ }

    if (responseData.user?.email) {
      const email = responseData.user.email.toLowerCase();
      await prisma.user.update({
        where: { email },
        data: { emailVerified: true, emailVerifiedAt: new Date() },
      }).catch(() => { /* ignore - user may not exist in Prisma table yet */ });
    }

    res.json({ message: 'Email verified successfully', verified: true });
  } catch (e: unknown) {
    console.error('[BFF] Error verifying email:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ============================================
// Authorization Middlewares
// ============================================

async function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  const { user, disabled } = await resolveActiveSessionUser(req);
  if (disabled) {
    return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account has been disabled' });
  }
  if (!user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  if (user.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  (req as express.Request & { user: SafeUser }).user = user;
  next();
}

/**
 * Backend entitlement enforcement (PRD-500, ADR-004).
 * Checks user.role against required tier before allowing feature access.
 */
function requireEntitlement(requiredRole: 'PRO' | 'COUNSELOR') {
  return async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const existing = (req as express.Request & { user?: SafeUser }).user;
    let user: SafeUser | null = existing && !existing.disabled ? existing : null;
    if (!user) {
      const resolved = await resolveActiveSessionUser(req);
      if (resolved.disabled) {
        return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account has been disabled' });
      }
      user = resolved.user;
    }
    if (!user) {
      return res.status(401).json({ error: 'UNAUTHORIZED' });
    }
    const tierOrder = ['GUEST', 'FREE', 'PRO', 'COUNSELOR', 'ADMIN'];
    const userIdx = tierOrder.indexOf(user.role);
    const requiredIdx = tierOrder.indexOf(requiredRole);
    if (userIdx < requiredIdx) {
      return res.status(403).json({
        error: 'UPGRADE_REQUIRED',
        currentTier: user.role,
        requiredTier: requiredRole,
      });
    }
    (req as express.Request & { user: SafeUser }).user = user;
    next();
  };
}

// ============================================
// User Settings Endpoints (Session-based)
// ============================================

const updateMeSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  userType: z.enum(['STUDENT', 'TEACHER', 'COUNSELOR', 'PARENT', 'OTHER']).optional(),
  schoolName: z.string().trim().max(150).nullable().optional(),
  gradYear: z
    .union([
      z.number().int().min(1990).max(2045),
      z.string().trim().regex(/^\d{4}$/),
      z.null(),
    ])
    .optional(),
  counselorSpecialty: z.string().trim().max(150).nullable().optional(),
  teacherSubject: z.string().trim().max(150).nullable().optional(),
  customNote: z.string().trim().max(2000).nullable().optional(),
});

// GET /api/users/me - get current user profile
app.get('/api/users/me', async (req, res) => {
  try {
    const { user, disabled } = await resolveActiveSessionUser(req);
    if (disabled) {
      return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account has been disabled' });
    }
    if (!user) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    res.json(user);
  } catch (e: unknown) {
    console.error('[BFF] Error fetching current user profile:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// PATCH /api/users/me - update profile fields (strictly bounded allowlist, never mutates role/disabled/subscription)
app.patch('/api/users/me', async (req, res) => {
  try {
    const { user: currentUser, disabled } = await resolveActiveSessionUser(req);
    if (disabled) {
      return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account has been disabled' });
    }
    if (!currentUser) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const parsed = updateMeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.issues });
    }

    const { name, userType, schoolName, gradYear, counselorSpecialty, teacherSubject, customNote } = parsed.data;
    const parsedGradYear =
      gradYear === null
        ? null
        : gradYear !== undefined
          ? typeof gradYear === 'number'
            ? gradYear
            : parseInt(gradYear, 10)
          : undefined;

    if (parsedGradYear !== undefined && parsedGradYear !== null && (parsedGradYear < 1990 || parsedGradYear > 2045)) {
      return res.status(400).json({ error: 'gradYear must be between 1990 and 2045.' });
    }

    const user = await prisma.user.update({
      where: { id: currentUser.id },
      data: {
        ...(name !== undefined && { name }),
        ...(userType !== undefined && { userType }),
        ...(schoolName !== undefined && { schoolName: schoolName || null }),
        ...(parsedGradYear !== undefined && { gradYear: parsedGradYear }),
        ...(counselorSpecialty !== undefined && { counselorSpecialty: counselorSpecialty || null }),
        ...(teacherSubject !== undefined && { teacherSubject: teacherSubject || null }),
        ...(customNote !== undefined && { customNote: customNote || null }),
      },
      select: SAFE_USER_SELECT,
    });

    res.json(user);
  } catch (e: unknown) {
    console.error('[BFF] Error updating user profile:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// PATCH /api/users/me/password - change password
app.patch('/api/users/me/password', async (req, res) => {
  try {
    const { user, disabled } = await resolveActiveSessionUser(req);
    if (disabled) {
      return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account has been disabled' });
    }
    if (!user) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'currentPassword and newPassword are required.' });
    }

    if (newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
    }

    const baseUrl = process.env.BETTER_AUTH_URL || 'http://localhost:38090';
    const requestHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (value !== undefined && key !== 'content-length' && key !== 'host') {
        requestHeaders[key] = Array.isArray(value) ? value.join(', ') : String(value);
      }
    }
    if (!requestHeaders['content-type']) requestHeaders['content-type'] = 'application/json';

    const changePwReq = new Request(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: requestHeaders,
      body: JSON.stringify({ currentPassword, newPassword }),
    });

    const changePwRes = await auth.handler(changePwReq);

    if (!changePwRes.ok) {
      const errorText = await changePwRes.text();
      let errorBody: Record<string, unknown> = {};
      try { errorBody = JSON.parse(errorText); } catch { /* ignore */ }
      return res.status(changePwRes.status).json({
        error: (errorBody.message || errorBody.error || 'Failed to change password.') as string,
      });
    }

    res.json({ message: 'Password changed successfully.' });
  } catch (e: unknown) {
    console.error('[BFF] Error changing password:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// DELETE /api/users/me - revoke sessions, delete user by ID under tenant TX, and clear cookies
app.delete('/api/users/me', async (req, res) => {
  try {
    const { user, disabled } = await resolveActiveSessionUser(req);
    if (disabled) {
      return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account has been disabled' });
    }
    if (!user) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    await revokeAllUserSessions(user.id);

    await withTenantTx(user.id, 'ADMIN', async (tx) => {
      await tx.user.delete({ where: { id: user.id } });
    });

    clearBetterAuthSessionCookies(res);
    res.json({ message: 'Account deleted successfully.' });
  } catch (e: unknown) {
    console.error('[BFF] Error deleting account:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/users/me/saved-items - list saved items with joined data
app.get('/api/users/me/saved-items', async (req, res) => {
  try {
    const { user: dbUser, disabled } = await resolveActiveSessionUser(req);
    if (disabled) {
      return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account has been disabled' });
    }
    if (!dbUser) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const tenantPrisma = forTenant(dbUser.id, dbUser.role);
    const savedItems = await tenantPrisma.savedItem.findMany({
      where: { userId: dbUser.id },
      orderBy: { createdAt: 'desc' },
    });

    const enriched = await Promise.all(
      savedItems.map(async (item) => {
        let majorNameEn: string | undefined;
        let majorNameZh: string | undefined;
        let universityNameEn: string | undefined;
        let universityNameZh: string | undefined;

        if (item.itemType === 'MAJOR') {
          const major = await prisma.major.findUnique({
            where: { id: item.itemId },
            select: { nameEn: true, nameZh: true },
          });
          majorNameEn = major?.nameEn;
          majorNameZh = major?.nameZh;
        } else if (item.itemType === 'UNIVERSITY') {
          const uni = await prisma.university.findUnique({
            where: { id: item.itemId },
            select: { nameEn: true, nameZh: true },
          });
          universityNameEn = uni?.nameEn;
          universityNameZh = uni?.nameZh;
        }

        return {
          id: item.id,
          itemType: item.itemType,
          itemId: item.itemId,
          createdAt: item.createdAt.toISOString(),
          majorNameEn,
          majorNameZh,
          universityNameEn,
          universityNameZh,
        };
      }),
    );

    res.json(enriched);
  } catch (e: unknown) {
    console.error('[BFF] Error fetching saved items:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// DELETE /api/users/me/saved-items/:id - delete a saved item
app.delete('/api/users/me/saved-items/:id', async (req, res) => {
  try {
    const { user: dbUser, disabled } = await resolveActiveSessionUser(req);
    if (disabled) {
      return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account has been disabled' });
    }
    if (!dbUser) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({ error: 'INVALID_ID' });
    }

    const tenantPrisma = forTenant(dbUser.id, dbUser.role);
    const savedItem = await tenantPrisma.savedItem.findUnique({ where: { id } });
    if (!savedItem) {
      return res.status(404).json({ error: 'Saved item not found.' });
    }
    if (savedItem.userId !== dbUser.id) {
      return res.status(403).json({ error: 'Not authorized to delete this item.' });
    }

    await tenantPrisma.savedItem.delete({ where: { id } });
    res.json({ message: 'Saved item deleted.' });
  } catch (e: unknown) {
    console.error('[BFF] Error deleting saved item:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// Mount admin-gated API Proxy to FastAPI Python services (strict path normalization + prefix allowlist)
app.use(
  '/api/proxy',
  requireAdmin,
  (req, res, next) => {
    const rawPath = req.path || '/';
    if (rawPath.includes('\0') || rawPath.includes('\\')) {
      return res.status(400).json({ error: 'INVALID_PROXY_PATH' });
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawPath);
    } catch {
      return res.status(400).json({ error: 'INVALID_PROXY_PATH' });
    }
    if (decoded.includes('\0') || decoded.includes('\\')) {
      return res.status(400).json({ error: 'INVALID_PROXY_PATH' });
    }
    const normalized = path.posix.normalize(decoded);
    if (normalized.includes('..') || !normalized.startsWith('/curriculum/')) {
      return res.status(403).json({ error: 'FORBIDDEN_PROXY_PATH' });
    }
    next();
  },
  expressProxyMiddleware,
);

// Mount public US undergraduate explore endpoints (isolated read-only pool when DATABASE_EXPLORE_URL is set)
app.use(
  '/api/explore',
  createExploreRouter(prisma, explorePool ?? pool, {
    writePool: pool,
    isAuthenticated: async (req) => Boolean((await resolveActiveSessionUser(req)).user),
    resolveSessionUser: async (req) => {
      const { user } = await resolveActiveSessionUser(req);
      return user ? { id: user.id, role: user.role } : null;
    },
  }),
);

// ============================================
// IPEDS Public Endpoints (student-facing, no technical provenance)
// ============================================

// GET /api/ipeds/university/:universityId - public metrics and programs for a university
app.get('/api/ipeds/university/:universityId', exploreCatalogRateLimiter, async (req, res) => {
  try {
    const { universityId } = req.params;
    const [university, undergradProfile] = await Promise.all([
      prisma.university.findUnique({
        where: { id: universityId },
        select: { id: true, nameEn: true, nameZh: true, rankingUsNews: true, countryEn: true },
      }),
      prisma.universityUndergradProfile.findUnique({
        where: { universityId },
      }),
    ]);

    const metricWhere = undergradProfile?.unitId
      ? { unitId: undergradProfile.unitId, sourceSystem: 'IPEDS' }
      : { universityId, sourceSystem: 'IPEDS' };
    const programWhere = undergradProfile?.unitId
      ? { unitId: undergradProfile.unitId, degreeLevel: 'BACHELOR', NOT: { cipCode: { startsWith: '99' } } }
      : { universityId, degreeLevel: 'BACHELOR', NOT: { cipCode: { startsWith: '99' } } };

    const [metrics, programFields] = await Promise.all([
      prisma.institutionMetric.findMany({
        where: metricWhere,
        include: { metricDefinition: true },
        orderBy: [{ metricKey: 'asc' }],
      }),
      prisma.institutionProgramField.findMany({
        where: programWhere,
        include: { cip: { select: { code: true, title: true } }, standardMajor: { select: { id: true, nameEn: true, nameZh: true } } },
        orderBy: [{ completionsTotal: 'desc' }, { displayTitle: 'asc' }],
      }),
    ]);

    const publicMetrics = metrics.map(m => ({
      key: m.metricKey,
      label: m.metricDefinition?.labelEn || m.metricKey,
      labelZh: m.metricDefinition?.labelZh,
      value: m.valueNumeric !== null ? m.valueNumeric : m.valueText,
      status: m.valueStatus,
      missingReason: m.missingReason,
      academicYear: m.academicYear,
      displayFormat: m.metricDefinition?.displayFormat,
      unit: m.metricDefinition?.unit,
    }));
    const sixDigitPrograms = programFields.filter(pf => pf.cipCode.length === 7);
    const chosenPrograms = sixDigitPrograms.length > 0 ? sixDigitPrograms : programFields;
    const publicPrograms = chosenPrograms.map(pf => ({
      id: pf.id,
      cipCode: pf.cipCode,
      displayTitle: pf.standardMajor?.nameEn || pf.displayTitle,
      degreeLevel: pf.degreeLevel,
      completionsTotal: pf.completionsTotal,
      standardMajorId: pf.standardMajorId,
      standardMajorName: pf.standardMajor?.nameEn || null,
      standardMajorNameZh: pf.standardMajor?.nameZh || null,
    }));
    res.json({
      universityId,
      nameEn: undergradProfile?.nameEn ?? university?.nameEn ?? null,
      nameZh: undergradProfile?.nameZh ?? university?.nameZh ?? null,
      rankingUsNews: undergradProfile?.rankingUsNews ?? university?.rankingUsNews ?? null,
      countryEn: university?.countryEn ?? (undergradProfile?.countryCode === 'US' ? 'United States' : null),
      profile: undergradProfile,
      metrics: publicMetrics,
      programFields: publicPrograms,
    });
  } catch (e: unknown) {
    console.error('[BFF] Error fetching public IPEDS data:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ============================================
// IPEDS Admin Endpoints (internal audit surface)
// ============================================

app.use('/api/admin/ipeds', requireAdmin);

// GET /api/admin/ipeds/candidates - list institution candidates with optional filter
app.get('/api/admin/ipeds/candidates', async (req, res) => {
  try {
    const recommendation =
      typeof req.query.recommendation === 'string' && req.query.recommendation.trim()
        ? req.query.recommendation.trim()
        : undefined;
    const state =
      typeof req.query.state === 'string' && req.query.state.trim()
        ? req.query.state.trim()
        : undefined;
    const rawLimit = Number(req.query.limit);
    const limitNum = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 500) : 100;

    const where: Prisma.InstitutionCandidateWhereInput = {};
    if (recommendation) where.recommendation = recommendation;
    if (state) where.state = state;

    const candidates = await prisma.institutionCandidate.findMany({
      where,
      orderBy: [{ eligibilityScore: 'desc' }],
      take: limitNum,
      select: {
        id: true,
        unitId: true,
        universityId: true,
        nameEn: true,
        state: true,
        control: true,
        sector: true,
        level: true,
        eligibilityScore: true,
        recommendation: true,
        reasons: true,
        warnings: true,
        blockingReasons: true,
        policyVersion: true,
        releaseKey: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    res.json({ total: candidates.length, candidates });
  } catch (e: unknown) {
    console.error('[BFF Admin] Error fetching candidates:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/admin/ipeds/institution/:unitId - full audit view for one institution
app.get('/api/admin/ipeds/institution/:unitId', async (req, res) => {
  try {
    const { unitId } = req.params;
    // Candidate info
    const candidate = await prisma.institutionCandidate.findUnique({ where: { unitId } });
    if (!candidate) {
      return res.status(404).json({ error: `No candidate found for UNITID ${unitId}` });
    }
    // Metrics
    const metrics = await prisma.institutionMetric.findMany({
      where: { unitId },
      include: { metricDefinition: true },
      orderBy: [{ metricKey: 'asc' }],
    });
    // Program fields
    const programFields = await prisma.institutionProgramField.findMany({
      where: { unitId },
      include: { cip: true, standardMajor: true },
      orderBy: [{ cipCode: 'asc' }],
    });
    // Publish decisions
    const decisions = await prisma.institutionPublishDecision.findMany({
      where: { candidateId: candidate.id },
      include: { university: { select: { id: true, nameEn: true } } },
    });
    // Linked university
    const university = candidate.universityId
      ? await prisma.university.findUnique({ where: { id: candidate.universityId } })
      : null;
    res.json({ candidate, university, metrics, programFields, decisions });
  } catch (e: unknown) {
    console.error('[BFF Admin] Error fetching institution:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/admin/ipeds/metrics/:unitId - metrics for a unit
app.get('/api/admin/ipeds/metrics/:unitId', async (req, res) => {
  try {
    const { unitId } = req.params;
    const metrics = await prisma.institutionMetric.findMany({
      where: { unitId },
      include: { metricDefinition: true },
      orderBy: [{ metricKey: 'asc' }],
    });
    res.json({ unitId, metrics });
  } catch (e: unknown) {
    console.error('[BFF Admin] Error fetching metrics:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/admin/ipeds/program-fields/:unitId - program fields for a unit
app.get('/api/admin/ipeds/program-fields/:unitId', async (req, res) => {
  try {
    const { unitId } = req.params;
    const programFields = await prisma.institutionProgramField.findMany({
      where: { unitId },
      include: { cip: true, standardMajor: true },
      orderBy: [{ cipCode: 'asc' }],
    });
    res.json({ unitId, programFields });
  } catch (e: unknown) {
    console.error('[BFF Admin] Error fetching program fields:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/admin/ipeds/dictionary - IPEDS metadata dictionary
app.get('/api/admin/ipeds/dictionary', async (req, res) => {
  try {
    const { table, variable } = req.query;
    const whereConditions = ['1=1'];
    const params: string[] = [];
    if (table) {
      whereConditions.push(`table_name = $${params.length + 1}`);
      params.push(table as string);
    }
    if (variable) {
      whereConditions.push(`var_name = $${params.length + 1}`);
      params.push(variable as string);
    }
    const query = `
      SELECT table_name, var_name, code_value, value_label, release_key
      FROM ipeds_meta.value_sets24
      WHERE ${whereConditions.join(' AND ')}
      LIMIT 1000
    `;
    const result = await prisma.$queryRawUnsafe(query, ...params);
    res.json({ dictionary: result });
  } catch (e: unknown) {
    console.error('[BFF Admin] Error fetching dictionary:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/admin/ipeds/release-status - release and import status summary
app.get('/api/admin/ipeds/release-status', async (req, res) => {
  try {
    const rawTableCount = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::integer FROM information_schema.tables WHERE table_schema = 'ipeds_raw'`
    );
    const metricDefCount = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::integer FROM "MetricDefinition" WHERE "sourceSystem" = 'IPEDS'`
    );
    const candidateCount = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::integer FROM "InstitutionCandidate"`
    );
    const metricCount = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::integer FROM "InstitutionMetric" WHERE "sourceSystem" = 'IPEDS'`
    );
    const programFieldCount = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::integer FROM "InstitutionProgramField" WHERE "sourceSystem" = 'IPEDS'`
    );
    const cipCount = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::integer FROM "CipCode"`
    );
    res.json({
      rawTables: rawTableCount,
      metricDefinitions: metricDefCount,
      institutionCandidates: candidateCount,
      institutionMetrics: metricCount,
      programFields: programFieldCount,
      cipCodes: cipCount,
    });
  } catch (e: unknown) {
    console.error('[BFF Admin] Error fetching release status:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ============================================
// Admin User Management Endpoints
// ============================================

// GET /api/admin/users - paginated list with search/filter
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
    const pageSize = Math.min(Math.max(1, parseInt(req.query.pageSize as string, 10) || 20), 100);
    const search = (req.query.search as string)?.trim();
    const role = req.query.role as string | undefined;
    const userType = req.query.userType as string | undefined;
    const emailVerifiedStr = req.query.emailVerified as string | undefined;
    const emailVerified = emailVerifiedStr !== undefined ? emailVerifiedStr === 'true' : undefined;

    const where: Record<string, unknown> = {};
    if (search) {
      where.OR = [
        { email: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
      ];
    }
    if (role) where.role = role;
    if (userType) where.userType = userType;
    if (emailVerified !== undefined) where.emailVerified = emailVerified;

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          userType: true,
          emailVerified: true,
          emailVerifiedAt: true,
          disabled: true,
          lastLoginAt: true,
          createdAt: true,
          subscriptionStatus: true,
          subscriptionEndsAt: true,
          schoolName: true,
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.user.count({ where }),
    ]);

    res.json({ users, total, page, pageSize });
  } catch (e: unknown) {
    console.error('[BFF Admin] Error fetching users:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/admin/users/:id - single user details
app.get('/api/admin/users/:id', requireAdmin, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: SAFE_USER_SELECT,
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(user);
  } catch (e: unknown) {
    console.error('[BFF Admin] Error fetching user:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// PATCH /api/admin/users/:id/role - change role
app.patch('/api/admin/users/:id/role', requireAdmin, async (req, res) => {
  try {
    const validRoles = ['GUEST', 'FREE', 'PRO', 'COUNSELOR', 'ADMIN'];
    const { role } = req.body as { role?: string };
    if (!role || !validRoles.includes(role)) {
      return res.status(400).json({ error: `Invalid role. Must be one of: ${validRoles.join(', ')}` });
    }
    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { role },
      select: SAFE_USER_SELECT,
    });
    res.json(user);
  } catch (e: unknown) {
    console.error('[BFF Admin] Error updating role:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// PATCH /api/admin/users/:id/disable - toggle disabled
app.patch('/api/admin/users/:id/disable', requireAdmin, async (req, res) => {
  try {
    const { disabled } = req.body as { disabled?: boolean };
    if (typeof disabled !== 'boolean') {
      return res.status(400).json({ error: 'disabled must be a boolean' });
    }
    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { disabled },
      select: SAFE_USER_SELECT,
    });

    if (disabled) {
      await revokeAllUserSessions(user.id);
    }

    res.json(user);
  } catch (e: unknown) {
    console.error('[BFF Admin] Error toggling disabled:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// POST /api/admin/users/:id/reset-password - admin password reset using Better Auth scrypt hash
app.post('/api/admin/users/:id/reset-password', requireAdmin, async (req, res) => {
  try {
    const { newPassword } = req.body as { newPassword?: string };
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({ error: 'New password must be between 8 and 128 characters' });
    }

    const prismaUser = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: { id: true, email: true },
    });
    if (!prismaUser) return res.status(404).json({ error: 'User not found' });

    const passwordHash = await hashPassword(newPassword);

    await pool.query(
      `UPDATE "account"
       SET "password" = $1, "updatedAt" = NOW()
       WHERE "providerId" = 'credential'
         AND "userId" = $2`,
      [passwordHash, prismaUser.id],
    );

    await revokeAllUserSessions(prismaUser.id);

    res.json({ message: 'Password reset successfully', email: prismaUser.email });
  } catch (e: unknown) {
    console.error('[BFF Admin] Error resetting password:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ============================================
// Admin Subscription Management Endpoints
// ============================================

// PATCH /api/admin/users/:id/subscription - update subscription status and/or endsAt
app.patch('/api/admin/users/:id/subscription', requireAdmin, async (req, res) => {
  try {
    const adminUser = (req as express.Request & { user: SafeUser }).user;
    const adminEmail = adminUser?.email || adminUser?.id || 'admin';

    const { subscriptionStatus, subscriptionEndsAt, reason } = req.body as {
      subscriptionStatus?: string;
      subscriptionEndsAt?: string;
      reason?: string;
    };

    const validStatuses = ['active', 'trialing', 'canceled', 'none'];
    if (subscriptionStatus !== undefined && !validStatuses.includes(subscriptionStatus)) {
      return res.status(400).json({ error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
    }
    if (subscriptionEndsAt !== undefined) {
      const date = new Date(subscriptionEndsAt);
      if (isNaN(date.getTime())) {
        return res.status(400).json({ error: 'Invalid subscriptionEndsAt date' });
      }
    }

    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: { id: true, subscriptionStatus: true, subscriptionEndsAt: true, email: true },
    });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const updateData: Record<string, unknown> = {};
    const historyEntries: { field: string; oldValue: string | null; newValue: string | null }[] = [];

    if (subscriptionStatus !== undefined && subscriptionStatus !== user.subscriptionStatus) {
      updateData.subscriptionStatus = subscriptionStatus;
      historyEntries.push({
        field: 'subscriptionStatus',
        oldValue: user.subscriptionStatus,
        newValue: subscriptionStatus,
      });
    }

    if (subscriptionEndsAt !== undefined) {
      const newEndsAt = subscriptionEndsAt ? new Date(subscriptionEndsAt) : null;
      const oldEndsAt = user.subscriptionEndsAt ? user.subscriptionEndsAt.toISOString() : null;
      const newEndsAtStr = newEndsAt ? newEndsAt.toISOString() : null;
      if (oldEndsAt !== newEndsAtStr) {
        updateData.subscriptionEndsAt = newEndsAt;
        historyEntries.push({
          field: 'subscriptionEndsAt',
          oldValue: oldEndsAt,
          newValue: newEndsAtStr,
        });
      }
    }

    if (Object.keys(updateData).length === 0) {
      return res.json({ user, message: 'No changes detected' });
    }

    const updatedUser = await withTenantTx(adminUser.id, 'ADMIN', async (tx) => {
      const updated = await tx.user.update({
        where: { id: req.params.id },
        data: updateData,
        select: SAFE_USER_SELECT,
      });
      await tx.subscriptionHistory.createMany({
        data: historyEntries.map((h) => ({
          userId: req.params.id,
          changedBy: adminEmail,
          field: h.field,
          oldValue: h.oldValue,
          newValue: h.newValue,
          reason: typeof reason === 'string' ? reason.slice(0, 500) : null,
        })),
      });
      return updated;
    });

    res.json({ user: updatedUser });
  } catch (e: unknown) {
    console.error('[BFF Admin] Error updating subscription:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// POST /api/admin/users/:id/trial - grant 14-day trial
app.post('/api/admin/users/:id/trial', requireAdmin, async (req, res) => {
  try {
    const adminUser = (req as express.Request & { user: SafeUser }).user;
    const adminEmail = adminUser?.email || adminUser?.id || 'admin';
    const { reason } = req.body as { reason?: string };

    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: { id: true, subscriptionStatus: true, subscriptionEndsAt: true },
    });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

    const historyEntries: { field: string; oldValue: string | null; newValue: string | null }[] = [];

    if (user.subscriptionStatus !== 'trialing') {
      historyEntries.push({
        field: 'subscriptionStatus',
        oldValue: user.subscriptionStatus,
        newValue: 'trialing',
      });
    }

    const oldEndsAt = user.subscriptionEndsAt ? user.subscriptionEndsAt.toISOString() : null;
    const newEndsAtStr = trialEndsAt.toISOString();
    if (oldEndsAt !== newEndsAtStr) {
      historyEntries.push({
        field: 'subscriptionEndsAt',
        oldValue: oldEndsAt,
        newValue: newEndsAtStr,
      });
    }

    const updatedUser = await withTenantTx(adminUser.id, 'ADMIN', async (tx) => {
      const updated = await tx.user.update({
        where: { id: req.params.id },
        data: {
          subscriptionStatus: 'trialing',
          subscriptionEndsAt: trialEndsAt,
        },
        select: SAFE_USER_SELECT,
      });
      if (historyEntries.length > 0) {
        await tx.subscriptionHistory.createMany({
          data: historyEntries.map((h) => ({
            userId: req.params.id,
            changedBy: adminEmail,
            field: h.field,
            oldValue: h.oldValue,
            newValue: h.newValue,
            reason: typeof reason === 'string' && reason.trim()
              ? reason.trim().slice(0, 500)
              : 'Admin granted 14-day trial',
          })),
        });
      }
      return updated;
    });

    res.json({ user: updatedUser, message: '14-day trial granted' });
  } catch (e: unknown) {
    console.error('[BFF Admin] Error granting trial:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// GET /api/admin/users/:id/subscription-history - list subscription changes
app.get('/api/admin/users/:id/subscription-history', requireAdmin, async (req, res) => {
  try {
    const adminUser = (req as express.Request & { user: SafeUser }).user;
    const tenantPrisma = forTenant(adminUser.id, 'ADMIN');
    const history = await tenantPrisma.subscriptionHistory.findMany({
      where: { userId: req.params.id },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ history });
  } catch (e: unknown) {
    console.error('[BFF Admin] Error fetching subscription history:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ============================================
// MVP: Counselor Workspace Routes
// ============================================

/** Middleware: require authenticated active session */
async function requireSession(req: express.Request, res: express.Response, next: express.NextFunction) {
  const { user, disabled } = await resolveActiveSessionUser(req);
  if (disabled) {
    return res.status(403).json({ error: 'ACCOUNT_DISABLED', message: 'Account has been disabled' });
  }
  if (!user) {
    return res.status(401).json({ error: 'UNAUTHORIZED' });
  }
  (req as express.Request & { user: SafeUser }).user = user;
  next();
}

/** Middleware: require student persona */
function requireStudent(req: express.Request, res: express.Response, next: express.NextFunction) {
  const r = req as express.Request & { user?: { userType: string } };
  if (r.user?.userType !== 'STUDENT') {
    return res.status(403).json({ error: 'STUDENT_ACCESS_REQUIRED' });
  }
  next();
}

// ─── Counselor: Invite Student ───

const inviteStudentSchema = z.object({
  email: z.string().trim().email().max(254),
});

app.post('/api/counselor/invite', requireSession, requireEntitlement('COUNSELOR'), async (req, res) => {
  try {
    const parse = inviteStudentSchema.safeParse(req.body);
    if (!parse.success) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', details: parse.error.issues });
    }

    const { user } = req as express.Request & { user: SafeUser };
    const { email } = parse.data;
    const normalizedEmail = email.toLowerCase();
    const tenantPrisma = forTenant(user.id, user.role);

    const currentStudentCount = await tenantPrisma.studentWorkspace.count({
      where: { counselorId: user.id },
    });
    const maxStudents = getMaxStudentsForRole(user.role);
    if (currentStudentCount >= maxStudents) {
      return res.status(403).json({
        error: 'STUDENT_LIMIT_EXCEEDED',
        current: currentStudentCount,
        limit: maxStudents,
        upgradeTo: user.role === 'COUNSELOR' ? 'ADMIN' : 'COUNSELOR',
      });
    }

    // Ensure counselor has an invite code
    let counselor = await prisma.user.findUnique({ where: { id: user.id }, select: { counselorInviteCode: true } });
    if (!counselor?.counselorInviteCode) {
      const code = crypto.randomBytes(6).toString('hex');
      await prisma.user.update({ where: { id: user.id }, data: { counselorInviteCode: code } });
      counselor = { counselorInviteCode: code };
    }

    // Create StudentWorkspace + 128-bit URL-safe invite token expiring in 7 days
    const inviteToken = crypto.randomBytes(16).toString('base64url');
    const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const workspace = await tenantPrisma.studentWorkspace.create({
      data: {
        counselorId: user.id,
        inviteEmail: normalizedEmail,
        inviteToken,
        inviteExpiresAt,
      },
    });

    const frontendUrl = process.env.FRONTEND_URL || process.env.BETTER_AUTH_URL || 'http://localhost:38030';
    const inviteLink = `${frontendUrl}/join?token=${encodeURIComponent(inviteToken)}`;
    const safeCounselorName = user.name ? escapeHtml(user.name) : '';
    const safeInviteLinkHtml = escapeHtml(inviteLink);

    const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f8fafc;padding:40px 0;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background-color:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 6px rgba(0,0,0,0.05);">
<tr><td style="background:linear-gradient(135deg,#1e40af,#3b82f6);padding:32px 24px;text-align:center;">
<h1 style="margin:0;color:#ffffff;font-size:24px;font-weight:800;">CollegeFlow</h1>
<p style="margin:4px 0 0;color:rgba(255,255,255,0.85);font-size:14px;">Counselor-Invited Student Workspace</p>
</td></tr>
<tr><td style="padding:40px 32px;">
<h2 style="margin:0 0 16px;color:#0f172a;font-size:20px;font-weight:700;">You've been invited!</h2>
<p style="margin:0 0 24px;color:#475569;font-size:16px;line-height:1.6;">
Your counselor${safeCounselorName ? ` (${safeCounselorName})` : ''} has invited you to CollegeFlow. Click below to accept the invite and set up your student workspace. This invite expires in 7 days.
</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:32px 0;">
<tr><td style="border-radius:12px;background:linear-gradient(135deg,#2563eb,#1d4ed8);">
<a href="${safeInviteLinkHtml}" style="display:inline-block;padding:14px 32px;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;border-radius:12px;">Accept Invite</a>
</td></tr></table>
<p style="margin:0 0 8px;color:#94a3b8;font-size:13px;">Or copy this link: ${safeInviteLinkHtml}</p>
</td></tr>
<tr><td style="padding:24px 32px;background-color:#f1f5f9;text-align:center;border-top:1px solid #e2e8f0;">
<p style="margin:0;color:#94a3b8;font-size:11px;">CollegeFlow &copy; 2026. All rights reserved.</p>
</td></tr>
</table></td></tr></table></body></html>`.trim();

    if (!emailIsDevMode) {
      await emailTransporter.sendMail({
        from: process.env.EMAIL_FROM || 'noreply@collegeflow.edu',
        to: normalizedEmail,
        subject: 'You have been invited to CollegeFlow',
        html,
        text: `Your counselor has invited you to CollegeFlow. Accept here (expires in 7 days): ${inviteLink}`,
      });
    } else {
      console.log(`[Email] ===== DEV MODE: Counselor invite email for ${normalizedEmail} =====`);
      console.log(`[Email] Invite link: ${inviteLink}`);
      console.log(`[Email] =====================================================`);
    }

    res.json({
      workspaceId: workspace.id,
      inviteToken,
      inviteLink,
      inviteExpiresAt,
    });
  } catch (e: unknown) {
    console.error('[BFF] Error inviting student:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Counselor: Revoke Pending Invite ───

app.delete('/api/counselor/invite/:workspaceId', requireSession, requireEntitlement('COUNSELOR'), async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const { workspaceId } = req.params;
    if (!isValidUuid(workspaceId)) {
      return res.status(400).json({ error: 'INVALID_WORKSPACE_ID' });
    }

    const tenantPrisma = forTenant(user.id, user.role);
    const workspace = await tenantPrisma.studentWorkspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, counselorId: true, inviteAccepted: true, inviteRevokedAt: true },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'NOT_FOUND' });
    }
    if (workspace.counselorId !== user.id && user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }
    if (workspace.inviteAccepted) {
      return res.status(400).json({ error: 'INVITE_ALREADY_ACCEPTED' });
    }

    if (!workspace.inviteRevokedAt) {
      await tenantPrisma.studentWorkspace.update({
        where: { id: workspaceId },
        data: { inviteRevokedAt: new Date() },
      });
    }

    res.json({ revoked: true, workspaceId });
  } catch (e: unknown) {
    console.error('[BFF] Error revoking invite:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Counselor: List Students ───

app.get('/api/counselor/students', requireSession, requireEntitlement('COUNSELOR'), async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const tenantPrisma = forTenant(user.id, user.role);

    const workspaces = await tenantPrisma.studentWorkspace.findMany({
      where: { counselorId: user.id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        inviteEmail: true,
        inviteAccepted: true,
        inviteExpiresAt: true,
        inviteRevokedAt: true,
        createdAt: true,
        student: { select: { name: true, email: true } },
        decisionProfile: { select: { updatedAt: true, gpa: true, satScore: true, actScore: true } },
        comparisonSessions: { select: { id: true, name: true, createdAt: true } },
      },
    });

    const students = workspaces.map((w) => ({
      workspaceId: w.id,
      email: w.inviteEmail,
      name: w.student?.name || null,
      inviteAccepted: w.inviteAccepted,
      inviteExpiresAt: w.inviteExpiresAt,
      inviteRevokedAt: w.inviteRevokedAt,
      profileComplete: w.decisionProfile !== null && w.decisionProfile.gpa !== null,
      gpa: w.decisionProfile?.gpa || null,
      satScore: w.decisionProfile?.satScore || null,
      lastComparisonAt: w.comparisonSessions.length > 0
        ? w.comparisonSessions[w.comparisonSessions.length - 1].createdAt
        : null,
    }));

    res.json({ students });
  } catch (e: unknown) {
    console.error('[BFF] Error listing students:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Counselor: Get Student Workspace Details ───

app.get('/api/counselor/student/:workspaceId', requireSession, requireEntitlement('COUNSELOR'), async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const { workspaceId } = req.params;
    if (!isValidUuid(workspaceId)) {
      return res.status(400).json({ error: 'INVALID_WORKSPACE_ID' });
    }

    const tenantPrisma = forTenant(user.id, user.role);
    const workspace = await tenantPrisma.studentWorkspace.findUnique({
      where: { id: workspaceId },
      include: {
        student: { select: { id: true, name: true, email: true } },
        decisionProfile: { include: { weights: true } },
        comparisonSessions: {
          select: { id: true, name: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!workspace || (workspace.counselorId !== user.id && user.role !== 'ADMIN')) {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }

    let savedItems: unknown[] = [];
    if (workspace.studentId) {
      savedItems = await tenantPrisma.savedItem.findMany({
        where: { userId: workspace.studentId },
        orderBy: { createdAt: 'desc' },
      });
    }

    res.json({
      workspace: {
        id: workspace.id,
        inviteEmail: workspace.inviteEmail,
        inviteAccepted: workspace.inviteAccepted,
        inviteExpiresAt: workspace.inviteExpiresAt,
        inviteRevokedAt: workspace.inviteRevokedAt,
        createdAt: workspace.createdAt,
        student: workspace.student,
        decisionProfile: workspace.decisionProfile,
        comparisonSessions: workspace.comparisonSessions,
        savedItems,
      },
    });
  } catch (e: unknown) {
    console.error('[BFF] Error getting student workspace details:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Student: Accept Invite ───

const INVITE_TOKEN_REGEX = /^[A-Za-z0-9_-]{8,128}$/;

app.get('/api/student/invite/:token', async (req, res) => {
  try {
    const token = typeof req.params.token === 'string' ? req.params.token.trim() : '';
    if (!INVITE_TOKEN_REGEX.test(token)) {
      return res.status(400).json({ error: 'INVALID_TOKEN' });
    }

    const workspace = await withInviteTokenTx(token, async (tx) =>
      tx.studentWorkspace.findUnique({
        where: { inviteToken: token },
        include: { counselor: { select: { name: true, counselorSpecialty: true } } },
      }),
    );

    if (!workspace) {
      return res.status(404).json({ error: 'NOT_FOUND' });
    }

    res.json({
      workspaceId: workspace.id,
      inviteAccepted: workspace.inviteAccepted,
      counselorName: workspace.counselor.name,
      counselorSpecialty: workspace.counselor.counselorSpecialty,
      inviteExpiresAt: workspace.inviteExpiresAt,
    });
  } catch (e: unknown) {
    console.error('[BFF] Error checking invite:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/student/invite/:token/accept', requireSession, async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const token = typeof req.params.token === 'string' ? req.params.token.trim() : '';
    if (!INVITE_TOKEN_REGEX.test(token)) {
      return res.status(400).json({ error: 'INVALID_TOKEN' });
    }
    if (!user.email || isPlaceholderEmail(user.email)) {
      return res.status(400).json({ error: 'EMAIL_REQUIRED_FOR_INVITE' });
    }

    const userEmail = user.email.toLowerCase();
    const outcome = await withInviteAcceptTx(user.id, user.role, userEmail, token, async (tx) => {
      const workspace = await tx.studentWorkspace.findUnique({
        where: { inviteToken: token },
      });
      if (!workspace) {
        return { status: 404 as const, body: { error: 'NOT_FOUND' } };
      }
      if (workspace.counselorId === user.id) {
        return { status: 400 as const, body: { error: 'CANNOT_ACCEPT_OWN_INVITE' } };
      }
      if (workspace.inviteEmail.toLowerCase() !== userEmail) {
        return { status: 403 as const, body: { error: 'INVITE_EMAIL_MISMATCH' } };
      }
      if (workspace.inviteAccepted) {
        return { status: 400 as const, body: { error: 'INVITE_ALREADY_ACCEPTED' } };
      }
      if (workspace.inviteRevokedAt) {
        return { status: 410 as const, body: { error: 'INVITE_REVOKED' } };
      }
      if (workspace.inviteExpiresAt && workspace.inviteExpiresAt.getTime() <= Date.now()) {
        return { status: 410 as const, body: { error: 'INVITE_EXPIRED' } };
      }

      const updated = await tx.studentWorkspace.updateMany({
        where: {
          id: workspace.id,
          inviteToken: token,
          inviteAccepted: false,
          inviteRevokedAt: null,
          OR: [{ inviteExpiresAt: null }, { inviteExpiresAt: { gt: new Date() } }],
          counselorId: { not: user.id },
        },
        data: {
          studentId: user.id,
          inviteAccepted: true,
        },
      });

      if (updated.count === 0) {
        return { status: 409 as const, body: { error: 'INVITE_ALREADY_ACCEPTED_OR_EXPIRED' } };
      }
      return { status: 200 as const, body: { workspaceId: workspace.id, accepted: true } };
    });

    if (outcome.status !== 200) {
      return res.status(outcome.status).json(outcome.body);
    }

    // Update persona userType only (never mutate role)
    if (user.userType !== 'STUDENT') {
      await prisma.user.update({ where: { id: user.id }, data: { userType: 'STUDENT' } });
    }

    res.json(outcome.body);
  } catch (e: unknown) {
    console.error('[BFF] Error accepting invite:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Student: Decision Profile ───

const profileWeightSchema = z.object({
  salary: z.number().min(0).max(1).optional(),
  prestige: z.number().min(0).max(1).optional(),
  cost: z.number().min(0).max(1).optional(),
  fit: z.number().min(0).max(1).optional(),
});

const updateProfileSchema = z.object({
  gpa: z.number().min(0).max(4.0).optional(),
  satScore: z.number().min(400).max(1600).optional(),
  actScore: z.number().min(1).max(36).optional(),
  annualBudgetMin: z.number().int().positive().max(500000).optional(),
  annualBudgetMax: z.number().int().positive().max(500000).optional(),
  interestAreas: z.array(z.string().max(120)).max(25).optional(),
  weights: profileWeightSchema.optional(),
});

app.get('/api/student/profile', requireSession, requireStudent, async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const tenantPrisma = forTenant(user.id, user.role);

    const workspace = await tenantPrisma.studentWorkspace.findFirst({
      where: { studentId: user.id },
      select: { id: true },
    });

    if (!workspace) {
      return res.json({ profile: null, completeness: 0 });
    }

    const profile = await tenantPrisma.decisionProfile.findUnique({
      where: { workspaceId: workspace.id },
      include: { weights: true },
    });

    if (!profile) {
      return res.json({ profile: null, completeness: 0 });
    }

    let completeness = 0;
    if (profile.gpa) completeness += 25;
    if (profile.annualBudgetMin != null) completeness += 25;
    if (profile.interestAreas) completeness += 25;
    if (profile.weights) completeness += 25;

    const weights = profile.weights
      ? {
          salary: profile.weights.salaryWeight,
          prestige: profile.weights.prestigeWeight,
          cost: profile.weights.costWeight,
          fit: profile.weights.fitWeight,
        }
      : undefined;

    res.json({
      profile: {
        gpa: profile.gpa,
        satScore: profile.satScore,
        actScore: profile.actScore,
        annualBudgetMin: profile.annualBudgetMin,
        annualBudgetMax: profile.annualBudgetMax,
        interestAreas: profile.interestAreas,
        weights,
      },
      completeness,
    });
  } catch (e: unknown) {
    console.error('[BFF] Error fetching profile:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/student/profile', requireSession, requireStudent, async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const parse = updateProfileSchema.safeParse(req.body);
    if (!parse.success) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', details: parse.error.issues });
    }

    const data = parse.data;
    const tenantPrisma = forTenant(user.id, user.role);

    if (data.weights) {
      const sum = (data.weights.salary ?? 0) + (data.weights.prestige ?? 0) + (data.weights.cost ?? 0) + (data.weights.fit ?? 0);
      if (Math.abs(sum - 1.0) > 0.01 && sum > 0) {
        data.weights.salary = (data.weights.salary ?? 0) / sum;
        data.weights.prestige = (data.weights.prestige ?? 0) / sum;
        data.weights.cost = (data.weights.cost ?? 0) / sum;
        data.weights.fit = (data.weights.fit ?? 0) / sum;
      }
    }

    const workspace = await tenantPrisma.studentWorkspace.findFirst({
      where: { studentId: user.id },
      select: { id: true },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'NO_WORKSPACE' });
    }

    const result = await withTenantTx(user.id, user.role, async (tx) => {
      const profile = await tx.decisionProfile.upsert({
        where: { workspaceId: workspace.id },
        create: {
          workspaceId: workspace.id,
          gpa: data.gpa,
          satScore: data.satScore,
          actScore: data.actScore,
          annualBudgetMin: data.annualBudgetMin,
          annualBudgetMax: data.annualBudgetMax,
          interestAreas: data.interestAreas ? JSON.parse(JSON.stringify(data.interestAreas)) : undefined,
        },
        update: {
          ...(data.gpa !== undefined && { gpa: data.gpa }),
          ...(data.satScore !== undefined && { satScore: data.satScore }),
          ...(data.actScore !== undefined && { actScore: data.actScore }),
          ...(data.annualBudgetMin !== undefined && { annualBudgetMin: data.annualBudgetMin }),
          ...(data.annualBudgetMax !== undefined && { annualBudgetMax: data.annualBudgetMax }),
          ...(data.interestAreas !== undefined && { interestAreas: JSON.parse(JSON.stringify(data.interestAreas)) }),
        },
      });

      if (data.weights) {
        await tx.profileWeight.upsert({
          where: { profileId: profile.id },
          create: {
            profileId: profile.id,
            salaryWeight: data.weights.salary ?? 0.25,
            prestigeWeight: data.weights.prestige ?? 0.25,
            costWeight: data.weights.cost ?? 0.25,
            fitWeight: data.weights.fit ?? 0.25,
          },
          update: {
            ...(data.weights.salary !== undefined && { salaryWeight: data.weights.salary }),
            ...(data.weights.prestige !== undefined && { prestigeWeight: data.weights.prestige }),
            ...(data.weights.cost !== undefined && { costWeight: data.weights.cost }),
            ...(data.weights.fit !== undefined && { fitWeight: data.weights.fit }),
          },
        });
      }

      return profile;
    });

    res.json({ profile: result, updated: true });
  } catch (e: unknown) {
    console.error('[BFF] Error updating profile:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Comparison Engine ───

const createComparisonSchema = z.object({
  name: z.string().trim().min(1).max(100),
  options: z.array(z.object({
    universityId: z.string().trim().min(1).max(80),
    majorId: z.string().trim().max(80).optional(),
  })).min(2).max(6),
});

function getTierLimits(role: string) {
  const limits: Record<string, { maxComparisonOptions: number; maxSchoolsPerComparison: number }> = {
    GUEST: { maxComparisonOptions: 1, maxSchoolsPerComparison: 6 },
    FREE: { maxComparisonOptions: 1, maxSchoolsPerComparison: 6 },
    PRO: { maxComparisonOptions: 4, maxSchoolsPerComparison: 6 },
    COUNSELOR: { maxComparisonOptions: 4, maxSchoolsPerComparison: 6 },
    ADMIN: { maxComparisonOptions: Infinity, maxSchoolsPerComparison: 6 },
  };
  return Object.hasOwn(limits, role) ? limits[role] : limits.FREE;
}

function getMaxStudentsForRole(role: string): number {
  const maxStudents: Record<string, number> = {
    GUEST: 0,
    FREE: 0,
    PRO: 3,
    COUNSELOR: 50,
    ADMIN: Infinity,
  };
  return Object.hasOwn(maxStudents, role) ? maxStudents[role] : 0;
}

app.get('/api/counselor/workspace/limits', requireSession, requireEntitlement('COUNSELOR'), async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const tenantPrisma = forTenant(user.id, user.role);
    const currentStudents = await tenantPrisma.studentWorkspace.count({
      where: { counselorId: user.id },
    });
    const maxStudents = getMaxStudentsForRole(user.role);
    res.json({
      currentStudents,
      maxStudents: maxStudents === Infinity ? -1 : maxStudents,
      tier: user.role,
      canInviteMore: currentStudents < maxStudents,
    });
  } catch (e: unknown) {
    console.error('[BFF] Error fetching workspace limits:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/comparison', requireSession, async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const parse = createComparisonSchema.safeParse(req.body);
    if (!parse.success) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', details: parse.error.issues });
    }

    const { name, options } = parse.data;
    const limits = getTierLimits(user.role);

    if (user.userType === 'COUNSELOR') {
      return res.status(400).json({ error: 'COMPARISON_NOT_FOR_COUNSELOR' });
    }

    const tenantPrisma = forTenant(user.id, user.role);
    const workspace = await tenantPrisma.studentWorkspace.findFirst({
      where: { studentId: user.id },
      select: { id: true },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'NO_WORKSPACE' });
    }
    const workspaceId = workspace.id;

    // Enforce comparison cap for both GUEST and FREE roles
    if (user.role === 'FREE' || user.role === 'GUEST') {
      const existingCount = await tenantPrisma.comparisonSession.count({
        where: { workspaceId },
      });
      if (existingCount >= limits.maxComparisonOptions) {
        return res.status(422).json({
          error: 'COMPARISON_LIMIT',
          max: limits.maxComparisonOptions,
          current: existingCount,
        });
      }
    }

    const uniqueUniIds = Array.from(new Set(options.map((o) => o.universityId)));
    const unis = await prisma.university.findMany({
      where: { id: { in: uniqueUniIds } },
      select: { id: true },
    });
    if (unis.length !== uniqueUniIds.length) {
      return res.status(400).json({ error: 'INVALID_UNIVERSITY_ID' });
    }

    const session = await tenantPrisma.comparisonSession.create({
      data: {
        workspaceId,
        name,
        options: {
          create: options.map((o, i) => ({
            universityId: o.universityId,
            majorId: o.majorId || null,
            sortOrder: i,
          })),
        },
      },
      include: { options: true },
    });

    res.json({ sessionId: session.id, created: true });
  } catch (e: unknown) {
    console.error('[BFF] Error creating comparison:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// Registered BEFORE /api/comparison/:sessionId so static '/list' is not shadowed
app.get('/api/comparison/list', requireSession, async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const tenantPrisma = forTenant(user.id, user.role);

    const workspace = await tenantPrisma.studentWorkspace.findFirst({
      where: { studentId: user.id },
      select: { id: true },
    });

    if (!workspace) {
      return res.json({ sessions: [] });
    }

    const sessions = await tenantPrisma.comparisonSession.findMany({
      where: { workspaceId: workspace.id },
      select: { id: true, name: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ sessions });
  } catch (e: unknown) {
    console.error('[BFF] Error listing comparisons:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/comparison/:sessionId', requireSession, async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    if (!isValidUuid(req.params.sessionId)) {
      return res.status(400).json({ error: 'INVALID_SESSION_ID' });
    }

    const tenantPrisma = forTenant(user.id, user.role);
    const session = await tenantPrisma.comparisonSession.findUnique({
      where: { id: req.params.sessionId },
      include: {
        options: {
          include: {
            university: { select: { id: true, nameEn: true, nameZh: true } },
          },
        },
        workspace: { select: { studentId: true, counselorId: true } },
      },
    });

    if (!session) {
      return res.status(404).json({ error: 'NOT_FOUND' });
    }

    if (
      session.workspace.studentId !== user.id &&
      session.workspace.counselorId !== user.id &&
      user.role !== 'ADMIN'
    ) {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }

    const profile = await tenantPrisma.decisionProfile.findUnique({
      where: { workspaceId: session.workspaceId },
      include: { weights: true },
    });

    const optionResults = await Promise.all(
      session.options.map(async (opt) => {
        const [metrics, undergradProfile] = await Promise.all([
          prisma.institutionMetric.findMany({
            where: { universityId: opt.universityId },
            include: { metricDefinition: true },
          }),
          prisma.universityUndergradProfile.findUnique({
            where: { universityId: opt.universityId },
          }),
        ]);

        const metricMap = new Map<string, { valueNumeric: number | null; valueStatus: string }>();
        for (const m of metrics) {
          metricMap.set(m.metricKey, { valueNumeric: m.valueNumeric, valueStatus: m.valueStatus });
        }

        const getVal = (key: string) => {
          const m = metricMap.get(key);
          return m ? m.valueNumeric : null;
        };
        const hasValue = (val: number | null) => val !== null && val > 0;
        const lensConfidence = (values: Array<number | null>) => {
          const filled = values.filter(v => hasValue(v)).length;
          if (filled === values.length) return 'verified';
          if (filled > 0) return 'stale';
          return 'missing';
        };

        const profileVids = (undergradProfile?.verificationIds ?? {}) as Record<string, string>;
        const getVerificationId = (keys: string[], profileVidKeys: string[]) => {
          const metric = metrics.find(m => keys.includes(m.metricKey) && hasValue(m.valueNumeric));
          if (metric?.verificationId) return metric.verificationId;
          for (const pk of profileVidKeys) {
            if (Object.hasOwn(profileVids, pk) && profileVids[pk]) return profileVids[pk];
          }
          return null;
        };

        const acceptanceRate =
          getVal('ACCEPT_RATE') ??
          (undergradProfile?.acceptanceRate != null ? Math.round(undergradProfile.acceptanceRate * 1000) / 10 : null);
        const sat25th = getVal('SAT_25TH') ?? undergradProfile?.satTotal25 ?? null;
        const sat75th = getVal('SAT_75TH') ?? undergradProfile?.satTotal75 ?? null;
        const act25th = getVal('ACT_25TH') ?? undergradProfile?.actComposite25 ?? null;
        const act75th = getVal('ACT_75TH') ?? undergradProfile?.actComposite75 ?? null;

        const admissions = {
          acceptanceRate,
          medianGpa: getVal('MEDIAN_GPA_X100') ? getVal('MEDIAN_GPA_X100')! / 100 : null,
          sat25th,
          sat75th,
          act25th,
          act75th,
          confidence: lensConfidence([acceptanceRate, sat25th, sat75th]),
          verificationId: getVerificationId(['ACCEPT_RATE', 'SAT_25TH', 'SAT_75TH'], ['acceptanceRate', 'sat']),
        };

        const medianSalary2yr = getVal('MEDIAN_EARNINGS_2YR');
        const medianDebt = getVal('MEDIAN_DEBT');
        const gradRate =
          getVal('GRAD_RATE') ??
          (undergradProfile?.gradRate6yr != null ? Math.round(undergradProfile.gradRate6yr * 1000) / 10 : null);

        const outcomes = {
          medianSalary2yr,
          medianDebt,
          gradRate,
          confidence: lensConfidence([medianSalary2yr, medianDebt, gradRate]),
          verificationId: getVerificationId(['MEDIAN_EARNINGS_2YR', 'MEDIAN_DEBT', 'GRAD_RATE'], ['gradRate6yr']),
        };

        const tuitionInState = getVal('TUITION_IN_STATE') ?? undergradProfile?.tuitionInState ?? null;
        const tuitionOutState = getVal('TUITION_OUT_STATE') ?? undergradProfile?.tuitionOutOfState ?? null;
        const roomBoard = getVal('ROOM_BOARD') ?? undergradProfile?.roomAndBoard ?? null;
        const totalCost =
          undergradProfile?.estimatedOutOfStateCoa ??
          (hasValue(tuitionOutState) && hasValue(roomBoard)
            ? (tuitionOutState ?? 0) + (roomBoard ?? 0)
            : null);

        const cost = {
          tuitionInState,
          tuitionOutState,
          roomBoard,
          totalCost,
          confidence: lensConfidence([tuitionOutState, roomBoard]),
          verificationId: getVerificationId(['TUITION_OUT_STATE', 'ROOM_BOARD'], ['coa', 'tuitionOutOfState', 'roomAndBoard']),
        };

        let fitScore = 0;
        let academicScore = 0;
        let financialScore = 0;
        let interestScore = 0;
        const explanation: string[] = [];

        if (profile) {
          if (profile.gpa && hasValue(getVal('MEDIAN_GPA_X100'))) {
            const medianGpa = getVal('MEDIAN_GPA_X100')! / 100;
            const diff = Math.abs(profile.gpa - medianGpa);
            academicScore = diff < 0.2 ? 100 : diff < 0.5 ? 70 : diff < 1.0 ? 40 : 20;
            if (profile.gpa >= medianGpa) {
              explanation.push('GPA above school median');
            } else {
              explanation.push('GPA below school median');
            }
          }

          if (profile.annualBudgetMin != null && profile.annualBudgetMax != null && totalCost) {
            if (totalCost >= profile.annualBudgetMin && totalCost <= profile.annualBudgetMax) {
              financialScore = 100;
              explanation.push('Total cost within budget');
            } else if (totalCost < profile.annualBudgetMin) {
              financialScore = 80;
              explanation.push('Total cost below budget range');
            } else {
              financialScore = 30;
              explanation.push('Total cost exceeds budget');
            }
          }

          if (profile.interestAreas && Array.isArray(profile.interestAreas)) {
            const areas = profile.interestAreas as string[];
            const programs = await prisma.institutionProgramField.findMany({
              where: { universityId: opt.universityId, degreeLevel: 'BACHELOR' },
              include: { standardMajor: { select: { id: true, broadFieldId: true } } },
            });
            const broadFields = new Set(programs.map(p => p.standardMajor?.broadFieldId).filter(Boolean));
            const overlap = areas.filter(a => broadFields.has(a)).length;
            interestScore = areas.length > 0 ? Math.round((overlap / areas.length) * 100) : 0;
            if (overlap > 0) {
              explanation.push(`${overlap} interest area(s) matched`);
            }
          }

          fitScore = Math.round(
            academicScore * 0.3 + financialScore * 0.3 + interestScore * 0.2 +
            (hasValue(gradRate) ? gradRate! : 50) * 0.2
          );
        }

        const fit = {
          overallScore: fitScore,
          breakdown: { academic: academicScore, financial: financialScore, interest: interestScore },
          explanation: explanation.join('. ') || 'Insufficient profile data for fit scoring',
        };

        return {
          universityId: opt.universityId,
          universityName: opt.university.nameEn,
          majorName: null,
          lenses: { admissions, outcomes, cost, fit },
        };
      })
    );

    const tradeoffs: Array<{ description: string; options: string[] }> = [];
    if (optionResults.length >= 2) {
      const costs = optionResults.map(o => o.lenses.cost.totalCost).filter((v): v is number => v !== null);
      const salaries = optionResults.map(o => o.lenses.outcomes.medianSalary2yr).filter((v): v is number => v !== null);

      if (costs.length >= 2 && Math.max(...costs) - Math.min(...costs) > 10000) {
        tradeoffs.push({
          description: 'Significant cost difference between options ($10K+)',
          options: optionResults.filter(o => o.lenses.cost.totalCost !== null).map(o => o.universityName),
        });
      }
      if (salaries.length >= 2 && Math.max(...salaries) - Math.min(...salaries) > 10000) {
        tradeoffs.push({
          description: 'Significant salary outcome difference ($10K+)',
          options: optionResults.filter(o => o.lenses.outcomes.medianSalary2yr !== null).map(o => o.universityName),
        });
      }
    }

    res.json({
      sessionId: session.id,
      name: session.name,
      options: optionResults,
      tradeoffs,
    });
  } catch (e: unknown) {
    console.error('[BFF] Error fetching comparison:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Report Generation ───

app.get('/api/report/list', requireSession, async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const tenantPrisma = forTenant(user.id, user.role);

    const reports = await tenantPrisma.reportGeneration.findMany({
      where: { generatedBy: user.id },
      include: {
        session: { select: { name: true } },
      },
      orderBy: { generatedAt: 'desc' },
    });

    res.json({
      reports: reports.map(r => ({
        id: r.id,
        sessionName: r.session.name,
        pdfUrl: r.pdfUrl,
        generatedAt: r.generatedAt,
      })),
    });
  } catch (e: unknown) {
    console.error('[BFF] Error listing reports:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Counselor Notes ───

const createNoteSchema = z.object({
  workspaceId: z.string().uuid(),
  noteType: z.enum(['essay', 'interview', 'financial', 'strategy', 'other']).optional(),
  content: z.string().trim().min(1).max(10000),
  isShared: z.boolean().optional(),
});

app.post('/api/counselor/note', requireSession, requireEntitlement('COUNSELOR'), async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const parse = createNoteSchema.safeParse(req.body);
    if (!parse.success) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', details: parse.error.issues });
    }

    const { workspaceId, noteType, content, isShared } = parse.data;
    const tenantPrisma = forTenant(user.id, user.role);

    const workspace = await tenantPrisma.studentWorkspace.findUnique({
      where: { id: workspaceId },
    });

    if (!workspace || (workspace.counselorId !== user.id && user.role !== 'ADMIN')) {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }

    const note = await tenantPrisma.counselorNote.create({
      data: {
        workspaceId,
        counselorId: workspace.counselorId,
        noteType: noteType || 'other',
        content,
        isShared: isShared ?? false,
      },
    });

    res.json({ note, created: true });
  } catch (e: unknown) {
    console.error('[BFF] Error creating note:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/counselor/notes/:workspaceId', requireSession, requireEntitlement('COUNSELOR'), async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const { workspaceId } = req.params;
    if (!isValidUuid(workspaceId)) {
      return res.status(400).json({ error: 'INVALID_WORKSPACE_ID' });
    }

    const tenantPrisma = forTenant(user.id, user.role);
    const workspace = await tenantPrisma.studentWorkspace.findUnique({
      where: { id: workspaceId },
    });

    if (!workspace || (workspace.counselorId !== user.id && user.role !== 'ADMIN')) {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }

    const notes = await tenantPrisma.counselorNote.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ notes });
  } catch (e: unknown) {
    console.error('[BFF] Error listing notes:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Student: Get Workspace Info ───

app.get('/api/student/workspace', requireSession, requireStudent, async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const tenantPrisma = forTenant(user.id, user.role);

    const workspace = await tenantPrisma.studentWorkspace.findFirst({
      where: { studentId: user.id },
      include: {
        counselor: { select: { name: true, email: true, counselorSpecialty: true } },
      },
    });

    if (!workspace) {
      return res.json({ workspace: null });
    }

    res.json({
      workspace: {
        id: workspace.id,
        counselorName: workspace.counselor.name,
        counselorEmail: workspace.counselor.email,
        counselorSpecialty: workspace.counselor.counselorSpecialty,
        inviteAccepted: workspace.inviteAccepted,
        createdAt: workspace.createdAt,
      },
    });
  } catch (e: unknown) {
    console.error('[BFF] Error fetching workspace:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Student: Create Personal Workspace ───

app.post('/api/student/workspace/create', requireSession, requireStudent, async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const tenantPrisma = forTenant(user.id, user.role);

    const existing = await tenantPrisma.studentWorkspace.findFirst({ where: { studentId: user.id } });
    if (existing) {
      return res.json({ workspaceId: existing.id, alreadyExists: true });
    }

    const workspace = await tenantPrisma.studentWorkspace.create({
      data: {
        counselorId: user.id,
        studentId: user.id,
        inviteEmail: user.email.toLowerCase(),
        inviteToken: crypto.randomBytes(16).toString('base64url'),
        inviteAccepted: true,
      },
    });

    res.json({ workspaceId: workspace.id, created: true });
  } catch (e: unknown) {
    console.error('[BFF] Error creating personal workspace:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/billing/config', (_req, res) => {
  res.json({
    ...getBillingPublicConfig(),
    billingEnabled: isBillingEnabled(),
  });
});

app.post('/api/subscription/checkout', requireSession, async (req, res) => {
  if (!isBillingEnabled()) {
    return res.status(503).json({ error: 'BILLING_DISABLED', message: 'Billing is currently disabled.' });
  }
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const { planType } = req.body as { planType?: string };
    const normalizedPlan = planType ? normalizePlanId(planType) : null;
    if (!normalizedPlan) {
      return res.status(400).json({ error: 'INVALID_PLAN' });
    }
    const frontendUrl = process.env.FRONTEND_URL || process.env.BETTER_AUTH_URL || 'http://localhost:38030';
    const { checkoutUrl, provider } = await createCheckout(
      user.id,
      user.email,
      normalizedPlan,
      `${frontendUrl}/subscription/success?session_id={CHECKOUT_SESSION_ID}`,
      `${frontendUrl}/subscription/cancel`,
      undefined,
      user.role,
    );
    res.json({ checkoutUrl, provider });
  } catch (e: unknown) {
    console.error('[BFF] Error creating checkout session:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.post('/api/subscription/manage', requireSession, async (req, res) => {
  if (!isBillingEnabled()) {
    return res.status(503).json({ error: 'BILLING_DISABLED', message: 'Billing is currently disabled.' });
  }
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const frontendUrl = process.env.FRONTEND_URL || process.env.BETTER_AUTH_URL || 'http://localhost:38030';
    const manageUrl = await createPortal(user.id, `${frontendUrl}/subscription`, user.role);
    res.json({ manageUrl });
  } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NO_SUBSCRIPTION') {
      return res.status(404).json({ error: 'NO_SUBSCRIPTION' });
    }
    console.error('[BFF] Error creating billing portal session:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/subscription/status', requireSession, async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const status = await getSubscriptionStatus(user.id, user.role);
    res.json(status);
  } catch (e: unknown) {
    console.error('[BFF] Error fetching subscription status:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// ─── Report: Generate & Download PDF ───

const REPORTS_DIR = path.resolve(__dirname, '../reports');
const REPORT_RETENTION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const REPORT_RETENTION_MAX_FILES = 200;

async function pruneOldReportFiles(dirPath: string): Promise<void> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    const pdfStats: Array<{ filePath: string; mtimeMs: number }> = [];
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.pdf')) continue;
      const fullPath = path.join(dirPath, entry.name);
      const stat = await fs.stat(fullPath).catch(() => null);
      if (!stat) continue;
      if (now - stat.mtimeMs > REPORT_RETENTION_MAX_AGE_MS) {
        await fs.unlink(fullPath).catch(() => {});
      } else {
        pdfStats.push({ filePath: fullPath, mtimeMs: stat.mtimeMs });
      }
    }
    if (pdfStats.length > REPORT_RETENTION_MAX_FILES) {
      pdfStats.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const stale of pdfStats.slice(REPORT_RETENTION_MAX_FILES)) {
        await fs.unlink(stale.filePath).catch(() => {});
      }
    }
  } catch {
    // Best-effort cleanup
  }
}

app.post('/api/report/generate', requireSession, requireEntitlement('PRO'), async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const { sessionId } = req.body as { sessionId?: string };

    if (!sessionId) {
      return res.status(400).json({ error: 'SESSION_ID_REQUIRED' });
    }
    if (!isValidUuid(sessionId)) {
      return res.status(400).json({ error: 'INVALID_SESSION_ID' });
    }

    const rateCheck = await consumePdfUserRateLimit(user.id);
    if (!rateCheck.allowed) {
      if (rateCheck.retryAfterSeconds) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
      }
      return res.status(429).json({
        error: 'PDF_RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: rateCheck.retryAfterSeconds ?? 60,
      });
    }

    const tenantPrisma = forTenant(user.id, user.role);
    const session = await tenantPrisma.comparisonSession.findUnique({
      where: { id: sessionId },
      include: { workspace: { select: { studentId: true, counselorId: true } } },
    });
    if (!session) {
      return res.status(404).json({ error: 'NOT_FOUND' });
    }
    if (
      session.workspace.studentId !== user.id &&
      session.workspace.counselorId !== user.id &&
      user.role !== 'ADMIN'
    ) {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }

    const pdfBuffer = await pdfConcurrencyLimit(() => generateComparisonPdf(sessionId, tenantPrisma));
    await fs.mkdir(REPORTS_DIR, { recursive: true });
    const pdfPath = path.resolve(REPORTS_DIR, `${sessionId}.pdf`);
    if (!pdfPath.startsWith(REPORTS_DIR + path.sep)) {
      return res.status(400).json({ error: 'INVALID_REPORT_PATH' });
    }
    await fs.writeFile(pdfPath, pdfBuffer);
    void pruneOldReportFiles(REPORTS_DIR);

    let report = await tenantPrisma.reportGeneration.upsert({
      where: { sessionId_generatedBy: { sessionId, generatedBy: user.id } },
      create: { id: crypto.randomUUID(), sessionId, generatedBy: user.id, pdfUrl: '' },
      update: { generatedAt: new Date() },
    });
    const canonicalPdfUrl = `/api/report/${report.id}/download`;
    if (report.pdfUrl !== canonicalPdfUrl) {
      report = await tenantPrisma.reportGeneration.update({
        where: { id: report.id },
        data: { pdfUrl: canonicalPdfUrl },
      });
    }

    res.json({
      reportId: report.id,
      pdfUrl: report.pdfUrl,
      generatedAt: report.generatedAt,
    });
  } catch (e: unknown) {
    console.error('[BFF] Error generating report:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/api/report/:reportId/download', requireSession, async (req, res) => {
  try {
    const { user } = req as express.Request & { user: SafeUser };
    const { reportId } = req.params;
    if (!isValidUuid(reportId)) {
      return res.status(400).json({ error: 'INVALID_REPORT_ID' });
    }

    const tenantPrisma = forTenant(user.id, user.role);
    const report = await tenantPrisma.reportGeneration.findUnique({
      where: { id: reportId },
      include: { session: { include: { workspace: true } } },
    });
    if (!report) {
      return res.status(404).json({ error: 'NOT_FOUND' });
    }
    if (
      report.generatedBy !== user.id &&
      report.session.workspace.studentId !== user.id &&
      report.session.workspace.counselorId !== user.id &&
      user.role !== 'ADMIN'
    ) {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }
    if (!isValidUuid(report.sessionId)) {
      return res.status(400).json({ error: 'INVALID_SESSION_ID' });
    }
    const pdfPath = path.resolve(REPORTS_DIR, `${report.sessionId}.pdf`);
    if (!pdfPath.startsWith(REPORTS_DIR + path.sep)) {
      return res.status(400).json({ error: 'INVALID_REPORT_PATH' });
    }
    try {
      await fs.access(pdfPath);
    } catch {
      return res.status(404).json({ error: 'PDF_NOT_FOUND' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="CollegeFlow-${report.sessionId}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(pdfPath);
  } catch (e: unknown) {
    console.error('[BFF] Error downloading report:', e);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// Serve static assets in production mode (with index: false so SPA routes receive CSP nonces)
const distPath = path.resolve(__dirname, '../dist');
const indexHtmlPath = path.join(distPath, 'index.html');
let cachedIndexHtmlTemplate: string | null = null;

app.use(express.static(distPath, { index: false }));

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) {
    return next();
  }
  try {
    let template = IS_PROD ? cachedIndexHtmlTemplate : null;
    if (!template) {
      template = readFileSync(indexHtmlPath, 'utf-8');
      if (IS_PROD) {
        cachedIndexHtmlTemplate = template;
      }
    }
    const nonce = typeof res.locals.cspNonce === 'string' ? res.locals.cspNonce : '';
    const htmlWithNonce = nonce
      ? template.replace(/<script\b/gi, `<script nonce="${nonce}"`)
      : template;
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(htmlWithNonce);
  } catch (err) {
    next(err);
  }
});

// Global error handler (sanitized JSON responses; never expose stack traces)
app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    return next(err);
  }
  const typedErr = err as { status?: number; type?: string };
  if (typedErr?.type === 'entity.too.large' || typedErr?.status === 413) {
    return res.status(413).json({ error: 'PAYLOAD_TOO_LARGE' });
  }
  if (typedErr?.type === 'entity.parse.failed' || (err instanceof SyntaxError && typedErr?.status === 400)) {
    return res.status(400).json({ error: 'BAD_REQUEST' });
  }
  console.error('[BFF] Unhandled error:', err);
  return res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
});

// Run server
app.listen(PORT, () => {
  const decisionConfig = getDecisionRuntimeConfig();
  const fastSync = isExploreFastFilterBypassEnabled();
  const decisionReasons: string[] = [];
  if (!decisionConfig.enabledFlag) decisionReasons.push('DECISION_API_ENABLED=false');
  if (!decisionConfig.apiKeyPresent) decisionReasons.push('GEMINI_API_KEY not set');

  console.log(`BFF Standalone Express Server running at http://localhost:${PORT}`);
  console.log(`Production Mode: ${process.env.NODE_ENV === 'production' ? 'ON' : 'OFF'}`);
  console.log(`Static Assets Serving Path: ${distPath}`);
  console.log(
    decisionConfig.configured
      ? `Decision 1: enabled (timeout=${decisionConfig.timeoutMs}ms, fastSync=${fastSync})`
      : `Decision 1: disabled (${decisionReasons.join(', ')})`
  );
});
