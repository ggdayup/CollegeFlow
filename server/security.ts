/**
 * @intent: Centralized BFF security controls for PRD-603 & Google Web Security Standards: CSP nonces, Trusted Types Report-Only, Fetch Metadata, HSTS preload, strict CORS, Redis-backed rate limiters with IPv6 /56 normalization, bounded LLM concurrency queue, canonical ALTCHA PoW, and scraper honeypots.
 * @adr-decision: [ADR-006] Uses dedicated `ioredis` with `enableOfflineQueue: false` + `rate-limiter-flexible` `insuranceLimiter` so Redis outages degrade gracefully to in-memory limits without hanging requests.
 * @hard-gate: Never trust raw `X-Forwarded-For` without Express `trust proxy`; normalize IPv6 to `/56`; fail closed in production on missing/weak `ALTCHA_HMAC_SECRET`, `BETTER_AUTH_SECRET`, or key reuse; derive ALTCHA replay keys from canonical payload fields.
 */
import crypto from 'node:crypto';
import net from 'node:net';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import Redis, { type RedisOptions } from 'ioredis';
import {
  RateLimiterMemory,
  RateLimiterRedis,
  RateLimiterRes,
  type RateLimiterAbstract,
} from 'rate-limiter-flexible';
import { createChallenge, verifySolution } from 'altcha-lib/v1';
import pLimit from 'p-limit';
import { ExploreQuotaManager } from './exploreQuota';

const IS_PROD = process.env.NODE_ENV === 'production';

// ============================================
// Startup Production Security Validation (Fail-Closed)
// ============================================

const KNOWN_WEAK_SECRETS = new Set([
  'dev-secret-change-in-production',
  'dev-altcha-secret-change-in-production',
  'replace-with-a-long-random-secret',
  'replace-with-a-long-random-hmac-secret',
  'replace-with-internal-shared-secret',
  'change-me-in-production',
  'secret',
  'changeme',
]);

export function isWeakSecret(val: string | undefined): boolean {
  const trimmed = (val ?? '').trim();
  if (trimmed.length < 32) return true;
  if (KNOWN_WEAK_SECRETS.has(trimmed.toLowerCase())) return true;
  if (trimmed.toLowerCase().includes('replace-with') || trimmed.toLowerCase().includes('change-in-production')) {
    return true;
  }
  return false;
}

export function validateProductionSecurityEnv(env: NodeJS.ProcessEnv = process.env): {
  ok: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (env.NODE_ENV !== 'production') {
    return { ok: true, errors };
  }

  if (env.ALTCHA_DISABLED === 'true') {
    errors.push('ALTCHA_DISABLED must not be "true" in production.');
  }

  const betterAuthSecret = env.BETTER_AUTH_SECRET?.trim() || '';
  if (!betterAuthSecret || isWeakSecret(betterAuthSecret)) {
    errors.push('BETTER_AUTH_SECRET must be at least 32 non-placeholder characters in production.');
  }

  const altchaSecret = env.ALTCHA_HMAC_SECRET?.trim() || '';
  if (!altchaSecret || isWeakSecret(altchaSecret)) {
    errors.push('ALTCHA_HMAC_SECRET must be at least 32 non-placeholder characters in production.');
  }

  if (betterAuthSecret && altchaSecret && betterAuthSecret === altchaSecret) {
    errors.push('ALTCHA_HMAC_SECRET must be cryptographically distinct from BETTER_AUTH_SECRET.');
  }

  return { ok: errors.length === 0, errors };
}

// ============================================
// Dedicated Security Redis Client (Persistent Reconnect + Fail-Open Memory)
// ============================================

let securityRedis: Redis | null = null;
let securityRedisReady = false;

function initSecurityRedis(): Redis | null {
  const redisUrl = process.env.REDIS_URL?.trim();
  if (!redisUrl) return null;

  try {
    const options: RedisOptions = {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      // Persistent capped exponential backoff — never permanently abandon reconnection
      retryStrategy(times) {
        return Math.min(Math.max(500, 500 * 2 ** Math.min(times - 1, 6)), 30_000);
      },
    };
    if (process.env.REDIS_USERNAME) {
      options.username = process.env.REDIS_USERNAME;
    }
    if (process.env.REDIS_PASSWORD) {
      options.password = process.env.REDIS_PASSWORD;
    }

    const client = new Redis(redisUrl, options);
    client.on('ready', () => {
      securityRedisReady = true;
    });
    client.on('error', (err) => {
      if (securityRedisReady) {
        console.warn('[Security] Redis error, falling back to in-memory security store:', err.message);
      }
      securityRedisReady = false;
    });
    client.on('close', () => {
      securityRedisReady = false;
    });
    return client;
  } catch (err) {
    console.warn('[Security] Failed to initialize Redis client, using in-memory fallback:', err);
    return null;
  }
}

securityRedis = initSecurityRedis();

export function getSecurityRedis(): Redis | null {
  return securityRedis && securityRedisReady ? securityRedis : null;
}

export const exploreQuotaManager = new ExploreQuotaManager({
  getRedis: getSecurityRedis,
});

/**
 * Better Auth distributed `secondaryStorage` backed by Redis when `REDIS_URL` is configured.
 */
export function createBetterAuthSecondaryStorage():
  | {
      get: (key: string) => Promise<string | null>;
      getAndDelete: (key: string) => Promise<string | null>;
      increment: (key: string, ttl: number) => Promise<number>;
      set: (key: string, value: string, ttl?: number) => Promise<void>;
      delete: (key: string) => Promise<void>;
    }
  | undefined {
  if (!securityRedis) return undefined;

  const INCREMENT_LUA = `
    local v = redis.call('INCR', KEYS[1])
    if v == 1 and tonumber(ARGV[1]) > 0 then
      redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
    end
    return v
  `;

  return {
    async get(key: string): Promise<string | null> {
      const client = getSecurityRedis();
      if (!client) return null;
      try {
        return await client.get(`ba:${key}`);
      } catch {
        return null;
      }
    },
    async getAndDelete(key: string): Promise<string | null> {
      const client = getSecurityRedis();
      if (!client) return null;
      try {
        return await client.getdel(`ba:${key}`);
      } catch {
        return null;
      }
    },
    async increment(key: string, ttl: number): Promise<number> {
      const client = getSecurityRedis();
      if (!client) return 1;
      const ttlSeconds = Math.max(0, Math.ceil(ttl));
      try {
        const res = await client.eval(INCREMENT_LUA, 1, `ba:${key}`, String(ttlSeconds));
        const parsed = Number(res);
        return Number.isFinite(parsed) ? parsed : 1;
      } catch {
        return 1;
      }
    },
    async set(key: string, value: string, ttl?: number): Promise<void> {
      const client = getSecurityRedis();
      if (!client) return;
      try {
        if (ttl && ttl > 0) {
          await client.set(`ba:${key}`, value, 'EX', Math.ceil(ttl));
        } else {
          await client.set(`ba:${key}`, value);
        }
      } catch {
        // Ignore transient Redis errors; Better Auth falls back cleanly
      }
    },
    async delete(key: string): Promise<void> {
      const client = getSecurityRedis();
      if (!client) return;
      try {
        await client.del(`ba:${key}`);
      } catch {
        // Ignore transient Redis errors
      }
    },
  };
}

// ============================================
// IPv6 /56 Normalization & Client Key Extraction
// ============================================

export function normalizeClientIp(rawIp: string | undefined): string {
  if (!rawIp) return 'unknown';
  let ip = rawIp.trim();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }
  if (!ip.includes(':')) {
    return ip || 'unknown';
  }

  const halves = ip.split('::');
  if (halves.length > 2) return ip;

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return ip;

  const full = [...left, ...Array<string>(missing).fill('0'), ...right].map((h) =>
    parseInt(h, 16) || 0,
  );
  if (full.length !== 8) return ip;

  const h0 = full[0].toString(16).padStart(4, '0');
  const h1 = full[1].toString(16).padStart(4, '0');
  const h2 = full[2].toString(16).padStart(4, '0');
  const h3Top = (full[3] & 0xff00).toString(16).padStart(4, '0');
  return `${h0}:${h1}:${h2}:${h3Top}::/56`;
}

export function getClientRateLimitKey(req: express.Request): string {
  const hops = Number(process.env.TRUST_PROXY_HOPS ?? 1);
  const trustProxyEnabled = Number.isFinite(hops) && hops >= 1;
  if (trustProxyEnabled) {
    const cfIp = req.header('cf-connecting-ip')?.trim();
    if (cfIp && net.isIP(cfIp) !== 0) {
      return normalizeClientIp(cfIp);
    }
  }
  return normalizeClientIp(req.ip || req.socket.remoteAddress);
}

// ============================================
// Google Web Security Defense-in-Depth Headers & Fetch Metadata
// ============================================

export function getOrCreateCspNonce(res: express.Response): string {
  if (typeof res.locals?.cspNonce === 'string' && res.locals.cspNonce.length > 0) {
    return res.locals.cspNonce;
  }
  const nonce = crypto.randomBytes(16).toString('base64');
  if (res.locals) {
    res.locals.cspNonce = nonce;
  }
  return nonce;
}

export const cspNonceMiddleware: express.RequestHandler = (_req, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(16).toString('base64');
  next();
};

export const helmetMiddleware = helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: IS_PROD
        ? ["'self'", (_req, res) => `'nonce-${getOrCreateCspNonce(res as express.Response)}'`, "'strict-dynamic'"]
        : ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
      // `motion` & `recharts` mutate element.style attributes at runtime; `style-src 'unsafe-inline'` remains scoped without external Google Fonts
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'", 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: IS_PROD
        ? ["'self'"]
        : ["'self'", 'ws:', 'wss:', 'http://localhost:*', 'http://127.0.0.1:*'],
      objectSrc: ["'none'"],
      baseUri: IS_PROD ? ["'none'"] : ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: IS_PROD ? [] : null,
    },
  },
  hsts: IS_PROD ? { maxAge: 31_536_000, includeSubDomains: true, preload: true } : false,
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  crossOriginResourcePolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
});

export const extraSecurityHeadersMiddleware: express.RequestHandler = (req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'private, no-store');
  } else if (IS_PROD) {
    res.setHeader(
      'Content-Security-Policy-Report-Only',
      "require-trusted-types-for 'script'; trusted-types default;",
    );
  }
  next();
};

const FETCH_METADATA_EXEMPT_PREFIXES = [
  '/api/auth/callback/',
  '/api/auth/oauth2/callback/',
  '/api/billing/webhook/',
  '/api/stripe/webhook',
];

export const fetchMetadataMiddleware: express.RequestHandler = (req, res, next) => {
  const secFetchSite = req.header('sec-fetch-site')?.trim().toLowerCase();
  if (!secFetchSite || secFetchSite === 'same-origin' || secFetchSite === 'none') {
    return next();
  }

  for (const prefix of FETCH_METADATA_EXEMPT_PREFIXES) {
    if (req.path.startsWith(prefix)) {
      return next();
    }
  }

  const secFetchMode = req.header('sec-fetch-mode')?.trim().toLowerCase();
  const secFetchDest = req.header('sec-fetch-dest')?.trim().toLowerCase();
  if (
    req.method === 'GET' &&
    !req.path.startsWith('/api/') &&
    (secFetchMode === 'navigate' || secFetchDest === 'document')
  ) {
    return next();
  }

  // Allow same-origin/same-site static subresources (images/styles/scripts)
  if (req.method === 'GET' && !req.path.startsWith('/api/') && secFetchSite === 'same-site') {
    return next();
  }

  return res.status(403).json({
    error: 'CROSS_SITE_REQUEST_BLOCKED',
    message: 'Cross-site requests to this endpoint are not permitted.',
  });
};

// ============================================
// Strict CORS Allowlist
// ============================================

function buildAllowedOrigins(): Set<string> {
  const allowed = new Set<string>();
  const envFrontend = process.env.FRONTEND_URL?.trim();
  if (envFrontend) {
    for (const part of envFrontend.split(',')) {
      const trimmed = part.trim().replace(/\/$/, '');
      if (trimmed) allowed.add(trimmed);
    }
  }
  const envAuthUrl = process.env.BETTER_AUTH_URL?.trim();
  if (envAuthUrl) {
    allowed.add(envAuthUrl.replace(/\/$/, ''));
  }

  if (!IS_PROD) {
    for (const devOrigin of [
      'http://localhost:38030',
      'http://127.0.0.1:38030',
      'http://localhost:38090',
      'http://127.0.0.1:38090',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
    ]) {
      allowed.add(devOrigin);
    }
  }
  return allowed;
}

const ALLOWED_ORIGINS = buildAllowedOrigins();

export const corsMiddleware = cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    const normalized = origin.replace(/\/$/, '');
    if (ALLOWED_ORIGINS.has(normalized)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Altcha-Payload', 'X-Requested-With'],
  exposedHeaders: ['Retry-After', 'X-RateLimit-Limit', 'X-RateLimit-Remaining'],
});

// ============================================
// Tiered Rate Limiters (Redis + Memory Insurance)
// ============================================

interface LimiterConfig {
  keyPrefix: string;
  points: number;
  duration: number;
  blockDuration?: number;
}

function createLimiter(cfg: LimiterConfig): RateLimiterAbstract {
  const memoryFallback = new RateLimiterMemory({
    keyPrefix: cfg.keyPrefix,
    points: cfg.points,
    duration: cfg.duration,
    blockDuration: cfg.blockDuration,
  });

  if (!securityRedis) {
    return memoryFallback;
  }

  return new RateLimiterRedis({
    storeClient: securityRedis,
    keyPrefix: cfg.keyPrefix,
    points: cfg.points,
    duration: cfg.duration,
    blockDuration: cfg.blockDuration,
    insuranceLimiter: memoryFallback,
  });
}

function buildRateLimitMiddleware(
  limiter: RateLimiterAbstract,
  errorCode: string,
  message: string,
): express.RequestHandler {
  return async (req, res, next) => {
    const key = getClientRateLimitKey(req);
    try {
      const rlRes = await limiter.consume(key, 1);
      res.setHeader('X-RateLimit-Limit', String(limiter.points));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, rlRes.remainingPoints)));
      return next();
    } catch (rej) {
      if (rej instanceof RateLimiterRes) {
        const retrySecs = Math.max(1, Math.ceil(rej.msBeforeNext / 1000));
        res.setHeader('Retry-After', String(retrySecs));
        res.setHeader('X-RateLimit-Limit', String(limiter.points));
        res.setHeader('X-RateLimit-Remaining', '0');
        return res.status(429).json({
          error: errorCode,
          message,
          retryAfterSeconds: retrySecs,
        });
      }
      return next();
    }
  };
}

const globalApiLimiterInstance = createLimiter({
  keyPrefix: 'rl:global',
  points: Number(process.env.RATE_LIMIT_GLOBAL_PER_MIN || 180),
  duration: 60,
  blockDuration: 60,
});

const exploreCatalogLimiterInstance = createLimiter({
  keyPrefix: 'rl:explore:catalog',
  points: Number(process.env.RATE_LIMIT_EXPLORE_PER_MIN || 60),
  duration: 60,
  blockDuration: 300,
});

const exploreWriteLimiterInstance = createLimiter({
  keyPrefix: 'rl:explore:write',
  points: Number(process.env.RATE_LIMIT_SHARE_PER_5MIN || 10),
  duration: 300,
  blockDuration: 900,
});

const exploreChatLimiterInstance = createLimiter({
  keyPrefix: 'rl:explore:chat',
  points: Number(process.env.RATE_LIMIT_CHAT_PER_5MIN || 15),
  duration: 300,
  blockDuration: 600,
});

const altchaChallengeLimiterInstance = createLimiter({
  keyPrefix: 'rl:altcha:challenge',
  points: 30,
  duration: 60,
  blockDuration: 300,
});

const billingWebhookLimiterInstance = createLimiter({
  keyPrefix: 'rl:billing:webhook',
  points: Number(process.env.RATE_LIMIT_WEBHOOK_PER_MIN || 60),
  duration: 60,
  blockDuration: 60,
});

const resendVerificationIpLimiterInstance = createLimiter({
  keyPrefix: 'rl:auth:resend:ip',
  points: 5,
  duration: 900,
  blockDuration: 900,
});

const resendVerificationEmailLimiterInstance = createLimiter({
  keyPrefix: 'rl:auth:resend:email',
  points: 3,
  duration: 900,
  blockDuration: 900,
});

const pdfUserLimiterInstance = createLimiter({
  keyPrefix: 'rl:pdf:user',
  points: 5,
  duration: 600,
  blockDuration: 600,
});

const honeypotBlockLimiter = createLimiter({
  keyPrefix: 'rl:honeypot:ban',
  points: 1,
  duration: 86_400,
  blockDuration: 86_400,
});

export const globalApiRateLimiter = buildRateLimitMiddleware(
  globalApiLimiterInstance,
  'RATE_LIMIT_EXCEEDED',
  'Too many requests. Please slow down and try again shortly.',
);

export const exploreCatalogRateLimiter = buildRateLimitMiddleware(
  exploreCatalogLimiterInstance,
  'EXPLORE_RATE_LIMIT_EXCEEDED',
  'Too many catalog requests. Please wait before loading more results.',
);

export const exploreWriteRateLimiter = buildRateLimitMiddleware(
  exploreWriteLimiterInstance,
  'WRITE_RATE_LIMIT_EXCEEDED',
  'Too many share requests. Please try again in a few minutes.',
);

export const exploreChatRateLimiter = buildRateLimitMiddleware(
  exploreChatLimiterInstance,
  'CHAT_RATE_LIMIT_EXCEEDED',
  'Too many discovery chat requests. Please wait a few minutes.',
);

export const altchaChallengeRateLimiter = buildRateLimitMiddleware(
  altchaChallengeLimiterInstance,
  'CHALLENGE_RATE_LIMIT_EXCEEDED',
  'Too many verification challenge requests.',
);

export const billingWebhookRateLimiter = buildRateLimitMiddleware(
  billingWebhookLimiterInstance,
  'WEBHOOK_RATE_LIMIT_EXCEEDED',
  'Too many webhook requests.',
);

export const resendVerificationIpRateLimiter = buildRateLimitMiddleware(
  resendVerificationIpLimiterInstance,
  'RESEND_RATE_LIMIT_EXCEEDED',
  'Too many verification email requests. Please wait before trying again.',
);

export async function consumeResendVerificationEmailLimit(email: string): Promise<boolean> {
  const key = crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
  try {
    await resendVerificationEmailLimiterInstance.consume(key, 1);
    return true;
  } catch (rej) {
    if (rej instanceof RateLimiterRes) {
      return false;
    }
    return true;
  }
}

export async function consumePdfUserRateLimit(userId: string): Promise<{ allowed: boolean; retryAfterSeconds?: number }> {
  try {
    await pdfUserLimiterInstance.consume(userId, 1);
    return { allowed: true };
  } catch (rej) {
    if (rej instanceof RateLimiterRes) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(rej.msBeforeNext / 1000)),
      };
    }
    return { allowed: true };
  }
}

// ============================================
// Bounded LLM Concurrency Queue & Legacy pLimit Export
// ============================================

export class LlmQueueError extends Error {
  readonly status = 503;
  readonly code: 'LLM_QUEUE_FULL' | 'LLM_QUEUE_TIMEOUT' | 'REQUEST_ABORTED';

  constructor(code: 'LLM_QUEUE_FULL' | 'LLM_QUEUE_TIMEOUT' | 'REQUEST_ABORTED', message: string) {
    super(message);
    this.name = 'LlmQueueError';
    this.code = code;
  }
}

export class BoundedConcurrencyLimiter {
  private readonly maxConcurrency: number;
  private readonly maxQueueDepth: number;
  private readonly queueTimeoutMs: number;
  private active = 0;
  private queue: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
    cleanupSignal?: () => void;
  }> = [];

  constructor(opts: { maxConcurrency: number; maxQueueDepth: number; queueTimeoutMs: number }) {
    this.maxConcurrency = Math.max(1, opts.maxConcurrency);
    this.maxQueueDepth = Math.max(0, opts.maxQueueDepth);
    this.queueTimeoutMs = Math.max(50, opts.queueTimeoutMs);
  }

  get activeCount(): number {
    return this.active;
  }

  get pendingCount(): number {
    return this.queue.length;
  }

  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      throw new LlmQueueError('REQUEST_ABORTED', 'Client disconnected before processing.');
    }

    if (this.active >= this.maxConcurrency) {
      if (this.queue.length >= this.maxQueueDepth) {
        throw new LlmQueueError(
          'LLM_QUEUE_FULL',
          'AI discovery is experiencing high traffic. Please retry in a few seconds.',
        );
      }

      await new Promise<void>((resolve, reject) => {
        const waiter: (typeof this.queue)[number] = {
          resolve: () => {
            clearTimeout(waiter.timer);
            waiter.cleanupSignal?.();
            resolve();
          },
          reject: (err) => {
            clearTimeout(waiter.timer);
            waiter.cleanupSignal?.();
            reject(err);
          },
          timer: setTimeout(() => {
            const idx = this.queue.indexOf(waiter);
            if (idx !== -1) this.queue.splice(idx, 1);
            waiter.reject(
              new LlmQueueError(
                'LLM_QUEUE_TIMEOUT',
                'AI discovery queue wait timed out. Please retry shortly.',
              ),
            );
          }, this.queueTimeoutMs),
        };

        if (signal) {
          const onAbort = () => {
            const idx = this.queue.indexOf(waiter);
            if (idx !== -1) this.queue.splice(idx, 1);
            waiter.reject(new LlmQueueError('REQUEST_ABORTED', 'Client disconnected while queued.'));
          };
          signal.addEventListener('abort', onAbort, { once: true });
          waiter.cleanupSignal = () => signal.removeEventListener('abort', onAbort);
        }

        this.queue.push(waiter);
      });
    }

    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const nextWaiter = this.queue.shift();
      if (nextWaiter) {
        nextWaiter.resolve();
      }
    }
  }
}

export const exploreLlmLimiter = new BoundedConcurrencyLimiter({
  maxConcurrency: Math.max(1, Number(process.env.LLM_MAX_CONCURRENCY || 8)),
  maxQueueDepth: Math.max(1, Number(process.env.LLM_MAX_QUEUE_DEPTH || 16)),
  queueTimeoutMs: Math.max(200, Number(process.env.LLM_QUEUE_TIMEOUT_MS || 3000)),
});

export const llmConcurrencyLimit = pLimit(
  Math.max(1, Number(process.env.LLM_MAX_CONCURRENCY || 8)),
);

// ============================================
// Self-Hosted Invisible ALTCHA PoW (Canonical Replay + IP Binding)
// ============================================

const DEV_ALTCHA_FALLBACK_KEY = 'dev-altcha-secret-change-in-production';

export function getAltchaHmacKey(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.ALTCHA_HMAC_SECRET?.trim();
  if (configured) return configured;
  if (env.NODE_ENV === 'production') {
    throw new Error('[Security] FATAL: ALTCHA_HMAC_SECRET must be set in production.');
  }
  return DEV_ALTCHA_FALLBACK_KEY;
}

const ALTCHA_MAX_NUMBER = Math.max(10_000, Number(process.env.ALTCHA_MAX_NUMBER || 50_000));
const ALTCHA_TTL_MS = 5 * 60 * 1000;
const ALTCHA_REPLAY_TTL_SECONDS = 600;
const MAX_ALTCHA_PAYLOAD_BYTES = 4096;
const MAX_MEMORY_REPLAY_ENTRIES = 10_000;

export const memoryReplayStore = new Map<string, number>();

export function hashClientIpForAltcha(normalizedIp: string, hmacKey = getAltchaHmacKey()): string {
  return crypto.createHmac('sha256', hmacKey).update(normalizedIp).digest('hex').slice(0, 16);
}

export interface CanonicalAltchaPayload {
  algorithm: string;
  challenge: string;
  salt: string;
  signature: string;
  number: number;
  canonicalHash: string;
}

export function extractCanonicalAltchaPayload(encodedPayload: string): CanonicalAltchaPayload | null {
  if (!encodedPayload || Buffer.byteLength(encodedPayload, 'utf8') > MAX_ALTCHA_PAYLOAD_BYTES) {
    return null;
  }

  let rawJson: string;
  try {
    rawJson = Buffer.from(encodedPayload, 'base64').toString('utf8');
  } catch {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  if (
    typeof obj.algorithm !== 'string' ||
    typeof obj.challenge !== 'string' ||
    typeof obj.salt !== 'string' ||
    typeof obj.signature !== 'string' ||
    typeof obj.number !== 'number' ||
    !Number.isInteger(obj.number) ||
    obj.number < 0
  ) {
    return null;
  }

  const canonical = `${obj.algorithm}:${obj.challenge}:${obj.salt}:${obj.signature}`;
  const canonicalHash = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');

  return {
    algorithm: obj.algorithm,
    challenge: obj.challenge,
    salt: obj.salt,
    signature: obj.signature,
    number: obj.number,
    canonicalHash,
  };
}

export interface AltchaReplayStore {
  markUsed: (canonicalHash: string, ttlSeconds: number) => Promise<boolean>;
}

async function markAltchaPayloadUsed(canonicalHash: string, ttlSeconds = ALTCHA_REPLAY_TTL_SECONDS): Promise<boolean> {
  const client = getSecurityRedis();
  if (client) {
    try {
      const result = await client.set(
        `altcha:used:${canonicalHash}`,
        '1',
        'EX',
        ttlSeconds,
        'NX',
      );
      return result === 'OK';
    } catch {
      // Fall through to memory store
    }
  }

  const now = Date.now();
  const existing = memoryReplayStore.get(canonicalHash);
  if (existing && existing > now) {
    return false;
  }

  if (memoryReplayStore.size >= MAX_MEMORY_REPLAY_ENTRIES) {
    for (const [k, exp] of memoryReplayStore.entries()) {
      if (exp <= now) memoryReplayStore.delete(k);
    }
    while (memoryReplayStore.size >= MAX_MEMORY_REPLAY_ENTRIES) {
      const oldestKey = memoryReplayStore.keys().next().value;
      if (oldestKey === undefined) break;
      memoryReplayStore.delete(oldestKey);
    }
  }

  memoryReplayStore.set(canonicalHash, now + ttlSeconds * 1000);
  return true;
}

export type AltchaVerificationOutcome =
  | { ok: true; canonicalHash: string }
  | { ok: false; code: 'ALTCHA_INVALID' | 'ALTCHA_REPLAY'; message: string };

export async function verifyAndConsumeAltcha(
  payload: string,
  opts: {
    clientIp?: string;
    hmacKey?: string;
    checkExpires?: boolean;
    replayStore?: AltchaReplayStore;
  } = {},
): Promise<AltchaVerificationOutcome> {
  const canonical = extractCanonicalAltchaPayload(payload);
  if (!canonical) {
    return {
      ok: false,
      code: 'ALTCHA_INVALID',
      message: 'Verification challenge solution is malformed.',
    };
  }

  const hmacKey = opts.hmacKey ?? getAltchaHmacKey();
  const isValid = await verifySolution(
    {
      algorithm: canonical.algorithm as 'SHA-256' | 'SHA-1' | 'SHA-512',
      challenge: canonical.challenge,
      salt: canonical.salt,
      signature: canonical.signature,
      number: canonical.number,
    },
    hmacKey,
    opts.checkExpires ?? true,
  );
  if (!isValid) {
    return {
      ok: false,
      code: 'ALTCHA_INVALID',
      message: 'Verification challenge solution is invalid or expired.',
    };
  }

  // Enforce IP binding if the signed challenge salt carries `ip=<hash>`
  const queryIdx = canonical.salt.indexOf('?');
  if (queryIdx !== -1 && opts.clientIp) {
    const saltParams = new URLSearchParams(canonical.salt.slice(queryIdx + 1));
    const boundIpHash = saltParams.get('ip');
    if (boundIpHash) {
      const expectedHash = hashClientIpForAltcha(normalizeClientIp(opts.clientIp), hmacKey);
      const a = Buffer.from(boundIpHash, 'utf8');
      const b = Buffer.from(expectedHash, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return {
          ok: false,
          code: 'ALTCHA_INVALID',
          message: 'Verification challenge does not match client session.',
        };
      }
    }
  }

  const isFresh = opts.replayStore
    ? await opts.replayStore.markUsed(canonical.canonicalHash, ALTCHA_REPLAY_TTL_SECONDS)
    : await markAltchaPayloadUsed(canonical.canonicalHash, ALTCHA_REPLAY_TTL_SECONDS);

  if (!isFresh) {
    return {
      ok: false,
      code: 'ALTCHA_REPLAY',
      message: 'Verification challenge solution has already been used.',
    };
  }

  return { ok: true, canonicalHash: canonical.canonicalHash };
}

export const altchaChallengeHandler: express.RequestHandler = async (req, res) => {
  try {
    const hmacKey = getAltchaHmacKey();
    const clientIpKey = getClientRateLimitKey(req);
    const challenge = await createChallenge({
      hmacKey,
      maxNumber: ALTCHA_MAX_NUMBER,
      expires: new Date(Date.now() + ALTCHA_TTL_MS),
      params: {
        ip: hashClientIpForAltcha(clientIpKey, hmacKey),
      },
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json(challenge);
  } catch (err) {
    console.error('[Security] Failed to generate ALTCHA challenge:', err);
    res.status(500).json({ error: 'ALTCHA_CHALLENGE_ERROR' });
  }
};

export const requireAltcha: express.RequestHandler = async (req, res, next) => {
  if (process.env.NODE_ENV !== 'production' && process.env.ALTCHA_DISABLED === 'true') {
    return next();
  }

  const headerPayload = req.header('X-Altcha-Payload')?.trim();
  const bodyPayload =
    req.body && typeof req.body === 'object' && typeof (req.body as Record<string, unknown>).altchaPayload === 'string'
      ? ((req.body as Record<string, unknown>).altchaPayload as string).trim()
      : '';
  const payload = headerPayload || bodyPayload;

  if (!payload) {
    return res.status(403).json({
      error: 'ALTCHA_REQUIRED',
      message: 'Verification challenge solution is required in X-Altcha-Payload header.',
    });
  }

  try {
    const outcome = await verifyAndConsumeAltcha(payload, {
      clientIp: getClientRateLimitKey(req),
    });
    if ('code' in outcome) {
      return res.status(403).json({
        error: outcome.code,
        message: outcome.message,
      });
    }
    return next();
  } catch (err) {
    console.warn('[Security] ALTCHA verification error:', err);
    return res.status(403).json({
      error: 'ALTCHA_INVALID',
      message: 'Verification challenge solution could not be verified.',
    });
  }
};

// ============================================
// Honeypot Routes & 24h IP Ban Enforcement
// ============================================

export const checkIpBlockMiddleware: express.RequestHandler = async (req, res, next) => {
  const key = getClientRateLimitKey(req);
  try {
    const state = await honeypotBlockLimiter.get(key);
    if (state && state.remainingPoints <= 0) {
      const retrySecs = Math.max(1, Math.ceil(state.msBeforeNext / 1000));
      res.setHeader('Retry-After', String(retrySecs));
      return res.status(403).json({
        error: 'IP_BLOCKED',
        message: 'Access denied.',
      });
    }
  } catch {
    // Fail open if store is unreachable
  }
  return next();
};

export function createHoneypotRouter(): express.Router {
  const router = express.Router();

  const trapHandler: express.RequestHandler = async (req, res) => {
    const key = getClientRateLimitKey(req);
    console.warn(`[Security] Honeypot triggered by ${key} on ${req.method} ${req.originalUrl}`);
    try {
      await honeypotBlockLimiter.block(key, 86_400);
    } catch (err) {
      console.warn('[Security] Failed to record honeypot block:', err);
    }
    return res.status(404).json({ error: 'Not Found' });
  };

  router.all('/api/universities/export-all', trapHandler);
  router.all('/api/v1/dump', trapHandler);

  return router;
}
