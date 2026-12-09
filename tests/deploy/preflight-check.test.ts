import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateProductionEnv } from '../../scripts/deploy/preflight-check.ts';

function createValidProdEnv(): Record<string, string> {
  return {
    NODE_ENV: 'production',
    TRUST_PROXY_HOPS: '1',
    FRONTEND_URL: 'https://collegeflow.app',
    BETTER_AUTH_URL: 'https://collegeflow.app',
    BETTER_AUTH_SECRET: 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8',
    DATABASE_URL: 'postgresql://bff_app_rw:str0ngDbPass!@pgbouncer:6432/college_major?sslmode=require',
    DATABASE_EXPLORE_URL:
      'postgresql://bff_explore_ro:str0ngRoPass!@pgbouncer:6432/college_major?sslmode=require',
    REDIS_URL: 'redis://redis:6379',
    REDIS_USERNAME: 'bff_cache',
    REDIS_PASSWORD: 'str0ngRedisPass!1234567890',
    ALTCHA_DISABLED: 'false',
    ALTCHA_HMAC_SECRET: 'z9y8x7w6v5u4t3s2r1q0p9o8n7m6l5k4j3i2',
    EMAIL_DEV_MODE: 'false',
    EMAIL_FROM: 'CollegeFlow <noreply@collegeflow.app>',
    EMAIL_HOST: 'smtp.resend.com',
    EMAIL_USER: 'resend',
    EMAIL_PASSWORD: 're_live_mock_smtp_key_value_for_test',
    GOOGLE_CLIENT_ID: '123456.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'GOCSPX-live-secret-value',
    GEMINI_API_KEY: 'AIzaSyMockDecisionKeyForTesting',
    LLM_API_KEY: 'sk-mock-llm-key-for-testing',
  };
}

test('passes a complete hardened production environment with zero warnings or failures', () => {
  const report = evaluateProductionEnv(createValidProdEnv());
  assert.equal(report.ok, true);
  assert.equal(report.failCount, 0);
  assert.equal(report.warnCount, 0);
});

test('fails on weak secrets, localhost URLs, ALTCHA disabled, and EMAIL_DEV_MODE=true', () => {
  const report = evaluateProductionEnv({
    NODE_ENV: 'development',
    TRUST_PROXY_HOPS: '0',
    FRONTEND_URL: 'http://localhost:38030',
    BETTER_AUTH_URL: 'http://127.0.0.1:38090',
    BETTER_AUTH_SECRET: 'dev-secret-change-in-production',
    DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:35432/college_major',
    ALTCHA_DISABLED: 'true',
    ALTCHA_HMAC_SECRET: 'short',
    EMAIL_DEV_MODE: 'true',
  });

  assert.equal(report.ok, false);
  const failedKeys = new Set(
    report.findings.filter((f) => f.severity === 'FAIL').map((f) => f.key),
  );
  assert.ok(failedKeys.has('NODE_ENV'));
  assert.ok(failedKeys.has('TRUST_PROXY_HOPS'));
  assert.ok(failedKeys.has('FRONTEND_URL'));
  assert.ok(failedKeys.has('BETTER_AUTH_URL'));
  assert.ok(failedKeys.has('BETTER_AUTH_SECRET'));
  assert.ok(failedKeys.has('ALTCHA_DISABLED'));
  assert.ok(failedKeys.has('ALTCHA_HMAC_SECRET'));
  assert.ok(failedKeys.has('EMAIL_DEV_MODE'));
});

test('fails on half-configured Google and Apple OAuth providers', () => {
  const env = createValidProdEnv();
  delete env.GOOGLE_CLIENT_SECRET;
  env.APPLE_CLIENT_ID = 'app.collegeflow.signin';
  env.APPLE_TEAM_ID = 'TEAM123456';

  const report = evaluateProductionEnv(env);
  assert.equal(report.ok, false);
  const failedKeys = new Set(
    report.findings.filter((f) => f.severity === 'FAIL').map((f) => f.key),
  );
  assert.ok(failedKeys.has('GOOGLE_OAUTH'));
  assert.ok(failedKeys.has('APPLE_OAUTH'));
});

test('passes with warnings when optional hardened pools and AI keys are omitted', () => {
  const env = createValidProdEnv();
  delete env.DATABASE_EXPLORE_URL;
  delete env.GEMINI_API_KEY;
  delete env.LLM_API_KEY;
  delete env.GOOGLE_CLIENT_ID;
  delete env.GOOGLE_CLIENT_SECRET;

  const report = evaluateProductionEnv(env);
  assert.equal(report.ok, true);
  assert.equal(report.failCount, 0);
  const warnKeys = new Set(
    report.findings.filter((f) => f.severity === 'WARN').map((f) => f.key),
  );
  assert.ok(warnKeys.has('DATABASE_EXPLORE_URL'));
  assert.ok(warnKeys.has('GEMINI_API_KEY'));
  assert.ok(warnKeys.has('LLM_API_KEY'));
  assert.ok(warnKeys.has('SOCIAL_OAUTH'));
});
