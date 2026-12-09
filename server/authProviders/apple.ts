/**
 * @intent: Dynamic Sign in with Apple ES256 client-secret JWT signer with automatic refresh before 30-day expiry (ADR-007).
 * @adr-decision: ADR-007 — Generate Apple OAuth client secret dynamically from .p8 key and refresh in-memory before expiry to prevent outages on long-lived servers.
 */

import crypto from 'node:crypto';

export interface AppleSecretParams {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKeyPem: string;
  /** Lifetime in seconds (Apple allows up to 15,777,000s / 6 months; default 30 days). */
  expiresInSeconds?: number;
  /** Optional clock override for deterministic testing. */
  nowMs?: number;
}

const DEFAULT_APPLE_JWT_TTL_SECONDS = 30 * 24 * 60 * 60;
const DEFAULT_REFRESH_WINDOW_SECONDS = 24 * 60 * 60;

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Normalize single-line PEM strings from .env files where newlines are escaped as `\n`.
 */
export function normalizePemKey(rawKey: string): string {
  return rawKey.replace(/\\n/g, '\n').trim();
}

/**
 * Sign an ES256 JWT client secret for Sign in with Apple.
 */
export function generateAppleClientSecret(params: AppleSecretParams): string {
  const now = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const ttl = Math.min(params.expiresInSeconds ?? DEFAULT_APPLE_JWT_TTL_SECONDS, 15_777_000);

  const header = base64UrlEncode(
    JSON.stringify({
      alg: 'ES256',
      kid: params.keyId,
      typ: 'JWT',
    }),
  );

  const payload = base64UrlEncode(
    JSON.stringify({
      iss: params.teamId,
      iat: now,
      exp: now + ttl,
      aud: 'https://appleid.apple.com',
      sub: params.clientId,
    }),
  );

  const signingInput = `${header}.${payload}`;
  const key = normalizePemKey(params.privateKeyPem);

  // IEEE P1363 format produces the raw 64-byte (r || s) signature required by JWS ES256.
  const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key,
    dsaEncoding: 'ieee-p1363',
  });

  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/**
 * Fast capability check without signing an ECDSA JWT on every `/api/auth/providers` request.
 */
export function isAppleAuthConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const clientId = env.APPLE_CLIENT_ID?.trim();
  if (!clientId) return false;

  const hasDynamicKey = Boolean(
    env.APPLE_TEAM_ID?.trim() && env.APPLE_KEY_ID?.trim() && env.APPLE_PRIVATE_KEY?.trim(),
  );
  if (hasDynamicKey) {
    try {
      const normalized = normalizePemKey(env.APPLE_PRIVATE_KEY!);
      crypto.createPrivateKey(normalized);
      return true;
    } catch {
      return false;
    }
  }

  return Boolean(env.APPLE_CLIENT_SECRET?.trim());
}

export interface AppleClientSecretManager {
  readonly isDynamic: boolean;
  getSecret: () => string | null;
  getExpiresAtMs: () => number | null;
}

/**
 * Caches and automatically rotates dynamic ES256 Apple client secrets before their 30-day expiry.
 */
export function createAppleClientSecretManager(
  env: NodeJS.ProcessEnv = process.env,
  opts: {
    ttlSeconds?: number;
    refreshBeforeExpirySeconds?: number;
    nowMs?: () => number;
  } = {},
): AppleClientSecretManager {
  const clientId = env.APPLE_CLIENT_ID?.trim() || '';
  const teamId = env.APPLE_TEAM_ID?.trim() || '';
  const keyId = env.APPLE_KEY_ID?.trim() || '';
  const privateKey = env.APPLE_PRIVATE_KEY?.trim() || '';
  const staticSecret = env.APPLE_CLIENT_SECRET?.trim() || null;
  const nowFn = opts.nowMs ?? (() => Date.now());
  const ttlSeconds = Math.min(opts.ttlSeconds ?? DEFAULT_APPLE_JWT_TTL_SECONDS, 15_777_000);
  const refreshWindowMs = Math.max(
    1_000,
    Math.min(opts.refreshBeforeExpirySeconds ?? DEFAULT_REFRESH_WINDOW_SECONDS, ttlSeconds / 2) * 1000,
  );

  const isDynamic = Boolean(clientId && teamId && keyId && privateKey);
  let cachedSecret: string | null = null;
  let expiresAtMs: number | null = null;

  return {
    isDynamic,
    getExpiresAtMs: () => expiresAtMs,
    getSecret: () => {
      if (!clientId) return null;
      if (!isDynamic) return staticSecret;

      const currentMs = nowFn();
      if (cachedSecret && expiresAtMs !== null && currentMs < expiresAtMs - refreshWindowMs) {
        return cachedSecret;
      }

      try {
        const fresh = generateAppleClientSecret({
          clientId,
          teamId,
          keyId,
          privateKeyPem: privateKey,
          expiresInSeconds: ttlSeconds,
          nowMs: currentMs,
        });
        cachedSecret = fresh;
        expiresAtMs = currentMs + ttlSeconds * 1000;
        return fresh;
      } catch (err) {
        console.error('[Auth] Failed to sign Apple client secret from APPLE_PRIVATE_KEY:', err);
        return cachedSecret;
      }
    },
  };
}

/**
 * Resolve Apple client secret from environment (one-shot helper).
 */
export function resolveAppleClientSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  return createAppleClientSecretManager(env).getSecret();
}
