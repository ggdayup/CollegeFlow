/**
 * @intent: Four-layer Explore AI token quota engine (post-validation/post-deterministic metering, canonical message sanitizer, two-phase atomic Redis Lua reserve+reconcile, and isolated ANON/FREE/PAID daily pools + global circuit breaker).
 * @adr-decision: [ADR-006] Weight Decision 1 input tokens alongside generative LLM tokens into unified cost units so both upstream AI APIs are bounded atomically without starving paid users during anonymous spikes.
 * @hard-gate: Never mutate Redis or memory quota counters on reserve failure; clamp negative reconcile deltas at 0; isolate ANON, FREE, and PAID daily pools.
 */
import { encode as encodeTokens } from 'gpt-tokenizer';
import type Redis from 'ioredis';

export interface SanitizedDiscoveryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type ExploreQuotaTier = 'anon' | 'free' | 'paid';

export interface ExploreQuotaActor {
  tier: ExploreQuotaTier;
  /** Normalized /56 IP for anon, or user.id for free/paid */
  key: string;
}

export interface ExploreQuotaLimits {
  globalDailyLimit: number;
  anonActorDailyLimit: number;
  freeActorDailyLimit: number;
  paidActorDailyLimit: number;
  anonPoolDailyLimit: number;
  freePoolDailyLimit: number;
  paidPoolDailyLimit: number;
}

export interface ExploreQuotaConfig {
  limits?: Partial<ExploreQuotaLimits>;
  getRedis?: () => Redis | null;
  now?: () => Date;
}

export interface ExploreQuotaReservation {
  actor: ExploreQuotaActor;
  reservedUnits: number;
  dateKey: string;
  reconcile: (actual: { llmTotalTokens?: number; decisionInputTokens?: number }) => Promise<void>;
}

export class ExploreQuotaExceededError extends Error {
  readonly status: 429 | 503;
  readonly code: 'ANON_AI_QUOTA_EXCEEDED' | 'USER_AI_QUOTA_EXCEEDED' | 'LLM_DAILY_QUOTA_EXCEEDED';
  readonly requiresSignIn: boolean;
  readonly retryAfterSeconds: number;

  constructor(params: {
    status: 429 | 503;
    code: 'ANON_AI_QUOTA_EXCEEDED' | 'USER_AI_QUOTA_EXCEEDED' | 'LLM_DAILY_QUOTA_EXCEEDED';
    requiresSignIn: boolean;
    retryAfterSeconds: number;
    message: string;
  }) {
    super(params.message);
    this.name = 'ExploreQuotaExceededError';
    this.status = params.status;
    this.code = params.code;
    this.requiresSignIn = params.requiresSignIn;
    this.retryAfterSeconds = params.retryAfterSeconds;
  }
}

const DEFAULT_GLOBAL_DAILY_LIMIT = 500_000;
const QUOTA_KEY_TTL_SECONDS = 90_000;

export function getDecisionTokenWeight(): number {
  const raw = Number(process.env.LLM_DECISION_TOKEN_WEIGHT ?? 0.25);
  if (!Number.isFinite(raw) || raw <= 0) return 0.25;
  return Math.min(2, Math.max(0.05, raw));
}

export function resolveExploreQuotaLimits(overrides?: Partial<ExploreQuotaLimits>): ExploreQuotaLimits {
  const globalDailyLimit = Math.max(
    1_000,
    overrides?.globalDailyLimit ??
      Number(process.env.LLM_DAILY_GLOBAL_TOKEN_LIMIT || DEFAULT_GLOBAL_DAILY_LIMIT),
  );
  const anonActorDailyLimit = Math.max(
    500,
    overrides?.anonActorDailyLimit ?? Number(process.env.LLM_ANON_DAILY_TOKEN_LIMIT || 8_000),
  );
  const freeActorDailyLimit = Math.max(
    500,
    overrides?.freeActorDailyLimit ?? Number(process.env.LLM_FREE_DAILY_TOKEN_LIMIT || 25_000),
  );
  const paidActorDailyLimit = Math.max(
    1_000,
    overrides?.paidActorDailyLimit ?? Number(process.env.LLM_PAID_DAILY_TOKEN_LIMIT || 150_000),
  );
  const anonPoolDailyLimit = Math.max(
    1_000,
    overrides?.anonPoolDailyLimit ??
      Number(process.env.LLM_ANON_POOL_TOKEN_LIMIT || Math.floor(globalDailyLimit * 0.2)),
  );
  const freePoolDailyLimit = Math.max(
    1_000,
    overrides?.freePoolDailyLimit ??
      Number(process.env.LLM_FREE_POOL_TOKEN_LIMIT || Math.floor(globalDailyLimit * 0.4)),
  );
  const paidPoolDailyLimit = Math.max(
    1_000,
    overrides?.paidPoolDailyLimit ??
      Number(process.env.LLM_PAID_POOL_TOKEN_LIMIT || Math.floor(globalDailyLimit * 0.4)),
  );

  return {
    globalDailyLimit,
    anonActorDailyLimit,
    freeActorDailyLimit,
    paidActorDailyLimit,
    anonPoolDailyLimit,
    freePoolDailyLimit,
    paidPoolDailyLimit,
  };
}

/**
 * Canonical discovery message sanitizer shared between token estimation and `handleDiscoveryChat`.
 * Filters valid non-empty messages FIRST before taking `.slice(-20)` so array padding cannot defeat metering.
 */
export function sanitizeDiscoveryMessages(rawMessages: unknown): SanitizedDiscoveryMessage[] {
  if (!Array.isArray(rawMessages)) return [];
  return rawMessages
    .filter(
      (m): m is { role: 'user' | 'assistant'; content: string } =>
        Boolean(m) &&
        typeof m === 'object' &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0,
    )
    .slice(-20)
    .map((m) => ({
      role: m.role,
      content: m.content.trim().slice(0, 2000),
    }));
}

export function estimateExploreTurnTokens(params: {
  messages: SanitizedDiscoveryMessage[];
  visibleSchoolCount?: number;
  decisionEnabled?: boolean;
  guidedAddonChars?: number;
}): number {
  const recentText = params.messages
    .slice(-12)
    .map((m) => m.content.slice(0, 1500))
    .join('\n');
  const messageTokens = recentText ? encodeTokens(recentText).length : 50;
  const visibleSchoolsOverhead = Math.min(6, Math.max(0, params.visibleSchoolCount ?? 0)) * 120;
  const guidedAddonOverhead = Math.ceil(Math.max(0, params.guidedAddonChars ?? 0) / 4);
  const systemPromptOverhead = 1600 + visibleSchoolsOverhead + guidedAddonOverhead;
  // ~74 Decision 1 questions + conversation context (~4000 raw input tokens weighted)
  const decisionOverhead = params.decisionEnabled === false ? 0 : Math.ceil(4000 * getDecisionTokenWeight());
  const maxOutputAllowance = 1100;
  return Math.max(1200, messageTokens + systemPromptOverhead + decisionOverhead + maxOutputAllowance);
}

export function computeActualCostUnits(usage: {
  llmTotalTokens?: number;
  decisionInputTokens?: number;
}): number {
  const llm = typeof usage.llmTotalTokens === 'number' && Number.isFinite(usage.llmTotalTokens)
    ? Math.max(0, usage.llmTotalTokens)
    : 0;
  const decision =
    typeof usage.decisionInputTokens === 'number' && Number.isFinite(usage.decisionInputTokens)
      ? Math.max(0, usage.decisionInputTokens)
      : 0;
  return Math.max(0, Math.ceil(llm + decision * getDecisionTokenWeight()));
}

export function resolveQuotaActorFromUser(
  user: { id: string; role: string } | null | undefined,
  normalizedIpKey: string,
): ExploreQuotaActor {
  if (!user) {
    return { tier: 'anon', key: normalizedIpKey };
  }
  const role = String(user.role || 'FREE').toUpperCase();
  if (role === 'PRO' || role === 'COUNSELOR' || role === 'ADMIN') {
    return { tier: 'paid', key: user.id };
  }
  if (role === 'GUEST') {
    return { tier: 'anon', key: normalizedIpKey };
  }
  return { tier: 'free', key: user.id };
}

const RESERVE_LUA = `
local actorKey = KEYS[1]
local poolKey = KEYS[2]
local globalKey = KEYS[3]
local amount = tonumber(ARGV[1])
local actorLimit = tonumber(ARGV[2])
local poolLimit = tonumber(ARGV[3])
local globalLimit = tonumber(ARGV[4])
local ttl = tonumber(ARGV[5])

local actorCur = tonumber(redis.call('GET', actorKey) or '0')
if actorCur + amount > actorLimit then
  return {0, 'actor', actorCur, actorLimit}
end

local poolCur = tonumber(redis.call('GET', poolKey) or '0')
if poolCur + amount > poolLimit then
  return {0, 'pool', poolCur, poolLimit}
end

local globalCur = tonumber(redis.call('GET', globalKey) or '0')
if globalCur + amount > globalLimit then
  return {0, 'global', globalCur, globalLimit}
end

local actorNext = redis.call('INCRBY', actorKey, amount)
redis.call('EXPIRE', actorKey, ttl, 'NX')
local poolNext = redis.call('INCRBY', poolKey, amount)
redis.call('EXPIRE', poolKey, ttl, 'NX')
local globalNext = redis.call('INCRBY', globalKey, amount)
redis.call('EXPIRE', globalKey, ttl, 'NX')
return {1, 'ok', actorNext, poolNext, globalNext}
`;

const RECONCILE_LUA = `
local delta = tonumber(ARGV[1])
local ttl = tonumber(ARGV[2])
if delta == 0 then
  return 0
end

for i = 1, 3 do
  local key = KEYS[i]
  if delta > 0 then
    redis.call('INCRBY', key, delta)
    redis.call('EXPIRE', key, ttl, 'NX')
  else
    local cur = tonumber(redis.call('GET', key) or '0')
    local nextVal = cur + delta
    if nextVal < 0 then
      nextVal = 0
    end
    local curTtl = redis.call('TTL', key)
    if curTtl <= 0 then
      curTtl = ttl
    end
    redis.call('SET', key, nextVal, 'EX', curTtl)
  end
end
return 1
`;

function secondsUntilNextUtcMidnight(now: Date): number {
  const nextMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0);
  return Math.max(60, Math.ceil((nextMidnight - now.getTime()) / 1000));
}

export class ExploreQuotaManager {
  private readonly config: ExploreQuotaConfig;
  private readonly memoryCounters = new Map<string, number>();

  constructor(config: ExploreQuotaConfig = {}) {
    this.config = config;
  }

  private getUtcDateKey(now: Date): string {
    return now.toISOString().slice(0, 10);
  }

  private pruneMemory(activeDateKey: string): void {
    const expectedPrefix = `llm:q:${activeDateKey}:`;
    for (const key of this.memoryCounters.keys()) {
      if (!key.startsWith(expectedPrefix)) {
        this.memoryCounters.delete(key);
      }
    }
  }

  private buildKeys(dateKey: string, actor: ExploreQuotaActor): [string, string, string] {
    return [
      `llm:q:${dateKey}:actor:${actor.tier}:${actor.key}`,
      `llm:q:${dateKey}:pool:${actor.tier}`,
      `llm:q:${dateKey}:global`,
    ];
  }

  private buildError(
    actor: ExploreQuotaActor,
    bucket: 'actor' | 'pool' | 'global',
    retryAfterSeconds: number,
  ): ExploreQuotaExceededError {
    if (bucket === 'global') {
      return new ExploreQuotaExceededError({
        status: 503,
        code: 'LLM_DAILY_QUOTA_EXCEEDED',
        requiresSignIn: false,
        retryAfterSeconds,
        message: 'AI discovery is temporarily at daily capacity. You can continue using standard filters.',
      });
    }
    if (actor.tier === 'anon') {
      return new ExploreQuotaExceededError({
        status: 429,
        code: 'ANON_AI_QUOTA_EXCEEDED',
        requiresSignIn: true,
        retryAfterSeconds,
        message:
          'Anonymous daily AI discovery quota reached. Sign in for higher quota or continue with standard filters.',
      });
    }
    return new ExploreQuotaExceededError({
      status: 429,
      code: 'USER_AI_QUOTA_EXCEEDED',
      requiresSignIn: false,
      retryAfterSeconds,
      message: 'Daily AI discovery quota exceeded for your account. You can continue using standard filters.',
    });
  }

  async reserve(actor: ExploreQuotaActor, estimatedUnits: number): Promise<ExploreQuotaReservation> {
    const amount = Math.max(1, Math.ceil(estimatedUnits));
    const now = this.config.now ? this.config.now() : new Date();
    const dateKey = this.getUtcDateKey(now);
    const retryAfterSeconds = secondsUntilNextUtcMidnight(now);
    const limits = resolveExploreQuotaLimits(this.config.limits);
    const actorLimit =
      actor.tier === 'anon'
        ? limits.anonActorDailyLimit
        : actor.tier === 'free'
          ? limits.freeActorDailyLimit
          : limits.paidActorDailyLimit;
    const poolLimit =
      actor.tier === 'anon'
        ? limits.anonPoolDailyLimit
        : actor.tier === 'free'
          ? limits.freePoolDailyLimit
          : limits.paidPoolDailyLimit;

    const keys = this.buildKeys(dateKey, actor);
    const redis = this.config.getRedis ? this.config.getRedis() : null;
    let usedRedis = false;

    if (redis) {
      try {
        const res = (await redis.eval(
          RESERVE_LUA,
          3,
          keys[0],
          keys[1],
          keys[2],
          String(amount),
          String(actorLimit),
          String(poolLimit),
          String(limits.globalDailyLimit),
          String(QUOTA_KEY_TTL_SECONDS),
        )) as [number, string, number, number];
        usedRedis = true;
        if (!Array.isArray(res) || Number(res[0]) !== 1) {
          const bucket = (res?.[1] as 'actor' | 'pool' | 'global') || 'global';
          throw this.buildError(actor, bucket, retryAfterSeconds);
        }
      } catch (err) {
        if (err instanceof ExploreQuotaExceededError) {
          throw err;
        }
        usedRedis = false;
      }
    }

    if (!usedRedis) {
      this.pruneMemory(dateKey);
      const actorCur = this.memoryCounters.get(keys[0]) ?? 0;
      if (actorCur + amount > actorLimit) {
        throw this.buildError(actor, 'actor', retryAfterSeconds);
      }
      const poolCur = this.memoryCounters.get(keys[1]) ?? 0;
      if (poolCur + amount > poolLimit) {
        throw this.buildError(actor, 'pool', retryAfterSeconds);
      }
      const globalCur = this.memoryCounters.get(keys[2]) ?? 0;
      if (globalCur + amount > limits.globalDailyLimit) {
        throw this.buildError(actor, 'global', retryAfterSeconds);
      }

      this.memoryCounters.set(keys[0], actorCur + amount);
      this.memoryCounters.set(keys[1], poolCur + amount);
      this.memoryCounters.set(keys[2], globalCur + amount);
    }

    let reconciled = false;
    return {
      actor,
      reservedUnits: amount,
      dateKey,
      reconcile: async (actual) => {
        if (reconciled) return;
        reconciled = true;
        const actualUnits = computeActualCostUnits(actual);
        const delta = actualUnits - amount;
        if (delta === 0) return;

        const activeRedis = this.config.getRedis ? this.config.getRedis() : null;
        if (usedRedis && activeRedis) {
          try {
            await activeRedis.eval(
              RECONCILE_LUA,
              3,
              keys[0],
              keys[1],
              keys[2],
              String(delta),
              String(QUOTA_KEY_TTL_SECONDS),
            );
            return;
          } catch {
            // Fall back to memory reconciliation only if memory had the keys
          }
        }

        if (!usedRedis) {
          this.pruneMemory(dateKey);
          for (const key of keys) {
            const cur = this.memoryCounters.get(key) ?? 0;
            this.memoryCounters.set(key, Math.max(0, cur + delta));
          }
        }
      },
    };
  }

  /** Inspection helper for tests and telemetry */
  async getUsageSnapshot(actor: ExploreQuotaActor): Promise<{
    actorUsed: number;
    poolUsed: number;
    globalUsed: number;
  }> {
    const now = this.config.now ? this.config.now() : new Date();
    const dateKey = this.getUtcDateKey(now);
    const keys = this.buildKeys(dateKey, actor);
    const redis = this.config.getRedis ? this.config.getRedis() : null;
    if (redis) {
      try {
        const vals = await redis.mget(keys[0], keys[1], keys[2]);
        return {
          actorUsed: Number(vals[0] || 0),
          poolUsed: Number(vals[1] || 0),
          globalUsed: Number(vals[2] || 0),
        };
      } catch {
        // Fallback to memory snapshot
      }
    }
    this.pruneMemory(dateKey);
    return {
      actorUsed: this.memoryCounters.get(keys[0]) ?? 0,
      poolUsed: this.memoryCounters.get(keys[1]) ?? 0,
      globalUsed: this.memoryCounters.get(keys[2]) ?? 0,
    };
  }
}
