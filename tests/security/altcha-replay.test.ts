import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createChallenge } from 'altcha-lib/v1';
import {
  extractCanonicalAltchaPayload,
  getSecurityRedis,
  hashClientIpForAltcha,
  normalizeClientIp,
  validateProductionSecurityEnv,
  verifyAndConsumeAltcha,
  type AltchaReplayStore,
} from '../../server/security';

function solveLocalChallenge(salt: string, targetChallenge: string, maxNumber: number): number {
  for (let n = 0; n <= maxNumber; n += 1) {
    const digest = crypto.createHash('sha256').update(`${salt}${n}`).digest('hex');
    if (digest === targetChallenge) {
      return n;
    }
  }
  throw new Error('Failed to solve local ALTCHA test challenge within maxNumber');
}

function createMemoryReplayStore(): AltchaReplayStore {
  const seen = new Set<string>();
  return {
    async markUsed(canonicalHash: string): Promise<boolean> {
      if (seen.has(canonicalHash)) return false;
      seen.add(canonicalHash);
      return true;
    },
  };
}

async function runTests(): Promise<void> {
  const hmacKey = 'test-altcha-hmac-key-0123456789abcdef0123456789abcdef';
  const maxNumber = 1000;

  try {
    // 1. Canonical SHA-256 replay rejection across serialization variants
    {
      const clientIp = '203.0.113.10';
      const challenge = await createChallenge({
        hmacKey,
        maxNumber,
        expires: new Date(Date.now() + 60_000),
        params: {
          ip: hashClientIpForAltcha(normalizeClientIp(clientIp), hmacKey),
        },
      });
      const solvedNumber = solveLocalChallenge(challenge.salt, challenge.challenge, maxNumber);

      const payloadA = Buffer.from(
        JSON.stringify({
          algorithm: challenge.algorithm,
          challenge: challenge.challenge,
          number: solvedNumber,
          salt: challenge.salt,
          signature: challenge.signature,
        }),
        'utf8',
      ).toString('base64');

      const payloadB = Buffer.from(
        JSON.stringify(
          {
            signature: challenge.signature,
            salt: challenge.salt,
            number: solvedNumber,
            challenge: challenge.challenge,
            algorithm: challenge.algorithm,
          },
          null,
          2,
        ),
        'utf8',
      ).toString('base64');

      assert.notEqual(payloadA, payloadB, 'Raw serialized base64 payloads must differ');
      const canonA = extractCanonicalAltchaPayload(payloadA);
      const canonB = extractCanonicalAltchaPayload(payloadB);
      assert.ok(canonA && canonB);
      assert.equal(canonA.canonicalHash, canonB.canonicalHash, 'Canonical SHA-256 hashes must match');

      const replayStore = createMemoryReplayStore();
      const firstOutcome = await verifyAndConsumeAltcha(payloadA, {
        clientIp,
        hmacKey,
        replayStore,
      });
      assert.equal(firstOutcome.ok, true, 'First verification of valid ALTCHA solution must succeed');

      const replayOutcome = await verifyAndConsumeAltcha(payloadB, {
        clientIp,
        hmacKey,
        replayStore,
      });
      assert.equal(replayOutcome.ok, false, 'Reordered JSON variant must be rejected as replay');
      if ('code' in replayOutcome) {
        assert.equal(replayOutcome.code, 'ALTCHA_REPLAY');
      }
    }

    // 2. IP binding mismatch rejection & IPv6 /56 normalization
    {
      const boundIp = '203.0.113.10';
      const challenge = await createChallenge({
        hmacKey,
        maxNumber,
        expires: new Date(Date.now() + 60_000),
        params: {
          ip: hashClientIpForAltcha(normalizeClientIp(boundIp), hmacKey),
        },
      });
      const solvedNumber = solveLocalChallenge(challenge.salt, challenge.challenge, maxNumber);
      const encoded = Buffer.from(
        JSON.stringify({
          algorithm: challenge.algorithm,
          challenge: challenge.challenge,
          number: solvedNumber,
          salt: challenge.salt,
          signature: challenge.signature,
        }),
        'utf8',
      ).toString('base64');

      const mismatchOutcome = await verifyAndConsumeAltcha(encoded, {
        clientIp: '198.51.100.77',
        hmacKey,
        replayStore: createMemoryReplayStore(),
      });
      assert.equal(mismatchOutcome.ok, false, 'Challenge bound to another client IP must fail');
      if ('code' in mismatchOutcome) {
        assert.equal(mismatchOutcome.code, 'ALTCHA_INVALID');
      }

      // Same IPv6 /56 subnet must match
      const ipv6A = '2001:db8:1:200::1';
      const ipv6B = '2001:db8:1:2ff::9';
      assert.equal(normalizeClientIp(ipv6A), normalizeClientIp(ipv6B));
      const ipv6Challenge = await createChallenge({
        hmacKey,
        maxNumber,
        expires: new Date(Date.now() + 60_000),
        params: {
          ip: hashClientIpForAltcha(normalizeClientIp(ipv6A), hmacKey),
        },
      });
      const ipv6Number = solveLocalChallenge(ipv6Challenge.salt, ipv6Challenge.challenge, maxNumber);
      const ipv6Encoded = Buffer.from(
        JSON.stringify({
          algorithm: ipv6Challenge.algorithm,
          challenge: ipv6Challenge.challenge,
          number: ipv6Number,
          salt: ipv6Challenge.salt,
          signature: ipv6Challenge.signature,
        }),
        'utf8',
      ).toString('base64');
      const sameSubnetOutcome = await verifyAndConsumeAltcha(ipv6Encoded, {
        clientIp: ipv6B,
        hmacKey,
        replayStore: createMemoryReplayStore(),
      });
      assert.equal(sameSubnetOutcome.ok, true, 'Addresses inside the same IPv6 /56 must pass binding check');
    }

    // 3. Invalid HMAC key rejection
    {
      const clientIp = '203.0.113.10';
      const challenge = await createChallenge({
        hmacKey,
        maxNumber,
        expires: new Date(Date.now() + 60_000),
      });
      const solvedNumber = solveLocalChallenge(challenge.salt, challenge.challenge, maxNumber);
      const encoded = Buffer.from(
        JSON.stringify({
          algorithm: challenge.algorithm,
          challenge: challenge.challenge,
          number: solvedNumber,
          salt: challenge.salt,
          signature: challenge.signature,
        }),
        'utf8',
      ).toString('base64');

      const badKeyOutcome = await verifyAndConsumeAltcha(encoded, {
        clientIp,
        hmacKey: 'completely-different-hmac-key-99999999999999999999',
        replayStore: createMemoryReplayStore(),
      });
      assert.equal(badKeyOutcome.ok, false, 'ALTCHA verified with wrong HMAC key must fail');
      if ('code' in badKeyOutcome) {
        assert.equal(badKeyOutcome.code, 'ALTCHA_INVALID');
      }
    }

    // 4. Production secret separation checks
    {
      const sharedStrong = 'A9fK2mP7qX4zR8wN3vB6cL1jH5dG0sT2uY7eW4qZ9xM=';
      const reused = validateProductionSecurityEnv({
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: sharedStrong,
        ALTCHA_HMAC_SECRET: sharedStrong,
      });
      assert.equal(reused.ok, false, 'Identical BETTER_AUTH_SECRET and ALTCHA_HMAC_SECRET must fail');
      assert.ok(
        reused.errors.some((e) => e.toLowerCase().includes('distinct')),
        `Expected error mentioning distinct secret, got: ${reused.errors.join('; ')}`,
      );

      const altchaDisabled = validateProductionSecurityEnv({
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: 'better-auth-strong-secret-key-0123456789abcdef',
        ALTCHA_HMAC_SECRET: 'altcha-hmac-distinct-secret-key-fedcba9876543210',
        ALTCHA_DISABLED: 'true',
      });
      assert.equal(altchaDisabled.ok, false, 'ALTCHA_DISABLED=true must fail in production');

      const validProd = validateProductionSecurityEnv({
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: 'better-auth-strong-secret-key-0123456789abcdef',
        ALTCHA_HMAC_SECRET: 'altcha-hmac-distinct-secret-key-fedcba9876543210',
      });
      assert.equal(validProd.ok, true, `Expected valid prod secrets to pass, got: ${validProd.errors.join('; ')}`);
      assert.equal(validProd.errors.length, 0);
    }

    console.log('PASS tests/security/altcha-replay.test.ts');
  } finally {
    getSecurityRedis()?.disconnect();
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('FAIL tests/security/altcha-replay.test.ts:', err);
    getSecurityRedis()?.disconnect();
    process.exit(1);
  });
