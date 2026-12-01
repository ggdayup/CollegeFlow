import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';
import {
  buildPhonePlaceholderEmail,
  createAuthInstance,
  getAuthProviderCapabilities,
  isPlaceholderEmail,
  PLACEHOLDER_EMAIL_DOMAIN,
} from '../server/auth';
import { generateAppleClientSecret } from '../server/authProviders/apple';
import { createWeChatOAuthConfig, WECHAT_PROVIDER_ID } from '../server/authProviders/wechat';
import {
  createSmsProvider,
  isPhoneOtpEnabled,
  isValidPhoneE164,
  normalizePhoneE164,
} from '../server/sms';

dotenv.config({ path: '.env.local' });
dotenv.config();

async function runTests(): Promise<void> {
  // 1. Capabilities detection (empty env vs configured env)
  {
    const emptyCaps = getAuthProviderCapabilities({});
    assert.equal(emptyCaps.emailPassword, true);
    assert.equal(emptyCaps.emailOtp, true);
    assert.equal(emptyCaps.google, false);
    assert.equal(emptyCaps.apple, false);
    assert.equal(emptyCaps.facebook, false);
    assert.equal(emptyCaps.wechat.enabled, false);
    assert.equal(emptyCaps.wechat.reserved, true);
    assert.equal(emptyCaps.phoneOtp.enabled, false);
    assert.equal(emptyCaps.phoneOtp.reserved, true);

    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
    });
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

    const fullCaps = getAuthProviderCapabilities({
      GOOGLE_CLIENT_ID: 'g-id',
      GOOGLE_CLIENT_SECRET: 'g-secret',
      FACEBOOK_CLIENT_ID: 'fb-id',
      FACEBOOK_CLIENT_SECRET: 'fb-secret',
      APPLE_CLIENT_ID: 'com.collegeflow.web',
      APPLE_TEAM_ID: 'TEAM123456',
      APPLE_KEY_ID: 'KEY1234567',
      APPLE_PRIVATE_KEY: privatePem.replace(/\n/g, '\\n'),
      WECHAT_OPEN_APP_ID: 'wx123456',
      WECHAT_OPEN_APP_SECRET: 'wxsecret',
      SMS_PROVIDER: 'aliyun',
      ALIYUN_SMS_ACCESS_KEY_ID: 'ak',
      ALIYUN_SMS_ACCESS_KEY_SECRET: 'sk',
      ALIYUN_SMS_SIGN_NAME: 'CollegeFlow',
      ALIYUN_SMS_TEMPLATE_CODE: 'SMS_12345',
    });

    assert.equal(fullCaps.google, true);
    assert.equal(fullCaps.facebook, true);
    assert.equal(fullCaps.apple, true);
    assert.equal(fullCaps.wechat.enabled, true);
    assert.equal(fullCaps.phoneOtp.enabled, true);

    // 2. Cryptographic verification of generated Apple ES256 client secret JWT
    const jwt = generateAppleClientSecret({
      clientId: 'com.collegeflow.web',
      teamId: 'TEAM123456',
      keyId: 'KEY1234567',
      privateKeyPem: privatePem.replace(/\n/g, '\\n'),
      expiresInSeconds: 3600,
    });
    const parts = jwt.split('.');
    assert.equal(parts.length, 3, 'Apple client secret must be a 3-part JWT');
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    assert.equal(header.alg, 'ES256');
    assert.equal(header.kid, 'KEY1234567');
    assert.equal(payload.iss, 'TEAM123456');
    assert.equal(payload.aud, 'https://appleid.apple.com');
    assert.equal(payload.sub, 'com.collegeflow.web');

    const verified = crypto.verify(
      'sha256',
      Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8'),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(parts[2], 'base64url'),
    );
    assert.equal(verified, true, 'Apple ES256 JWT signature must verify against public key');
  }

  // 3. Placeholder email & phone E.164 normalization helpers
  {
    assert.equal(isPlaceholderEmail(null), true);
    assert.equal(isPlaceholderEmail(''), true);
    assert.equal(isPlaceholderEmail(`wx_abc123@${PLACEHOLDER_EMAIL_DOMAIN}`), true);
    assert.equal(isPlaceholderEmail('student@gmail.com'), false);

    const phoneEmail = buildPhonePlaceholderEmail('13800138000');
    assert.equal(isPlaceholderEmail(phoneEmail), true);
    assert.equal(phoneEmail, buildPhonePlaceholderEmail('+8613800138000'));

    assert.equal(normalizePhoneE164('138 0013 8000'), '+8613800138000');
    assert.equal(normalizePhoneE164('+1 (415) 555-0199'), '+14155550199');
    assert.equal(isValidPhoneE164('13800138000'), true);
    assert.equal(isValidPhoneE164('+14155550199'), true);
    assert.equal(isValidPhoneE164('invalid-phone'), false);

    assert.equal(isPhoneOtpEnabled({ SMS_DEV_ENABLE: 'true' }), true);
    assert.equal(createSmsProvider({}).name, 'console');
  }

  // 4. WeChat Phase 2 OAuth adapter config
  {
    assert.equal(createWeChatOAuthConfig(PLACEHOLDER_EMAIL_DOMAIN, {}), null);
    const wxConfig = createWeChatOAuthConfig(PLACEHOLDER_EMAIL_DOMAIN, {
      WECHAT_OPEN_APP_ID: 'wx_test_app',
      WECHAT_OPEN_APP_SECRET: 'wx_test_secret',
    });
    assert.ok(wxConfig);
    assert.equal(wxConfig.providerId, WECHAT_PROVIDER_ID);
    assert.deepEqual(wxConfig.scopes, ['snsapi_login']);
    assert.equal(wxConfig.authorizationUrl, 'https://open.weixin.qq.com/connect/qrconnect');
  }

  // 5. End-to-end Email OTP sign-in against Better Auth + PostgreSQL
  if (process.env.DATABASE_URL) {
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    const testEmail = `otp-test-${crypto.randomBytes(6).toString('hex')}@example.com`;
    const baseUrl = 'http://localhost:38090';

    try {
      const { auth } = createAuthInstance({
        pool,
        env: {
          ...process.env,
          EMAIL_DEV_MODE: 'true',
          BETTER_AUTH_URL: baseUrl,
          FRONTEND_URL: 'http://localhost:38030',
        },
        isProd: false,
      });

      const sendRes = await auth.handler(
        new Request(`${baseUrl}/api/auth/email-otp/send-verification-otp`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: baseUrl,
          },
          body: JSON.stringify({ email: testEmail, type: 'sign-in' }),
        }),
      );
      assert.equal(sendRes.status, 200, `Expected 200 from send-verification-otp, got ${sendRes.status}`);

      // Read generated OTP directly from Better Auth verification table
      const verRes = await pool.query<{ value: string }>(
        `SELECT value FROM verification WHERE identifier = $1 ORDER BY "createdAt" DESC LIMIT 1`,
        [`sign-in-otp-${testEmail}`],
      );
      assert.ok(verRes.rows.length > 0, 'Expected OTP record in verification table');
      const rawVal = verRes.rows[0].value;
      const otpCode = rawVal.split(':')[0];
      assert.match(otpCode, /^\d{6}$/, `Expected 6-digit OTP code, got ${otpCode}`);

      const signInRes = await auth.handler(
        new Request(`${baseUrl}/api/auth/sign-in/email-otp`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: baseUrl,
          },
          body: JSON.stringify({ email: testEmail, otp: otpCode }),
        }),
      );
      assert.equal(signInRes.status, 200, `Expected 200 from sign-in/email-otp, got ${signInRes.status}`);
      const cookies = signInRes.headers.getSetCookie?.() || [];
      assert.ok(cookies.length > 0, 'Expected Set-Cookie session header after Email OTP sign-in');

      const userRes = await pool.query<{ id: string; emailVerified: boolean }>(
        `SELECT id, "emailVerified" FROM "User" WHERE email = $1`,
        [testEmail],
      );
      assert.equal(userRes.rows.length, 1, 'Expected new User created on Email OTP sign-in');
      assert.equal(userRes.rows[0].emailVerified, true, 'Email OTP sign-in should mark emailVerified=true');
    } finally {
      // Cleanup test data
      await pool.query(`DELETE FROM "User" WHERE email = $1`, [testEmail]).catch(() => {});
      await pool.query(`DELETE FROM verification WHERE identifier LIKE $1`, [`%${testEmail}%`]).catch(() => {});
      await pool.end();
    }
  }

  console.log('PASS auth-multichannel.test.ts');
}

runTests().catch((err) => {
  console.error('FAIL auth-multichannel.test.ts:', err);
  process.exit(1);
});
