/**
 * @intent: Dynamic Sign in with Apple ES256 client-secret JWT signer using Node built-in crypto (ADR-007).
 * @adr-decision: ADR-007 — Generate Apple OAuth client secret dynamically from .p8 key to avoid 6-month manual rotation.
 */

import crypto from 'node:crypto';

export interface AppleSecretParams {
  clientId: string;
  teamId: string;
  keyId: string;
  privateKeyPem: string;
  /** Lifetime in seconds (Apple allows up to 15,777,000s / 6 months; default 30 days). */
  expiresInSeconds?: number;
}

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
  const now = Math.floor(Date.now() / 1000);
  const ttl = Math.min(params.expiresInSeconds ?? 30 * 24 * 60 * 60, 15_777_000);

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
 * Resolve Apple client secret from environment:
 * - Prefers dynamic signing via APPLE_TEAM_ID + APPLE_KEY_ID + APPLE_PRIVATE_KEY
 * - Falls back to static APPLE_CLIENT_SECRET if provided directly.
 */
export function resolveAppleClientSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const clientId = env.APPLE_CLIENT_ID?.trim();
  if (!clientId) return null;

  const teamId = env.APPLE_TEAM_ID?.trim();
  const keyId = env.APPLE_KEY_ID?.trim();
  const privateKey = env.APPLE_PRIVATE_KEY?.trim();

  if (teamId && keyId && privateKey) {
    try {
      return generateAppleClientSecret({
        clientId,
        teamId,
        keyId,
        privateKeyPem: privateKey,
      });
    } catch (err) {
      console.error('[Auth] Failed to sign Apple client secret from APPLE_PRIVATE_KEY:', err);
      return null;
    }
  }

  return env.APPLE_CLIENT_SECRET?.trim() || null;
}
