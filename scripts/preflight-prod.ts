/**
 * @intent Production configuration preflight validator (PRD-603).
 * Usage: npm run preflight:prod -- --env-file .env.production
 */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { isWeakSecret, validateProductionSecurityEnv } from '../server/security';

export interface PreflightCheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

export interface PreflightReport {
  ok: boolean;
  checks: PreflightCheckResult[];
}

const PLACEHOLDER_RE = /<replace_with|replace-with|changeme|your-secret|example-secret/i;

export function parseEnvFileContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1';
}

export function runPreflightChecks(env: Record<string, string | undefined>): PreflightReport {
  const checks: PreflightCheckResult[] = [];
  const push = (name: string, ok: boolean, detail: string) => {
    checks.push({ name, ok, detail });
  };

  // 1. NODE_ENV
  push(
    'NODE_ENV',
    env.NODE_ENV === 'production',
    env.NODE_ENV === 'production' ? 'NODE_ENV=production' : `Expected NODE_ENV="production", got "${env.NODE_ENV ?? ''}"`,
  );

  // 2. Core secret & ALTCHA invariants via validateProductionSecurityEnv
  const coreSec = validateProductionSecurityEnv(env);
  push(
    'CORE_SECRETS_AND_ALTCHA',
    coreSec.ok,
    coreSec.ok ? 'BETTER_AUTH_SECRET, ALTCHA_HMAC_SECRET, and ALTCHA_DISABLED verified' : coreSec.errors.join(' | '),
  );

  // 3. Primary DATABASE_URL (no localhost, no postgres superuser, no placeholders)
  const dbUrlRaw = env.DATABASE_URL?.trim() || '';
  if (!dbUrlRaw || PLACEHOLDER_RE.test(dbUrlRaw)) {
    push('DATABASE_URL', false, 'DATABASE_URL is missing or contains a placeholder value.');
  } else {
    try {
      const parsed = new URL(dbUrlRaw);
      if (isLocalHostname(parsed.hostname)) {
        push('DATABASE_URL', false, `DATABASE_URL must not point to local host (${parsed.hostname}).`);
      } else if (decodeURIComponent(parsed.username).toLowerCase() === 'postgres') {
        push('DATABASE_URL', false, 'DATABASE_URL must use a non-superuser role (e.g., bff_app_rw), not "postgres".');
      } else {
        push('DATABASE_URL', true, `Configured non-superuser DB role "${decodeURIComponent(parsed.username)}"`);
      }
    } catch {
      push('DATABASE_URL', false, 'DATABASE_URL is not a valid URL.');
    }
  }

  // 4. Dedicated read-only Explore pool
  const exploreDbRaw = (env.DATABASE_EXPLORE_URL || env.EXPLORE_DATABASE_URL || '').trim();
  if (!exploreDbRaw || PLACEHOLDER_RE.test(exploreDbRaw)) {
    push('DATABASE_EXPLORE_URL', false, 'DATABASE_EXPLORE_URL is missing or contains a placeholder value.');
  } else {
    try {
      const parsedExplore = new URL(exploreDbRaw);
      const parsedPrimary = dbUrlRaw ? new URL(dbUrlRaw) : null;
      if (isLocalHostname(parsedExplore.hostname)) {
        push('DATABASE_EXPLORE_URL', false, `DATABASE_EXPLORE_URL must not point to local host (${parsedExplore.hostname}).`);
      } else if (parsedPrimary && parsedExplore.username === parsedPrimary.username) {
        push('DATABASE_EXPLORE_URL', false, 'DATABASE_EXPLORE_URL must use a separate read-only role from DATABASE_URL.');
      } else {
        push('DATABASE_EXPLORE_URL', true, `Configured read-only Explore role "${decodeURIComponent(parsedExplore.username)}"`);
      }
    } catch {
      push('DATABASE_EXPLORE_URL', false, 'DATABASE_EXPLORE_URL is not a valid URL.');
    }
  }

  // 5. Redis URL & credentials
  const redisRaw = env.REDIS_URL?.trim() || '';
  if (!redisRaw || PLACEHOLDER_RE.test(redisRaw)) {
    push('REDIS_URL', false, 'REDIS_URL is missing or contains a placeholder value.');
  } else {
    try {
      const parsedRedis = new URL(redisRaw);
      const hasPassword = Boolean(parsedRedis.password || env.REDIS_PASSWORD?.trim());
      if (isLocalHostname(parsedRedis.hostname)) {
        push('REDIS_URL', false, `REDIS_URL must not point to local host (${parsedRedis.hostname}).`);
      } else if (!hasPassword || (env.REDIS_PASSWORD && PLACEHOLDER_RE.test(env.REDIS_PASSWORD))) {
        push('REDIS_URL', false, 'Redis authentication password must be configured without placeholders.');
      } else {
        push('REDIS_URL', true, 'Redis URL and credentials configured');
      }
    } catch {
      push('REDIS_URL', false, 'REDIS_URL is not a valid URL.');
    }
  }

  // 6. HTTPS Origins & URLs
  for (const urlKey of ['BETTER_AUTH_URL', 'FRONTEND_URL'] as const) {
    const val = env[urlKey]?.trim() || '';
    if (!val || PLACEHOLDER_RE.test(val)) {
      push(urlKey, false, `${urlKey} is missing or contains a placeholder.`);
      continue;
    }
    try {
      const parsed = new URL(val);
      const ok = parsed.protocol === 'https:' && !isLocalHostname(parsed.hostname);
      push(urlKey, ok, ok ? val : `${urlKey} must use https:// and a non-local domain.`);
    } catch {
      push(urlKey, false, `${urlKey} is not a valid URL.`);
    }
  }

  const allowedOriginsRaw = env.ALLOWED_ORIGINS?.trim() || '';
  const origins = allowedOriginsRaw.split(',').map((o) => o.trim()).filter(Boolean);
  if (origins.length === 0) {
    push('ALLOWED_ORIGINS', false, 'ALLOWED_ORIGINS must specify at least one explicit https:// origin.');
  } else {
    const invalidOrigin = origins.find((o) => {
      try {
        const p = new URL(o);
        return p.protocol !== 'https:' || isLocalHostname(p.hostname);
      } catch {
        return true;
      }
    });
    push(
      'ALLOWED_ORIGINS',
      !invalidOrigin,
      invalidOrigin ? `Invalid origin in ALLOWED_ORIGINS: "${invalidOrigin}"` : `${origins.length} https origin(s) configured`,
    );
  }

  // 7. Internal FastAPI secret
  const fastapiSecret = env.INTERNAL_FASTAPI_SECRET?.trim() || '';
  push(
    'INTERNAL_FASTAPI_SECRET',
    Boolean(fastapiSecret && !isWeakSecret(fastapiSecret) && !PLACEHOLDER_RE.test(fastapiSecret)),
    fastapiSecret && !isWeakSecret(fastapiSecret) && !PLACEHOLDER_RE.test(fastapiSecret)
      ? 'INTERNAL_FASTAPI_SECRET verified'
      : 'INTERNAL_FASTAPI_SECRET must be >= 32 non-placeholder characters.',
  );

  // 8. Email dev mode check
  push(
    'EMAIL_DEV_MODE',
    env.EMAIL_DEV_MODE !== 'true',
    env.EMAIL_DEV_MODE === 'true' ? 'EMAIL_DEV_MODE must not be "true" in production.' : 'EMAIL_DEV_MODE disabled',
  );

  // 9. Conditional Billing Check
  const billingEnabled = (env.BILLING_ENABLED ?? 'false').trim().toLowerCase() === 'true';
  if (!billingEnabled) {
    push('BILLING_SECRETS', true, 'BILLING_ENABLED=false; billing provider secrets skipped');
  } else {
    const provider = (env.BILLING_PROVIDER ?? 'stripe').trim().toLowerCase();
    const secretMap: Record<string, string[]> = {
      stripe: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
      dodo: ['DODO_API_KEY', 'DODO_WEBHOOK_SECRET'],
      paddle: ['PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET'],
    };
    const requiredKeys = secretMap[provider] ?? ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'];
    const missing = requiredKeys.filter((k) => !env[k]?.trim() || PLACEHOLDER_RE.test(env[k] || ''));
    push(
      'BILLING_SECRETS',
      missing.length === 0,
      missing.length === 0 ? `Billing (${provider}) secrets verified` : `Missing billing secrets for ${provider}: ${missing.join(', ')}`,
    );
  }

  // 10. Placeholder scan across common credential vars
  const placeholderHits = Object.entries(env)
    .filter(([, v]) => typeof v === 'string' && v.trim() !== '' && PLACEHOLDER_RE.test(v))
    .map(([k]) => k);
  push(
    'PLACEHOLDER_SCAN',
    placeholderHits.length === 0,
    placeholderHits.length === 0 ? 'Zero unresolved placeholders detected' : `Placeholder value(s) detected in: ${placeholderHits.join(', ')}`,
  );

  return {
    ok: checks.every((c) => c.ok),
    checks,
  };
}

function main(): void {
  const args = process.argv.slice(2);
  let envFile: string | null = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--env-file' && args[i + 1]) {
      envFile = args[i + 1];
      i += 1;
    } else if (args[i].startsWith('--env-file=')) {
      envFile = args[i].slice('--env-file='.length);
    }
  }

  let env: Record<string, string | undefined>;
  if (envFile) {
    const absPath = path.resolve(envFile);
    if (!fs.existsSync(absPath)) {
      console.error(`[preflight:prod] Env file not found: ${absPath}`);
      process.exit(1);
    }
    const parsed = parseEnvFileContent(fs.readFileSync(absPath, 'utf-8'));
    env = parsed;
  } else {
    env = process.env;
  }

  const report = runPreflightChecks(env);
  for (const check of report.checks) {
    const tag = check.ok ? 'PASS' : 'FAIL';
    console.log(`[${tag}] ${check.name}: ${check.detail}`);
  }
  process.exit(report.ok ? 0 : 1);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main();
}
