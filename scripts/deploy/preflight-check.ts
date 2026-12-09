/**
 * @intent: Host-agnostic production environment validator enforcing PRD-603, ADR-007, and runtime readiness before deployment.
 * @adr-decision: [ADR-007] [PRD-603] Reject weak secrets, dev auth/email fallbacks, localhost URLs, and half-configured OAuth providers without printing secret values.
 * @hard-gate: Never log raw secret values; exit non-zero when any `FAIL` check triggers.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

export type CheckSeverity = 'PASS' | 'WARN' | 'FAIL';

export interface PreflightFinding {
  key: string;
  severity: CheckSeverity;
  message: string;
}

export interface PreflightReport {
  findings: PreflightFinding[];
  passCount: number;
  warnCount: number;
  failCount: number;
  ok: boolean;
}

const PLACEHOLDER_PATTERNS = [
  'replace-with',
  'change-me',
  'change_me',
  'dev-secret',
  'example.com',
  'collegeflow.local',
  'your-',
  '<generate',
  'dummy',
];

function isBlank(value: string | undefined): boolean {
  return !value || value.trim().length === 0;
}

function hasPlaceholder(value: string | undefined): boolean {
  if (!value) return false;
  const lower = value.trim().toLowerCase();
  return PLACEHOLDER_PATTERNS.some((pat) => lower.includes(pat));
}

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.local')
  );
}

function validateStrongSecret(
  env: Record<string, string | undefined>,
  key: string,
  minLength = 32,
): PreflightFinding {
  const raw = env[key]?.trim() ?? '';
  if (!raw) {
    return { key, severity: 'FAIL', message: `${key} is missing or empty.` };
  }
  if (hasPlaceholder(raw)) {
    return { key, severity: 'FAIL', message: `${key} still contains a placeholder/default value.` };
  }
  if (raw.length < minLength) {
    return {
      key,
      severity: 'FAIL',
      message: `${key} must be at least ${minLength} characters (got ${raw.length}).`,
    };
  }
  return { key, severity: 'PASS', message: `${key} is set with sufficient entropy length.` };
}

function validateHttpsOrigin(env: Record<string, string | undefined>, key: string): PreflightFinding {
  const raw = env[key]?.trim() ?? '';
  if (!raw) {
    return { key, severity: 'FAIL', message: `${key} is missing.` };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { key, severity: 'FAIL', message: `${key} is not a valid URL.` };
  }
  if (parsed.protocol !== 'https:') {
    return {
      key,
      severity: 'FAIL',
      message: `${key} must use https:// in production (got ${parsed.protocol}).`,
    };
  }
  if (isLocalHostname(parsed.hostname)) {
    return {
      key,
      severity: 'FAIL',
      message: `${key} must not point to a local host (${parsed.hostname}).`,
    };
  }
  if (hasPlaceholder(parsed.hostname)) {
    return {
      key,
      severity: 'FAIL',
      message: `${key} still points to a placeholder domain (${parsed.hostname}).`,
    };
  }
  return { key, severity: 'PASS', message: `${key} targets HTTPS origin ${parsed.origin}.` };
}

export function evaluateProductionEnv(
  env: Record<string, string | undefined>,
): PreflightReport {
  const findings: PreflightFinding[] = [];

  // 1. NODE_ENV
  const nodeEnv = env.NODE_ENV?.trim();
  if (nodeEnv !== 'production') {
    findings.push({
      key: 'NODE_ENV',
      severity: 'FAIL',
      message: `NODE_ENV must be "production" (got ${nodeEnv || 'unset'}).`,
    });
  } else {
    findings.push({ key: 'NODE_ENV', severity: 'PASS', message: 'NODE_ENV is "production".' });
  }

  // 2. TRUST_PROXY_HOPS
  const hopsRaw = env.TRUST_PROXY_HOPS?.trim();
  const hops = hopsRaw ? Number(hopsRaw) : 1;
  if (!Number.isInteger(hops) || hops < 1) {
    findings.push({
      key: 'TRUST_PROXY_HOPS',
      severity: 'FAIL',
      message: `TRUST_PROXY_HOPS must be a positive integer >= 1 (got ${hopsRaw || 'unset'}).`,
    });
  } else {
    findings.push({
      key: 'TRUST_PROXY_HOPS',
      severity: 'PASS',
      message: `TRUST_PROXY_HOPS is ${hops}.`,
    });
  }

  // 3. Public origins & Better Auth secret
  findings.push(validateHttpsOrigin(env, 'FRONTEND_URL'));
  findings.push(validateHttpsOrigin(env, 'BETTER_AUTH_URL'));
  findings.push(validateStrongSecret(env, 'BETTER_AUTH_SECRET'));

  // 4. Database & Redis
  const dbUrl = env.DATABASE_URL?.trim() ?? '';
  if (!dbUrl) {
    findings.push({ key: 'DATABASE_URL', severity: 'FAIL', message: 'DATABASE_URL is missing.' });
  } else {
    try {
      const parsedDb = new URL(dbUrl);
      if (hasPlaceholder(dbUrl)) {
        findings.push({
          key: 'DATABASE_URL',
          severity: 'FAIL',
          message: 'DATABASE_URL contains a placeholder password or host.',
        });
      } else if (parsedDb.username === 'postgres') {
        findings.push({
          key: 'DATABASE_URL',
          severity: 'WARN',
          message:
            'DATABASE_URL connects as superuser "postgres"; prefer least-privilege "bff_app_rw" (PRD-603).',
        });
      } else {
        findings.push({
          key: 'DATABASE_URL',
          severity: 'PASS',
          message: `DATABASE_URL configured for role "${parsedDb.username || 'unknown'}".`,
        });
      }
    } catch {
      findings.push({
        key: 'DATABASE_URL',
        severity: 'FAIL',
        message: 'DATABASE_URL is not a valid connection URI.',
      });
    }
  }

  const exploreDbUrl = env.DATABASE_EXPLORE_URL?.trim() ?? '';
  if (!exploreDbUrl) {
    findings.push({
      key: 'DATABASE_EXPLORE_URL',
      severity: 'WARN',
      message:
        'DATABASE_EXPLORE_URL is unset; /api/explore/* will share DATABASE_URL instead of dedicated read-only bff_explore_ro.',
    });
  } else if (hasPlaceholder(exploreDbUrl)) {
    findings.push({
      key: 'DATABASE_EXPLORE_URL',
      severity: 'FAIL',
      message: 'DATABASE_EXPLORE_URL contains a placeholder password or host.',
    });
  } else {
    findings.push({
      key: 'DATABASE_EXPLORE_URL',
      severity: 'PASS',
      message: 'DATABASE_EXPLORE_URL is configured for isolated /api/explore/* reads.',
    });
  }

  const redisUrl = env.REDIS_URL?.trim() ?? '';
  if (!redisUrl) {
    findings.push({
      key: 'REDIS_URL',
      severity: 'WARN',
      message: 'REDIS_URL is unset; rate limits and sessions fall back to in-memory storage.',
    });
  } else if (isBlank(env.REDIS_PASSWORD)) {
    findings.push({
      key: 'REDIS_PASSWORD',
      severity: 'WARN',
      message: 'REDIS_PASSWORD is empty; ensure Redis ACL authentication is enabled in production.',
    });
  } else if (hasPlaceholder(env.REDIS_PASSWORD)) {
    findings.push({
      key: 'REDIS_PASSWORD',
      severity: 'FAIL',
      message: 'REDIS_PASSWORD contains a placeholder value.',
    });
  } else {
    findings.push({ key: 'REDIS_URL', severity: 'PASS', message: 'Redis URL and password are set.' });
  }

  // 5. ALTCHA & internal secrets
  const altchaDisabled = (env.ALTCHA_DISABLED ?? '').trim().toLowerCase();
  if (altchaDisabled === 'true' || altchaDisabled === '1') {
    findings.push({
      key: 'ALTCHA_DISABLED',
      severity: 'FAIL',
      message: 'ALTCHA_DISABLED must be "false" (or unset) in production.',
    });
  } else {
    findings.push({
      key: 'ALTCHA_DISABLED',
      severity: 'PASS',
      message: 'ALTCHA PoW protection is enabled.',
    });
  }
  findings.push(validateStrongSecret(env, 'ALTCHA_HMAC_SECRET'));
  if (
    !isBlank(env.BETTER_AUTH_SECRET) &&
    !isBlank(env.ALTCHA_HMAC_SECRET) &&
    env.BETTER_AUTH_SECRET!.trim() === env.ALTCHA_HMAC_SECRET!.trim()
  ) {
    findings.push({
      key: 'ALTCHA_HMAC_SECRET',
      severity: 'FAIL',
      message: 'ALTCHA_HMAC_SECRET must be cryptographically distinct from BETTER_AUTH_SECRET.',
    });
  }

  if (!isBlank(env.INTERNAL_FASTAPI_SECRET)) {
    findings.push(validateStrongSecret(env, 'INTERNAL_FASTAPI_SECRET', 16));
  }

  // 6. Transactional Email (ADR-007)
  const emailDevMode = (env.EMAIL_DEV_MODE ?? '').trim().toLowerCase();
  if (emailDevMode !== 'false') {
    findings.push({
      key: 'EMAIL_DEV_MODE',
      severity: 'FAIL',
      message: `EMAIL_DEV_MODE must be "false" in production so Email OTP and verification links actually send (got ${env.EMAIL_DEV_MODE || 'unset'}).`,
    });
  } else {
    const emailFrom = env.EMAIL_FROM?.trim() ?? '';
    const missingEmailFields = ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASSWORD'].filter((k) =>
      isBlank(env[k]),
    );
    if (missingEmailFields.length > 0) {
      findings.push({
        key: 'EMAIL_SMTP',
        severity: 'FAIL',
        message: `EMAIL_DEV_MODE=false requires ${missingEmailFields.join(', ')}.`,
      });
    } else if (!emailFrom || hasPlaceholder(emailFrom)) {
      findings.push({
        key: 'EMAIL_FROM',
        severity: 'FAIL',
        message: 'EMAIL_FROM must use a real sender domain (not placeholder or .local).',
      });
    } else {
      findings.push({
        key: 'EMAIL_SMTP',
        severity: 'PASS',
        message: `Transactional SMTP configured via ${env.EMAIL_HOST}.`,
      });
    }
  }

  // 7. Social OAuth partial-config guards (ADR-007)
  let configuredSocialCount = 0;

  const hasGoogleId = !isBlank(env.GOOGLE_CLIENT_ID);
  const hasGoogleSecret = !isBlank(env.GOOGLE_CLIENT_SECRET);
  if (hasGoogleId !== hasGoogleSecret) {
    findings.push({
      key: 'GOOGLE_OAUTH',
      severity: 'FAIL',
      message: 'Partial Google OAuth config: both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required.',
    });
  } else if (hasGoogleId && hasGoogleSecret) {
    configuredSocialCount += 1;
    findings.push({ key: 'GOOGLE_OAUTH', severity: 'PASS', message: 'Google OAuth is configured.' });
  }

  const hasFbId = !isBlank(env.FACEBOOK_CLIENT_ID);
  const hasFbSecret = !isBlank(env.FACEBOOK_CLIENT_SECRET);
  if (hasFbId !== hasFbSecret) {
    findings.push({
      key: 'FACEBOOK_OAUTH',
      severity: 'FAIL',
      message:
        'Partial Facebook OAuth config: both FACEBOOK_CLIENT_ID and FACEBOOK_CLIENT_SECRET are required.',
    });
  } else if (hasFbId && hasFbSecret) {
    configuredSocialCount += 1;
    findings.push({
      key: 'FACEBOOK_OAUTH',
      severity: 'PASS',
      message: 'Facebook OAuth is configured.',
    });
  }

  const appleKeys = ['APPLE_CLIENT_ID', 'APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY'] as const;
  const appleSetCount = appleKeys.filter((k) => !isBlank(env[k])).length;
  if (appleSetCount > 0 && appleSetCount < appleKeys.length) {
    const missingApple = appleKeys.filter((k) => isBlank(env[k]));
    findings.push({
      key: 'APPLE_OAUTH',
      severity: 'FAIL',
      message: `Partial Apple OAuth config: missing ${missingApple.join(', ')}.`,
    });
  } else if (appleSetCount === appleKeys.length) {
    configuredSocialCount += 1;
    findings.push({ key: 'APPLE_OAUTH', severity: 'PASS', message: 'Apple Sign-In is configured.' });
  }

  if (configuredSocialCount === 0) {
    findings.push({
      key: 'SOCIAL_OAUTH',
      severity: 'WARN',
      message:
        'No social OAuth providers configured; login will offer Email OTP and Email+Password only.',
    });
  }

  // 8. AI & Decision 1 readiness
  if (isBlank(env.GEMINI_API_KEY)) {
    findings.push({
      key: 'GEMINI_API_KEY',
      severity: 'WARN',
      message: 'GEMINI_API_KEY is unset; Decision 1 NLU will fail open to deterministic rules.',
    });
  } else {
    findings.push({
      key: 'GEMINI_API_KEY',
      severity: 'PASS',
      message: 'GEMINI_API_KEY is set for Decision 1 NLU.',
    });
  }

  if (isBlank(env.LLM_API_KEY)) {
    findings.push({
      key: 'LLM_API_KEY',
      severity: 'WARN',
      message: 'LLM_API_KEY is unset; conversational chat will use guided fallback responses only.',
    });
  } else {
    findings.push({
      key: 'LLM_API_KEY',
      severity: 'PASS',
      message: `LLM_API_KEY is set (${env.LLM_MODEL || 'default model'}).`,
    });
  }

  const passCount = findings.filter((f) => f.severity === 'PASS').length;
  const warnCount = findings.filter((f) => f.severity === 'WARN').length;
  const failCount = findings.filter((f) => f.severity === 'FAIL').length;

  return {
    findings,
    passCount,
    warnCount,
    failCount,
    ok: failCount === 0,
  };
}

function parseArgs(argv: string[]): { envFile?: string; live: boolean } {
  let envFile: string | undefined;
  let live = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--env-file' && argv[i + 1]) {
      envFile = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--env-file=')) {
      envFile = arg.slice('--env-file='.length);
    } else if (arg === '--live') {
      live = true;
    }
  }
  return { envFile, live };
}

async function runLiveProbes(env: Record<string, string | undefined>): Promise<PreflightFinding[]> {
  const findings: PreflightFinding[] = [];

  if (!isBlank(env.DATABASE_URL)) {
    const pgMod = await import('pg');
    const Pool = pgMod.default?.Pool ?? pgMod.Pool;
    const pool = new Pool({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 4000 });
    try {
      await pool.query('SELECT 1');
      findings.push({ key: 'LIVE_POSTGRES', severity: 'PASS', message: 'PostgreSQL reachable.' });
    } catch (err) {
      findings.push({
        key: 'LIVE_POSTGRES',
        severity: 'FAIL',
        message: `PostgreSQL probe failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      await pool.end().catch(() => {});
    }
  }

  if (!isBlank(env.REDIS_URL)) {
    const ioredisMod = await import('ioredis');
    const Redis = ioredisMod.default;
    const redis = new Redis(env.REDIS_URL!, {
      username: env.REDIS_USERNAME || undefined,
      password: env.REDIS_PASSWORD || undefined,
      connectTimeout: 4000,
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    });
    try {
      await redis.connect();
      const pong = await redis.ping();
      findings.push({
        key: 'LIVE_REDIS',
        severity: pong === 'PONG' ? 'PASS' : 'WARN',
        message: `Redis PING returned ${pong}.`,
      });
    } catch (err) {
      findings.push({
        key: 'LIVE_REDIS',
        severity: 'FAIL',
        message: `Redis probe failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      redis.disconnect();
    }
  }

  return findings;
}

async function main(): Promise<void> {
  const { envFile, live } = parseArgs(process.argv.slice(2));
  let targetEnv: Record<string, string | undefined> = { ...process.env };

  if (envFile) {
    const resolved = path.resolve(process.cwd(), envFile);
    if (!fs.existsSync(resolved)) {
      console.error(`[preflight] Env file not found: ${resolved}`);
      process.exit(1);
    }
    const parsed = dotenv.parse(fs.readFileSync(resolved, 'utf8'));
    targetEnv = parsed;
    console.log(`[preflight] Checking env file: ${path.relative(process.cwd(), resolved)}`);
  } else {
    console.log('[preflight] Checking current process environment');
  }

  const report = evaluateProductionEnv(targetEnv);
  if (live) {
    const liveFindings = await runLiveProbes(targetEnv);
    report.findings.push(...liveFindings);
    report.passCount = report.findings.filter((f) => f.severity === 'PASS').length;
    report.warnCount = report.findings.filter((f) => f.severity === 'WARN').length;
    report.failCount = report.findings.filter((f) => f.severity === 'FAIL').length;
    report.ok = report.failCount === 0;
  }

  for (const finding of report.findings) {
    console.log(`[${finding.severity}] ${finding.key}: ${finding.message}`);
  }
  console.log(
    `\n[preflight] Summary: ${report.passCount} passed, ${report.warnCount} warnings, ${report.failCount} failed.`,
  );

  process.exit(report.ok ? 0 : 1);
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error('[preflight] Unexpected error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
