/**
 * @intent Zero-dependency browser-side ALTCHA Proof-of-Work solver for invisible anti-scraping protection (PRD-603).
 * @constraint Uses Web Crypto (`crypto.subtle`) compatible with `altcha-lib` `createChallenge`/`verifySolution`; degrades gracefully to `{}` when disabled or unavailable.
 */

export interface AltchaChallenge {
  algorithm: string;
  challenge: string;
  maxnumber?: number;
  salt: string;
  signature: string;
  disabled?: boolean;
}

export interface AltchaSolution {
  algorithm: string;
  challenge: string;
  number: number;
  salt: string;
  signature: string;
  took: number;
}

const DEFAULT_MAX_NUMBER = 1_000_000;
const SUPPORTED_ALGORITHMS = new Set(['SHA-256', 'SHA-384', 'SHA-512']);

function bufferToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function encodeBase64Json(payload: AltchaSolution): string {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function solveAltchaChallenge(
  challenge: AltchaChallenge,
  signal?: AbortSignal
): Promise<AltchaSolution | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return null;
  }

  const algorithm = (challenge.algorithm || 'SHA-256').toUpperCase();
  if (!SUPPORTED_ALGORITHMS.has(algorithm)) {
    return null;
  }

  const target = challenge.challenge.toLowerCase();
  const maxNumber =
    typeof challenge.maxnumber === 'number' && challenge.maxnumber >= 0
      ? Math.min(challenge.maxnumber, DEFAULT_MAX_NUMBER)
      : DEFAULT_MAX_NUMBER;

  const encoder = new TextEncoder();
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  for (let n = 0; n <= maxNumber; n += 1) {
    if (signal?.aborted) {
      return null;
    }

    const digest = await crypto.subtle.digest(algorithm, encoder.encode(`${challenge.salt}${n}`));
    if (bufferToHex(digest) === target) {
      const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        algorithm: challenge.algorithm || 'SHA-256',
        challenge: challenge.challenge,
        number: n,
        salt: challenge.salt,
        signature: challenge.signature,
        took: Math.max(0, Math.round(finishedAt - startedAt)),
      };
    }
  }

  return null;
}

/**
 * Fetches an ALTCHA challenge from the BFF, solves it invisibly in-browser,
 * and returns `{ 'X-Altcha-Payload': base64Payload }`.
 * Returns `{}` when ALTCHA is disabled (204/404) or Web Crypto is unavailable.
 */
export async function getAltchaHeader(
  signal?: AbortSignal
): Promise<Record<string, string>> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return {};
  }

  try {
    const response = await fetch('/api/security/altcha-challenge', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });

    if (response.status === 204 || response.status === 404 || !response.ok) {
      return {};
    }

    const challenge = (await response.json()) as Partial<AltchaChallenge> | null;
    if (
      !challenge ||
      challenge.disabled ||
      typeof challenge.challenge !== 'string' ||
      typeof challenge.salt !== 'string' ||
      typeof challenge.signature !== 'string'
    ) {
      return {};
    }

    const solution = await solveAltchaChallenge(
      {
        algorithm: typeof challenge.algorithm === 'string' ? challenge.algorithm : 'SHA-256',
        challenge: challenge.challenge,
        maxnumber: challenge.maxnumber,
        salt: challenge.salt,
        signature: challenge.signature,
      },
      signal
    );

    if (!solution) {
      return {};
    }

    return {
      'X-Altcha-Payload': encodeBase64Json(solution),
    };
  } catch {
    return {};
  }
}
