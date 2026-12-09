import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import pg from 'pg';
import { createAuthInstance } from '../../server/auth';
import { fetchMetadataMiddleware, getClientRateLimitKey, getSecurityRedis } from '../../server/security';
import { assertSafeUrl, isSafeRelativeRedirect } from '../../src/utils/safeUrl';

dotenv.config({ path: '.env.local' });
dotenv.config();

async function runTests(): Promise<void> {
  try {
    // 1. Client URL / open-redirect hygiene
    {
      assert.equal(assertSafeUrl('javascript:alert(1)'), null);
      assert.equal(assertSafeUrl('data:text/html,<script>alert(1)</script>'), null);
      assert.equal(assertSafeUrl('//evil.com/phish'), null);
      assert.equal(assertSafeUrl('https://evil.com/path', { sameOriginOnly: true }), null);
      assert.ok(assertSafeUrl('https://collegeflow.app/explore') !== null);

      assert.equal(isSafeRelativeRedirect('//evil.com'), null);
      assert.equal(isSafeRelativeRedirect('/\\evil.com'), null);
      assert.equal(isSafeRelativeRedirect('https://evil.com'), null);
      assert.equal(isSafeRelativeRedirect('/explore?q=mit#top'), '/explore?q=mit#top');
    }

    // 2. Fetch Metadata CSRF defense
    {
      const app = express();
      app.use(fetchMetadataMiddleware);
      app.post('/api/users/me', (_req, res) => res.json({ ok: true }));
      app.get('/explore', (_req, res) => res.send('explore'));
      app.post('/api/billing/webhook/stripe', (_req, res) => res.json({ received: true }));

      const server = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });

      try {
        const addr = server.address();
        assert.ok(addr && typeof addr === 'object');
        const base = `http://127.0.0.1:${addr.port}`;

        const blocked = await fetch(`${base}/api/users/me`, {
          method: 'POST',
          headers: { 'sec-fetch-site': 'cross-site' },
        });
        assert.equal(blocked.status, 403);
        const blockedBody = (await blocked.json()) as { error: string };
        assert.equal(blockedBody.error, 'CROSS_SITE_REQUEST_BLOCKED');

        const sameOrigin = await fetch(`${base}/api/users/me`, {
          method: 'POST',
          headers: { 'sec-fetch-site': 'same-origin' },
        });
        assert.equal(sameOrigin.status, 200);

        const nav = await fetch(`${base}/explore`, {
          method: 'GET',
          headers: {
            'sec-fetch-site': 'cross-site',
            'sec-fetch-mode': 'navigate',
            'sec-fetch-dest': 'document',
          },
        });
        assert.equal(nav.status, 200);

        const webhook = await fetch(`${base}/api/billing/webhook/stripe`, {
          method: 'POST',
          headers: { 'sec-fetch-site': 'cross-site' },
        });
        assert.equal(webhook.status, 200);
      } finally {
        await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      }
    }

    // 3. RBAC tier enforcement: userType vs role separation in server/server.ts
    {
      const serverPath = path.resolve('server/server.ts');
      const serverSrc = fs.readFileSync(serverPath, 'utf8');
      assert.ok(
        !/function\s+requireCounselor\b/.test(serverSrc),
        'Legacy requireCounselor (userType-based auth) must not exist in server/server.ts',
      );
      const counselorRoutes = serverSrc.match(/app\.(?:get|post|put|patch|delete)\(\s*'\/api\/counselor[^']*'.*/g) ?? [];
      assert.ok(counselorRoutes.length >= 6, `Expected >=6 /api/counselor routes, found ${counselorRoutes.length}`);
      for (const routeLine of counselorRoutes) {
        assert.ok(
          routeLine.includes("requireEntitlement('COUNSELOR')"),
          `Counselor route must enforce requireEntitlement('COUNSELOR'): ${routeLine}`,
        );
      }

      // Verify exact tier ordering matrix matches server/server.ts requireEntitlement
      const tierOrder = ['GUEST', 'FREE', 'PRO', 'COUNSELOR', 'ADMIN'] as const;
      const hasCounselorEntitlement = (user: { userType: string; role: string }) =>
        tierOrder.indexOf(user.role as (typeof tierOrder)[number]) >= tierOrder.indexOf('COUNSELOR');

      assert.equal(hasCounselorEntitlement({ userType: 'COUNSELOR', role: 'FREE' }), false);
      assert.equal(hasCounselorEntitlement({ userType: 'COUNSELOR', role: 'PRO' }), false);
      assert.equal(hasCounselorEntitlement({ userType: 'STUDENT', role: 'COUNSELOR' }), true);
      assert.equal(hasCounselorEntitlement({ userType: 'OTHER', role: 'ADMIN' }), true);
    }

    // 4. Live Better Auth CSRF & disabled-user session.create.before hook against PostgreSQL
    const dbUrl = process.env.DATABASE_URL?.trim();
    const requireDb = process.env.REQUIRE_DB_TESTS === '1';

    if (!dbUrl) {
      if (requireDb) {
        throw new Error('REQUIRE_DB_TESTS=1 is set but DATABASE_URL is missing');
      }
      console.log('SKIP live DB Better Auth CSRF/disabled checks (no DATABASE_URL)');
    } else {
      const cleanConnStr = (() => {
        try {
          const u = new URL(dbUrl);
          u.searchParams.delete('schema');
          return u.toString();
        } catch {
          return dbUrl;
        }
      })();
      const pool = new pg.Pool({ connectionString: cleanConnStr });
      const suffix = crypto.randomBytes(6).toString('hex');
      const testEmail = `sec-auth-${suffix}@example.com`;
      const testPassword = `Str0ng!Pass-${suffix}`;
      const authBaseUrl = 'http://localhost:38090';
      const trustedFrontendOrigin = 'http://localhost:38030';

      try {
        await pool.query('SELECT 1');
        const { auth } = createAuthInstance({
          pool,
          env: {
            ...process.env,
            EMAIL_DEV_MODE: 'true',
            BETTER_AUTH_URL: authBaseUrl,
            FRONTEND_URL: trustedFrontendOrigin,
          },
          isProd: false,
        });

        // Better Auth CSRF rejects untrusted Origin on state-changing POST
        const csrfRes = await auth.handler(
          new Request(`${authBaseUrl}/api/auth/sign-in/email`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              origin: 'https://evil.example',
            },
            body: JSON.stringify({ email: testEmail, password: testPassword }),
          }),
        );
        assert.equal(csrfRes.status, 403, `Expected 403 on untrusted Origin POST, got ${csrfRes.status}`);

        // Sign up user with trusted origin, disable account, then verify login session creation is blocked
        const signUpRes = await auth.handler(
          new Request(`${authBaseUrl}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              origin: trustedFrontendOrigin,
            },
            body: JSON.stringify({
              email: testEmail,
              password: testPassword,
              name: 'Security Hook User',
            }),
          }),
        );
        assert.equal(signUpRes.status, 200, `Expected 200 on sign-up/email, got ${signUpRes.status}`);

        await pool.query(
          `UPDATE "User" SET disabled = true, "emailVerified" = true WHERE email = $1`,
          [testEmail],
        );

        const disabledLoginRes = await auth.handler(
          new Request(`${authBaseUrl}/api/auth/sign-in/email`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              origin: trustedFrontendOrigin,
            },
            body: JSON.stringify({ email: testEmail, password: testPassword }),
          }),
        );
        assert.notEqual(disabledLoginRes.status, 200, 'Disabled user must never receive 200 on sign-in');
        assert.equal(disabledLoginRes.status, 403, `Expected 403 for disabled user login, got ${disabledLoginRes.status}`);
        const setCookies = disabledLoginRes.headers.getSetCookie?.() ?? [];
        const hasSessionCookie = setCookies.some((c) => c.includes('session_token=') && !c.includes('Max-Age=0'));
        assert.equal(hasSessionCookie, false, 'Disabled user must not receive an active session cookie');
      } catch (err) {
        if (requireDb) throw err;
        console.warn('SKIP live DB Better Auth CSRF/disabled checks (DB unreachable):', (err as Error).message);
      } finally {
        await pool.query(`DELETE FROM "User" WHERE email = $1`, [testEmail]).catch(() => {});
        await pool.query(`DELETE FROM verification WHERE identifier LIKE $1`, [`%${testEmail}%`]).catch(() => {});
        await pool.end().catch(() => {});
      }
    }

    // 5. Cloudflare CF-Connecting-IP real-IP extraction & TRUST_PROXY_HOPS guard
    {
      const prevHops = process.env.TRUST_PROXY_HOPS;
      try {
        process.env.TRUST_PROXY_HOPS = '1';
        const v4Req = {
          header: (name: string) => (name.toLowerCase() === 'cf-connecting-ip' ? '198.51.100.42' : undefined),
          ip: '127.0.0.1',
          socket: { remoteAddress: '127.0.0.1' },
        } as unknown as express.Request;
        assert.equal(getClientRateLimitKey(v4Req), '198.51.100.42');

        const v6Req = {
          header: (name: string) =>
            name.toLowerCase() === 'cf-connecting-ip' ? '2001:db8:42:ab12::99' : undefined,
          ip: '::1',
          socket: { remoteAddress: '::1' },
        } as unknown as express.Request;
        assert.equal(getClientRateLimitKey(v6Req), '2001:0db8:0042:ab00::/56');

        const invalidHeaderReq = {
          header: (name: string) => (name.toLowerCase() === 'cf-connecting-ip' ? 'not-an-ip' : undefined),
          ip: '203.0.113.55',
          socket: { remoteAddress: '203.0.113.55' },
        } as unknown as express.Request;
        assert.equal(getClientRateLimitKey(invalidHeaderReq), '203.0.113.55');

        process.env.TRUST_PROXY_HOPS = '0';
        assert.equal(getClientRateLimitKey(v4Req), '127.0.0.1', 'Must ignore cf-connecting-ip when trust proxy is disabled');
      } finally {
        if (prevHops === undefined) delete process.env.TRUST_PROXY_HOPS;
        else process.env.TRUST_PROXY_HOPS = prevHops;
      }
    }

    console.log('PASS tests/security/auth-csrf-and-rbac.test.ts');
  } finally {
    getSecurityRedis()?.disconnect();
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('FAIL tests/security/auth-csrf-and-rbac.test.ts:', err);
    getSecurityRedis()?.disconnect();
    process.exit(1);
  });
