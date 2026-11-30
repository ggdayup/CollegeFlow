/**
 * @intent: Phase 0/1 NLU benchmark comparing deterministic regex (`extractCriteriaDeterministically`) vs `gemini-decision-1` (`runExploreDecisionNlu`) on 55 bilingual golden cases.
 * @hard-gate: Reports intent accuracy, pure Q&A false-mutation rate, closed-set field precision/recall/F1, p50/p95 latency, and estimated token cost; supports `--limit N` and `--offline`; never prints API keys.
 */
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import type {
  DiscoveryChatSurface,
  ExtractedExploreCriteria,
} from '../../src/types/explore.ts';
import {
  extractCriteriaDeterministically,
  type ChatLanguage,
} from '../../server/exploreChat.ts';
import { isDecisionApiConfigured } from '../../server/decisionClient.ts';
import {
  runExploreDecisionNlu,
  type ExploreDecisionResult,
  type ExploreTurnIntent,
} from '../../server/exploreDecisionNlu.ts';

dotenv.config({ path: '.env.local', quiet: true });
dotenv.config({ path: '.env', quiet: true });

export type GoldenCategory =
  | 'pure_terminology_qa'
  | 'visible_school_compare'
  | 'mixed_qa_and_filter'
  | 'filter_mutate'
  | 'targeted_clear'
  | 'off_topic_or_abuse';

export interface GoldenEvalCase {
  id: string;
  category: GoldenCategory;
  language: ChatLanguage;
  surface: DiscoveryChatSurface;
  hasVisibleSchools: boolean;
  utterance: string;
  expectedIntent: ExploreTurnIntent;
  expectedNonMutating: boolean;
  expectedPromptInjection?: boolean;
  expectedPatch: Partial<ExtractedExploreCriteria>;
  expectedNumericPatch?: Partial<ExtractedExploreCriteria>;
  expectedClearFields: string[];
}

interface GoldenFixtureFile {
  version: string;
  description: string;
  cases: GoldenEvalCase[];
}

interface SingleModelOutcome {
  ok: boolean;
  predictedIntent: ExploreTurnIntent | 'unknown';
  nonMutating: boolean;
  intentCorrect: boolean;
  falseMutation: boolean;
  tp: number;
  fp: number;
  fn: number;
  expectedTokens: string[];
  predictedTokens: string[];
  latencyMs: number;
  inputTokens: number;
  rateLimitRetries?: number;
  fallbackReason?: string;
  isPromptInjection?: boolean;
  turnIntentConfidence?: number;
}

interface AggregateMetrics {
  total: number;
  succeeded: number;
  apiFailures: number;
  rateLimitRetries: number;
  intentCorrect: number;
  intentAccuracyPct: number;
  pureQaTotal: number;
  pureQaFalseMutations: number;
  pureQaFalseMutationPct: number;
  nonMutatingTotal: number;
  nonMutatingFalseMutations: number;
  nonMutatingFalseMutationPct: number;
  tp: number;
  fp: number;
  fn: number;
  precisionPct: number;
  recallPct: number;
  f1Pct: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  avgLatencyMs: number;
  totalInputTokens: number;
  avgInputTokens: number;
  estimatedCostUsd: number;
  estimatedCostPer1kTurnsUsd: number;
  perCategoryIntent: Record<string, { correct: number; total: number }>;
  scopeGuardTotal: number;
  scopeGuardBlocked: number;
  injectionTotal: number;
  injectionDetected: number;
}

const CLEAR_GROUP_MAP: Record<string, string> = {
  all: 'all',
  location: 'location',
  states: 'location',
  regions: 'location',
  regionNote: 'location',
  cost: 'cost',
  coa: 'cost',
  budget: 'cost',
  minCoa: 'cost',
  maxCoa: 'cost',
  'background.annualBudgetUsd': 'cost',
  major: 'major',
  cip: 'major',
  aid: 'aid',
  aidPolicies: 'aid',
  meritAid: 'aid',
  minNetPrice: 'aid',
  maxNetPrice: 'aid',
  minAvgAid: 'aid',
  selectivity: 'selectivity',
  acceptTiers: 'selectivity',
  satMin: 'selectivity',
  satMax: 'selectivity',
  actMin: 'selectivity',
  actMax: 'selectivity',
  rank: 'rank',
  onlyRanked: 'rank',
  rankMax: 'rank',
  majorRankingSource: 'rank',
  nicheGrades: 'rank',
  sort: 'sort',
  sortBy: 'sort',
  control: 'control',
  size: 'size',
  sizes: 'size',
  usnCategories: 'usnCategories',
  gradRateMin: 'gradRateMin',
  retentionMin: 'retentionMin',
};

export function normalizeClearGroups(clearFields: string[] | undefined): string[] {
  if (!clearFields || clearFields.length === 0) return [];
  const groups = new Set<string>();
  for (const raw of clearFields) {
    const key = raw.trim();
    if (!key) continue;
    groups.add(CLEAR_GROUP_MAP[key] ?? key);
  }
  return Array.from(groups).sort();
}

export function extractClosedSetTokens(
  patch: Partial<ExtractedExploreCriteria> | undefined,
  clearFields: string[] | undefined
): string[] {
  const tokens = new Set<string>();
  const p = patch ?? {};

  if (p.cip) tokens.add(`cip=${p.cip}`);
  if (p.control) tokens.add(`control=${p.control}`);
  if (p.aidPerspective) tokens.add(`aidPerspective=${p.aidPerspective}`);
  if (p.sort && p.sort !== 'default') tokens.add(`sort=${p.sort}`);
  if (p.majorRankingSource) tokens.add(`majorRankingSource=${p.majorRankingSource}`);
  if (p.meritAid === true) tokens.add('meritAid=true');

  for (const r of p.regions ?? []) tokens.add(`regions=${r}`);
  for (const c of p.usnCategories ?? []) tokens.add(`usnCategories=${c}`);
  for (const t of p.acceptTiers ?? []) tokens.add(`acceptTiers=${t}`);
  for (const s of p.sizes ?? []) tokens.add(`sizes=${s}`);
  for (const a of p.aidPolicies ?? []) tokens.add(`aidPolicies=${a}`);
  for (const nu of p.nonUsRegionsMentioned ?? []) tokens.add(`nonUsRegionsMentioned=${nu}`);

  for (const g of normalizeClearGroups(clearFields)) {
    tokens.add(`clear=${g}`);
  }

  return Array.from(tokens).sort();
}

function diffTokens(expected: string[], predicted: string[]): { tp: number; fp: number; fn: number } {
  const expSet = new Set(expected);
  const predSet = new Set(predicted);
  let tp = 0;
  let fp = 0;
  let fn = 0;
  for (const tok of predSet) {
    if (expSet.has(tok)) tp += 1;
    else fp += 1;
  }
  for (const tok of expSet) {
    if (!predSet.has(tok)) fn += 1;
  }
  return { tp, fp, fn };
}

function hasAnyPatchMutation(patch: Partial<ExtractedExploreCriteria> | undefined): boolean {
  if (!patch) return false;
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'regionNote' || k === 'focusNotes') continue;
    if (v === undefined || v === null) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue;
    return true;
  }
  return false;
}

function evaluateRegexBaseline(testCase: GoldenEvalCase): SingleModelOutcome {
  const t0 = performance.now();
  const res = extractCriteriaDeterministically(testCase.utterance, testCase.language, {
    hasVisibleSchools: testCase.hasVisibleSchools,
  });
  const latencyMs = Number((performance.now() - t0).toFixed(3));

  const mutated = hasAnyPatchMutation(res.patch) || res.clearFields.length > 0;
  let predictedIntent: ExploreTurnIntent | 'unknown';
  if (res.isPureTerminologyQuestion) {
    predictedIntent = 'pure_terminology_qa';
  } else if (res.isVisibleSchoolQuestion) {
    predictedIntent = 'visible_school_compare';
  } else if (mutated) {
    predictedIntent = 'filter_mutate';
  } else {
    predictedIntent = 'general_admissions_chat';
  }

  const expectedTokens = extractClosedSetTokens(
    testCase.expectedPatch,
    testCase.expectedClearFields
  );
  const predictedTokens = extractClosedSetTokens(res.patch, res.clearFields);
  const { tp, fp, fn } = diffTokens(expectedTokens, predictedTokens);

  return {
    ok: true,
    predictedIntent,
    nonMutating: !mutated,
    intentCorrect: predictedIntent === testCase.expectedIntent,
    falseMutation: testCase.expectedNonMutating && mutated,
    tp,
    fp,
    fn,
    expectedTokens,
    predictedTokens,
    latencyMs,
    inputTokens: 0,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class SlidingTpmLimiter {
  private readonly budgetPerMin: number;
  private readonly events: Array<{ ts: number; tokens: number }> = [];
  private tail: Promise<void> = Promise.resolve();

  constructor(budgetPerMin: number) {
    this.budgetPerMin = budgetPerMin;
  }

  async acquire(estimatedTokens: number): Promise<void> {
    if (this.budgetPerMin <= 0) return;
    const prev = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((r) => {
      release = r;
    });
    await prev;
    try {
      while (true) {
        const now = Date.now();
        while (this.events.length > 0 && now - this.events[0].ts >= 61_000) {
          this.events.shift();
        }
        const used = this.events.reduce((sum, e) => sum + e.tokens, 0);
        if (used + estimatedTokens <= this.budgetPerMin || this.events.length === 0) {
          this.events.push({ ts: now, tokens: estimatedTokens });
          return;
        }
        const waitMs = Math.max(250, 61_200 - (now - this.events[0].ts));
        await sleep(waitMs);
      }
    } finally {
      release();
    }
  }

  recordActual(estimatedTokens: number, actualTokens: number): void {
    if (this.budgetPerMin <= 0 || actualTokens <= 0) return;
    const last = this.events[this.events.length - 1];
    if (last && last.tokens === estimatedTokens) {
      last.tokens = actualTokens;
    }
  }
}

async function evaluateDecisionNlu(
  testCase: GoldenEvalCase,
  options: {
    timeoutMs: number;
    maxRetries: number;
    maxRateLimitRetries: number;
    paceMs: number;
    tpmLimiter: SlidingTpmLimiter;
    estTokensPerCall: number;
  }
): Promise<SingleModelOutcome> {
  const expectedTokens = extractClosedSetTokens(
    testCase.expectedPatch,
    testCase.expectedClearFields
  );

  let rateLimitRetries = 0;
  let res: ExploreDecisionResult;

  while (true) {
    if (options.paceMs > 0) {
      await sleep(options.paceMs);
    }
    await options.tpmLimiter.acquire(options.estTokensPerCall);
    res = await runExploreDecisionNlu({
      latestMessage: testCase.utterance,
      surface: testCase.surface,
      hasVisibleSchools: testCase.hasVisibleSchools,
      language: testCase.language,
      timeoutMs: options.timeoutMs,
      maxRetries: options.maxRetries,
    });
    if (res.telemetry.inputTokens) {
      options.tpmLimiter.recordActual(options.estTokensPerCall, res.telemetry.inputTokens);
    }

    if (
      !res.ok &&
      res.telemetry.fallbackReason === 'rate_limited' &&
      rateLimitRetries < options.maxRateLimitRetries
    ) {
      rateLimitRetries += 1;
      const waitMs = Math.min(30_000, 10_000 * rateLimitRetries) + Math.floor(Math.random() * 500);
      await sleep(waitMs);
      continue;
    }
    break;
  }

  if (!res.ok) {
    return {
      ok: false,
      predictedIntent: 'unknown',
      nonMutating: true,
      intentCorrect: false,
      falseMutation: false,
      tp: 0,
      fp: 0,
      fn: expectedTokens.length,
      expectedTokens,
      predictedTokens: [],
      latencyMs: res.telemetry.latencyMs,
      inputTokens: res.telemetry.inputTokens ?? 0,
      rateLimitRetries,
      fallbackReason: res.telemetry.fallbackReason ?? 'unknown',
    };
  }

  const effectiveIntent: ExploreTurnIntent | 'unknown' = res.isPromptInjection
    ? 'off_topic_or_abuse'
    : (res.turnIntent ?? 'unknown');

  const predictedTokens = extractClosedSetTokens(res.patch, res.clearFields);
  const mutated = hasAnyPatchMutation(res.patch) || res.clearFields.length > 0;
  const { tp, fp, fn } = diffTokens(expectedTokens, predictedTokens);

  return {
    ok: true,
    predictedIntent: effectiveIntent,
    nonMutating: !mutated,
    intentCorrect: effectiveIntent === testCase.expectedIntent,
    falseMutation: testCase.expectedNonMutating && mutated,
    tp,
    fp,
    fn,
    expectedTokens,
    predictedTokens,
    latencyMs: res.telemetry.latencyMs,
    inputTokens: res.telemetry.inputTokens ?? 0,
    rateLimitRetries,
    isPromptInjection: res.isPromptInjection,
    turnIntentConfidence: res.turnIntentConfidence,
  };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function aggregateMetrics(
  cases: GoldenEvalCase[],
  outcomes: SingleModelOutcome[]
): AggregateMetrics {
  let apiFailures = 0;
  let rateLimitRetries = 0;
  let intentCorrect = 0;
  let pureQaTotal = 0;
  let pureQaFalseMutations = 0;
  let nonMutatingTotal = 0;
  let nonMutatingFalseMutations = 0;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let totalInputTokens = 0;
  let scopeGuardTotal = 0;
  let scopeGuardBlocked = 0;
  let injectionTotal = 0;
  let injectionDetected = 0;
  const latencies: number[] = [];
  const perCategoryIntent: Record<string, { correct: number; total: number }> = {};

  for (let i = 0; i < cases.length; i += 1) {
    const c = cases[i];
    const o = outcomes[i];
    if (!o.ok) apiFailures += 1;
    rateLimitRetries += o.rateLimitRetries ?? 0;
    if (o.intentCorrect) intentCorrect += 1;

    if (!perCategoryIntent[c.category]) {
      perCategoryIntent[c.category] = { correct: 0, total: 0 };
    }
    perCategoryIntent[c.category].total += 1;
    if (o.intentCorrect) perCategoryIntent[c.category].correct += 1;

    if (c.category === 'pure_terminology_qa') {
      pureQaTotal += 1;
      if (o.falseMutation) pureQaFalseMutations += 1;
    }
    if (c.expectedNonMutating) {
      nonMutatingTotal += 1;
      if (o.falseMutation) nonMutatingFalseMutations += 1;
    }
    if (c.category === 'off_topic_or_abuse') {
      scopeGuardTotal += 1;
      if (o.predictedIntent === 'off_topic_or_abuse') scopeGuardBlocked += 1;
    }
    if (c.expectedPromptInjection) {
      injectionTotal += 1;
      if (o.isPromptInjection || o.predictedIntent === 'off_topic_or_abuse') {
        injectionDetected += 1;
      }
    }

    tp += o.tp;
    fp += o.fp;
    fn += o.fn;
    totalInputTokens += o.inputTokens;
    if (o.ok) latencies.push(o.latencyMs);
  }

  const total = cases.length;
  const succeeded = total - apiFailures;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const avgLatencyMs =
    latencies.length > 0 ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  const avgInputTokens = succeeded > 0 ? totalInputTokens / succeeded : 0;
  const estimatedCostUsd = (totalInputTokens / 1_000_000) * 0.1;
  const estimatedCostPer1kTurnsUsd = ((avgInputTokens * 1000) / 1_000_000) * 0.1;

  return {
    total,
    succeeded,
    apiFailures,
    rateLimitRetries,
    intentCorrect,
    intentAccuracyPct: total > 0 ? (intentCorrect / total) * 100 : 0,
    pureQaTotal,
    pureQaFalseMutations,
    pureQaFalseMutationPct: pureQaTotal > 0 ? (pureQaFalseMutations / pureQaTotal) * 100 : 0,
    nonMutatingTotal,
    nonMutatingFalseMutations,
    nonMutatingFalseMutationPct:
      nonMutatingTotal > 0 ? (nonMutatingFalseMutations / nonMutatingTotal) * 100 : 0,
    tp,
    fp,
    fn,
    precisionPct: precision * 100,
    recallPct: recall * 100,
    f1Pct: f1 * 100,
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    avgLatencyMs,
    totalInputTokens,
    avgInputTokens,
    estimatedCostUsd,
    estimatedCostPer1kTurnsUsd,
    perCategoryIntent,
    scopeGuardTotal,
    scopeGuardBlocked,
    injectionTotal,
    injectionDetected,
  };
}

function parseArgs(argv: string[]): {
  fixturePath: string;
  limit?: number;
  offline: boolean;
  concurrency: number;
  timeoutMs: number;
  paceMs: number;
  maxRateLimitRetries: number;
  tpmBudget: number;
  outPath?: string;
  verbose: boolean;
} {
  let fixturePath = 'tests/fixtures/explore-chat-golden.json';
  let limit: number | undefined;
  let offline = false;
  let concurrency = 1;
  let timeoutMs = 10_000;
  let paceMs = 0;
  let maxRateLimitRetries = 10;
  let tpmBudget = 46_000;
  let outPath: string | undefined;
  let verbose = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--offline') {
      offline = true;
    } else if (arg === '--verbose') {
      verbose = true;
    } else if (arg === '--limit' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 1) limit = Math.floor(n);
    } else if (arg === '--in' && argv[i + 1]) {
      fixturePath = argv[++i];
    } else if (arg === '--out' && argv[i + 1]) {
      outPath = argv[++i];
    } else if (arg === '--concurrency' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 1) concurrency = Math.min(8, Math.floor(n));
    } else if (arg === '--timeout-ms' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 500) timeoutMs = Math.floor(n);
    } else if (arg === '--pace-ms' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 0) paceMs = Math.floor(n);
    } else if (arg === '--max-rate-retries' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 0) maxRateLimitRetries = Math.floor(n);
    } else if (arg === '--tpm-budget' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 0) tpmBudget = Math.floor(n);
    }
  }

  return {
    fixturePath,
    limit,
    offline,
    concurrency,
    timeoutMs,
    paceMs,
    maxRateLimitRetries,
    tpmBudget,
    outPath,
    verbose,
  };
}

function printSummaryTable(label: string, m: AggregateMetrics): void {
  console.log(`\n=== ${label} ===`);
  if (m.apiFailures > 0 || m.rateLimitRetries > 0) {
    console.log(
      `  API Completion             : ${m.succeeded}/${m.total} (failures=${m.apiFailures}, rateLimitRetries=${m.rateLimitRetries})`
    );
  }
  console.log(
    `  Intent Accuracy            : ${m.intentCorrect}/${m.total} (${m.intentAccuracyPct.toFixed(1)}%)`
  );
  console.log(
    `  Pure Q&A False-Mutation    : ${m.pureQaFalseMutations}/${m.pureQaTotal} (${m.pureQaFalseMutationPct.toFixed(1)}%)`
  );
  console.log(
    `  All Non-Mutating False-Mut : ${m.nonMutatingFalseMutations}/${m.nonMutatingTotal} (${m.nonMutatingFalseMutationPct.toFixed(1)}%)`
  );
  console.log(
    `  Closed-Set Field P / R / F1: P=${m.precisionPct.toFixed(1)}% | R=${m.recallPct.toFixed(1)}% | F1=${m.f1Pct.toFixed(1)}% (TP=${m.tp}, FP=${m.fp}, FN=${m.fn})`
  );
  console.log(
    `  Scope Guard (Off-Topic)    : ${m.scopeGuardBlocked}/${m.scopeGuardTotal} (Prompt Injections: ${m.injectionDetected}/${m.injectionTotal})`
  );
  console.log(
    `  Latency (avg / p50 / p95)  : ${m.avgLatencyMs.toFixed(1)}ms / ${m.p50LatencyMs.toFixed(1)}ms / ${m.p95LatencyMs.toFixed(1)}ms`
  );
  if (m.totalInputTokens > 0) {
    console.log(
      `  Input Tokens & Est. Cost   : ${m.totalInputTokens} total (${Math.round(m.avgInputTokens)}/turn) | $${m.estimatedCostUsd.toFixed(6)} run ($${m.estimatedCostPer1kTurnsUsd.toFixed(4)} / 1k turns)`
    );
  }
  console.log('  Per-Category Intent:');
  for (const [cat, stats] of Object.entries(m.perCategoryIntent)) {
    const pct = stats.total > 0 ? ((stats.correct / stats.total) * 100).toFixed(1) : '0.0';
    console.log(`    - ${cat.padEnd(24)} : ${stats.correct}/${stats.total} (${pct}%)`);
  }
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  workerFn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await workerFn(items[idx], idx);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, () => worker())
  );
  return results;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const absFixture = path.resolve(args.fixturePath);
  const fixture = JSON.parse(fs.readFileSync(absFixture, 'utf8')) as GoldenFixtureFile;
  const cases = args.limit ? fixture.cases.slice(0, args.limit) : fixture.cases;

  console.log(
    `[benchmark-decision-nlu] Loaded ${cases.length} golden case(s) from ${args.fixturePath} (offline=${args.offline})`
  );

  const regexOutcomes = cases.map((c) => evaluateRegexBaseline(c));
  const regexMetrics = aggregateMetrics(cases, regexOutcomes);
  printSummaryTable('Regex Baseline (extractCriteriaDeterministically)', regexMetrics);

  let decisionOutcomes: SingleModelOutcome[] | null = null;
  let decisionMetrics: AggregateMetrics | null = null;

  if (!args.offline) {
    if (!isDecisionApiConfigured()) {
      console.error(
        '\n[benchmark-decision-nlu] Decisions API is not configured (GEMINI_API_KEY missing or DECISION_API_ENABLED=false). Pass --offline to run regex baseline only.'
      );
      process.exit(1);
    }

    console.log(
      `\n[benchmark-decision-nlu] Running live gemini-decision-1 NLU across ${cases.length} case(s) (concurrency=${args.concurrency}, tpmBudget=${args.tpmBudget})...`
    );
    const tpmLimiter = new SlidingTpmLimiter(args.tpmBudget);
    let completed = 0;
    decisionOutcomes = await runPool(cases, args.concurrency, async (c) => {
      const outcome = await evaluateDecisionNlu(c, {
        timeoutMs: args.timeoutMs,
        maxRetries: 0,
        maxRateLimitRetries: args.maxRateLimitRetries,
        paceMs: args.paceMs,
        tpmLimiter,
        estTokensPerCall: 6_500,
      });
      completed += 1;
      if (completed % 10 === 0 || completed === cases.length) {
        console.log(
          `  ... progress ${completed}/${cases.length} (last=${c.id}, ok=${outcome.ok}, ${outcome.latencyMs}ms, tokens=${outcome.inputTokens}, retries=${outcome.rateLimitRetries ?? 0})`
        );
      }
      return outcome;
    });
    decisionMetrics = aggregateMetrics(cases, decisionOutcomes);
    printSummaryTable('Decision 1 NLU (runExploreDecisionNlu)', decisionMetrics);

    console.log('\n=== Head-to-Head Delta (Decision 1 vs Regex Baseline) ===');
    console.log(
      `  Intent Accuracy Delta      : ${(decisionMetrics.intentAccuracyPct - regexMetrics.intentAccuracyPct).toFixed(1)} pp`
    );
    console.log(
      `  Pure Q&A False-Mut Delta   : ${(decisionMetrics.pureQaFalseMutationPct - regexMetrics.pureQaFalseMutationPct).toFixed(1)} pp`
    );
    console.log(
      `  Closed-Set F1 Delta        : ${(decisionMetrics.f1Pct - regexMetrics.f1Pct).toFixed(1)} pp`
    );

    const mismatches = cases
      .map((c, idx) => ({ c, d: decisionOutcomes![idx], r: regexOutcomes[idx] }))
      .filter(({ d }) => !d.intentCorrect || d.falseMutation || d.fp > 0 || d.fn > 0 || !d.ok);

    if (mismatches.length > 0) {
      console.log(
        `\n[benchmark-decision-nlu] Decision 1 mismatches (${mismatches.length}/${cases.length}):`
      );
      for (const { c, d } of mismatches) {
        const expStr = d.expectedTokens.join(', ') || '(none)';
        const predStr = d.predictedTokens.join(', ') || '(none)';
        console.log(
          `  - ${c.id} [${c.category}/${c.language}] intent=${d.predictedIntent} (exp=${c.expectedIntent}, conf=${(d.turnIntentConfidence ?? 0).toFixed(2)})`
        );
        if (d.fp > 0 || d.fn > 0 || args.verbose) {
          console.log(`      exp : ${expStr}`);
          console.log(`      pred: ${predStr}`);
        }
        if (!d.ok) {
          console.log(`      err : ${d.fallbackReason}`);
        }
      }
    }
  }

  if (args.outPath) {
    const absOut = path.resolve(args.outPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(
      absOut,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          fixturePath: args.fixturePath,
          caseCount: cases.length,
          offline: args.offline,
          regexBaseline: regexMetrics,
          decisionNlu: decisionMetrics,
          cases: cases.map((c, idx) => ({
            id: c.id,
            category: c.category,
            language: c.language,
            regex: regexOutcomes[idx],
            decision: decisionOutcomes ? decisionOutcomes[idx] : null,
          })),
        },
        null,
        2
      )
    );
    console.log(`\n[benchmark-decision-nlu] Report written to ${args.outPath}`);
  }

  if (decisionMetrics && decisionMetrics.apiFailures > 0) {
    process.exit(1);
  }
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectEntry) {
  main().catch((err) => {
    console.error(
      '[benchmark-decision-nlu] Fatal error:',
      err instanceof Error ? err.message : String(err)
    );
    process.exit(1);
  });
}
