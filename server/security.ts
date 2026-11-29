/**
 * @intent: Centralized BFF security controls for PRD-603 Phase 1: Helmet CSP/HSTS, strict CORS, Redis-backed tiered rate limiting with IPv6 /56 normalization, LLM token/concurrency guards, self-hosted ALTCHA PoW, and scraper honeypots.
 * @adr-decision: [ADR-006] Uses dedicated `ioredis` with `enableOfflineQueue: false` + `rate-limiter-flexible` `insuranceLimiter` so Redis outages degrade gracefully to in-memory limits without hanging requests.
 * @hard-gate: Never trust raw `X-Forwarded-For` without Express `trust proxy`; normalize IPv6 to `/56` to prevent subnet rotation; fail closed on ALTCHA unless `ALTCHA_DISABLED=true`.
 */
import crypto from 'node:crypto';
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
import { encode as encodeTokens } from 'gpt-tokenizer';
import pLimit from 'p-limit';

const IS_PROD = process.env.NODE_ENV === 'production';

// ============================================
// Dedicated Security Redis Client (fail-open to memory)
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
      retryStrategy(times) {
        if (times > 5) return null;
        return Math.min(times * 500, 3000);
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

/**
 * Better Auth distributed `secondaryStorage` backed by Redis when `REDIS_URL` is configured.
 * Returns `undefined` when Redis is not configured so Better Auth uses its default storage.
 */
export function createBetterAuthSecondaryStorage():
  | {
      get: (key: string) => Promise<string | null>;
      set: (key: string, value: string, ttl?: number) => Promise<void>;
      delete: (key: string) => Promise<void>;
    }
  | undefined {
  if (!securityRedis) return undefined;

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

/**
 * Normalizes an IP address for rate-limiting keys:
 * - Strips IPv4-mapped IPv6 prefix (`::ffff:1.2.3.4` -> `1.2.3.4`)
 * - Truncates IPv6 addresses to their `/56` subnet prefix so attackers cannot bypass limits by rotating host bits.
 */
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

  // Expand IPv6 shorthand (`::`) into 8 16-bit hextets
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

  // /56 prefix = first 3 hextets (48 bits) + top 8 bits of 4th hextet
  const h0 = full[0].toString(16).padStart(4, '0');
  const h1 = full[1].toString(16).padStart(4, '0');
  const h2 = full[2].toString(16).padStart(4, '0');
  const h3Top = (full[3] & 0xff00).toString(16).padStart(4, '0');
  return `${h0}:${h1}:${h2}:${h3Top}::/56`;
}

export function getClientRateLimitKey(req: express.Request): string {
  return normalizeClientIp(req.ip || req.socket.remoteAddress);
}

// ============================================
// Helmet Security Headers (React 19 + Vite SPA)
// ============================================

export const helmetMiddleware = helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: IS_PROD ? ["'self'"] : ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      connectSrc: IS_PROD
        ? ["'self'"]
        : ["'self'", 'ws:', 'wss:', 'http://localhost:*', 'http://127.0.0.1:*'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: IS_PROD ? [] : null,
    },
  },
  hsts: IS_PROD ? { maxAge: 31_536_000, includeSubDomains: true } : false,
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
});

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
    // Allow same-origin, server-to-server, and non-browser requests with no Origin header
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
      // Fail open on unexpected limiter storage errors
      return next();
    }
  };
}

// 1. Global API rate limiter (180 req/min per IP)
const globalApiLimiterInstance = createLimiter({
  keyPrefix: 'rl:global',
  points: Number(process.env.RATE_LIMIT_GLOBAL_PER_MIN || 180),
  duration: 60,
  blockDuration: 60,
});

// 2. Public explore catalog limiter (60 req/min per IP, 5-min block on burst abuse)
const exploreCatalogLimiterInstance = createLimiter({
  keyPrefix: 'rl:explore:catalog',
  points: Number(process.env.RATE_LIMIT_EXPLORE_PER_MIN || 60),
  duration: 60,
  blockDuration: 300,
});

// 3. Public write limiter for shortlist sharing (10 req / 5 min per IP)
const exploreWriteLimiterInstance = createLimiter({
  keyPrefix: 'rl:explore:write',
  points: Number(process.env.RATE_LIMIT_SHARE_PER_5MIN || 10),
  duration: 300,
  blockDuration: 900,
});

// 4. LLM chat request limiter (15 req / 5 min per IP)
const exploreChatLimiterInstance = createLimiter({
  keyPrefix: 'rl:explore:chat',
  points: Number(process.env.RATE_LIMIT_CHAT_PER_5MIN || 15),
  duration: 300,
  blockDuration: 600,
});

// 5. LLM per-IP hourly token budget (30,000 tokens/hour per IP)
const llmIpTokenLimiterInstance = createLimiter({
  keyPrefix: 'rl:llm:tokens',
  points: Number(process.env.LLM_IP_HOURLY_TOKEN_LIMIT || 30_000),
  duration: 3600,
  blockDuration: 1800,
});

// 6. ALTCHA challenge issuance limiter (30 req/min per IP)
const altchaChallengeLimiterInstance = createLimiter({
  keyPrefix: 'rl:altcha:challenge',
  points: 30,
  duration: 60,
  blockDuration: 300,
});

// 7. Honeypot 24h IP ban store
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

// ============================================
// LLM Token Budget, Global Daily Circuit Breaker & Concurrency Cap
// ============================================

export const llmConcurrencyLimit = pLimit(
  Math.max(1, Number(process.env.LLM_MAX_CONCURRENCY || 8)),
);

const DEFAULT_DAILY_GLOBAL_TOKEN_LIMIT = 2_000_000;
const memoryDailyTokens = new Map<string, number>();

function getUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

async function consumeGlobalDailyTokens(tokens: number): Promise<{ allowed: boolean; used: number; limit: number }> {
  const limit = Math.max(
    10_000,
    Number(process.env.LLM_DAILY_GLOBAL_TOKEN_LIMIT || DEFAULT_DAILY_GLOBAL_TOKEN_LIMIT),
  );
  const dateKey = getUtcDateKey();
  const redisKey = `llm:daily_tokens:${dateKey}`;
  const client = getSecurityRedis();

  if (client) {
    try {
      const used = await client.incrby(redisKey, tokens);
      if (used === tokens) {
        await client.expire(redisKey, 90_000);
      }
      return { allowed: used <= limit, used, limit };
    } catch {
      // Fall through to in-memory counter
    }
  }

  // Prune stale dates from memory map
  for (const k of memoryDailyTokens.keys()) {
    if (k !== dateKey) memoryDailyTokens.delete(k);
  }
  const used = (memoryDailyTokens.get(dateKey) ?? 0) + tokens;
  memoryDailyTokens.set(dateKey, used);
  return { allowed: used <= limit, used, limit };
}

function estimateChatBodyTokens(body: unknown): number {
  if (!body || typeof body !== 'object') return 200;
  const record = body as { messages?: Array<{ content?: unknown }> };
  let text = '';
  if (Array.isArray(record.messages)) {
    for (const m of record.messages.slice(-20)) {
      if (typeof m?.content === 'string') {
        text += `${m.content.slice(0, 2000)}\n`;
      }
    }
  }
  const inputTokens = text ? encodeTokens(text).length : 50;
  // Reserve a conservative 600-token output allowance per turn
  return Math.max(100, inputTokens + 600);
}

export const llmTokenBudgetMiddleware: express.RequestHandler = async (req, res, next) => {
  const estimatedTokens = estimateChatBodyTokens(req.body);
  const key = getClientRateLimitKey(req);

  // 1. Per-IP hourly token budget
  try {
    await llmIpTokenLimiterInstance.consume(key, estimatedTokens);
  } catch (rej) {
    if (rej instanceof RateLimiterRes) {
      const retrySecs = Math.max(1, Math.ceil(rej.msBeforeNext / 1000));
      res.setHeader('Retry-After', String(retrySecs));
      return res.status(429).json({
        error: 'LLM_TOKEN_BUDGET_EXCEEDED',
        message: 'Hourly AI discovery token budget exceeded. Please try again later.',
        retryAfterSeconds: retrySecs,
      });
    }
  }

  // 2. Global daily token circuit-breaker
  const globalCheck = await consumeGlobalDailyTokens(estimatedTokens);
  if (!globalCheck.allowed) {
    return res.status(503).json({
      error: 'LLM_DAILY_QUOTA_EXCEEDED',
      message: 'AI discovery is temporarily at daily capacity. You can continue using standard filters.',
    });
  }

  return next();
};

// ============================================
// Self-Hosted Invisible ALTCHA PoW (altcha-lib v2)
// ============================================

const ALTCHA_HMAC_KEY =
  process.env.ALTCHA_HMAC_SECRET ||
  process.env.BETTER_AUTH_SECRET ||
  'dev-altcha-secret-change-in-production';

const ALTCHA_MAX_NUMBER = Math.max(10_000, Number(process.env.ALTCHA_MAX_NUMBER || 50_000));
const ALTCHA_TTL_MS = 5 * 60 * 1000;
const ALTCHA_REPLAY_TTL_SECONDS = 600;

const memoryReplayStore = new Map<string, number>();

async function markAltchaPayloadUsed(payloadHash: string): Promise<boolean> {
  const client = getSecurityRedis();
  if (client) {
    try {
      const result = await client.set(
        `altcha:used:${payloadHash}`,
        '1',
        'EX',
        ALTCHA_REPLAY_TTL_SECONDS,
        'NX',
      );
      return result === 'OK';
    } catch {
      // Fall through to memory store
    }
  }

  const now = Date.now();
  if (memoryReplayStore.size > 10_000) {
    for (const [k, exp] of memoryReplayStore.entries()) {
      if (exp <= now) memoryReplayStore.delete(k);
    }
  }
  const existing = memoryReplayStore.get(payloadHash);
  if (existing && existing > now) {
    return false;
  }
  memoryReplayStore.set(payloadHash, now + ALTCHA_REPLAY_TTL_SECONDS * 1000);
  return true;
}

export const altchaChallengeHandler: express.RequestHandler = async (_req, res) => {
  try {
    const challenge = await createChallenge({
      hmacKey: ALTCHA_HMAC_KEY,
      maxNumber: ALTCHA_MAX_NUMBER,
      expires: new Date(Date.now() + ALTCHA_TTL_MS),
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json(challenge);
  } catch (err) {
    console.error('[Security] Failed to generate ALTCHA challenge:', err);
    res.status(500).json({ error: 'ALTCHA_CHALLENGE_ERROR' });
  }
};

export const requireAltcha: express.RequestHandler = async (req, res, next) => {
  if (process.env.ALTCHA_DISABLED === 'true') {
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
    const isValid = await verifySolution(payload, ALTCHA_HMAC_KEY, true);
    if (!isValid) {
      return res.status(403).json({
        error: 'ALTCHA_INVALID',
        message: 'Verification challenge solution is invalid or expired.',
      });
    }

    const payloadHash = crypto.createHash('sha256').update(payload).digest('hex');
    const isFresh = await markAltchaPayloadUsed(payloadHash);
    if (!isFresh) {
      return res.status(403).json({
        error: 'ALTCHA_REPLAY',
        message: 'Verification challenge solution has already been used.',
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
