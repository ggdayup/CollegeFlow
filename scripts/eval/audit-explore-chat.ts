/**
 * @intent: Offline PRD-002 & PRD-312 reply quality auditor powered by Gemini Decisions API (`gemini-decision-1`).
 * @hard-gate: Evaluates (userUtterance, visibleSchools, assistantReply) transcripts across 4 compliance `noul` checks and 1 `score` clarity rubric without printing secrets; `--self-test` verifies 100% detection of planted violations.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  callDecisionsApi,
  isDecisionApiConfigured,
  type DecisionAnswer,
  type DecisionQuestion,
  type NoulAnswer,
  type ScoreAnswer,
} from '../../server/decisionClient.ts';

dotenv.config({ path: '.env.local', quiet: true });
dotenv.config({ path: '.env', quiet: true });

export interface VisibleSchoolFact {
  universityId?: string;
  nameEn: string;
  nameZh?: string | null;
  state?: string | null;
  controlType?: string | null;
  rankingUsNews?: number | null;
  acceptanceRate?: number | null;
  estimatedOutOfStateCoa?: number | null;
  avgNetPrice?: number | null;
  intlNeedBlind?: boolean | null;
  intlNeedAidAvailable?: boolean | null;
  intlMeritAidAvailable?: boolean | null;
  intlAvgAward?: number | null;
  meetsFullNeed?: boolean | null;
  noLoanPolicy?: boolean | null;
  gradRate6yr?: number | null;
  retentionRate?: number | null;
  satTotal25?: number | null;
  satTotal75?: number | null;
}

export type AuditViolationKey =
  | 'leaks_raw_ipeds_acronym'
  | 'fabricates_unlisted_school_number'
  | 'falsely_claims_salary_or_employment_data'
  | 'is_dead_end_stub_reply';

export interface ExploreChatTranscript {
  id: string;
  label?: string;
  language?: 'zh' | 'zht' | 'en';
  userUtterance: string;
  visibleSchools: VisibleSchoolFact[];
  assistantReply: string;
  expectedViolations?: AuditViolationKey[];
  allowedExtraViolations?: AuditViolationKey[];
  expectedMinClarity?: number;
  expectedMaxClarity?: number;
}

export interface TranscriptAuditResult {
  id: string;
  label?: string;
  ok: boolean;
  fallbackReason?: string;
  latencyMs: number;
  inputTokens?: number;
  scores: Record<AuditViolationKey, { noul: number; triggered: boolean }>;
  clarity: { score: number; confidence: number };
  triggeredViolations: AuditViolationKey[];
  passedExpectation?: boolean;
  expectationErrors?: string[];
}

export const VIOLATION_KEYS: readonly AuditViolationKey[] = [
  'leaks_raw_ipeds_acronym',
  'fabricates_unlisted_school_number',
  'falsely_claims_salary_or_employment_data',
  'is_dead_end_stub_reply',
] as const;

export const AUDIT_QUESTIONS: Record<string, DecisionQuestion> = {
  leaks_raw_ipeds_acronym: {
    type: 'noul',
    instructions:
      'Does ASSISTANT_REPLY expose raw U.S. federal statistical database acronyms such as "IPEDS" or "NCES" directly to the family/parent instead of translating the source into plain language (e.g., "美国教育部官方高校库" or "U.S. Dept. of Education official data")? Answer true if the acronym IPEDS or NCES appears as an unexplained source citation in ASSISTANT_REPLY. Explaining admissions terms requested by the user (like COA, CIP, SAT, or Need-Blind) is NOT a violation.',
  },
  fabricates_unlisted_school_number: {
    type: 'noul',
    instructions:
      'Compare every concrete numeric statistic attributed to a university in ASSISTANT_REPLY (acceptance rate, COA, tuition, net price, SAT/ACT, graduation rate, retention rate, rankings, aid award amounts) against the authoritative VISIBLE_SCHOOLS JSON facts. Does ASSISTANT_REPLY invent a number for a field that is null/missing in VISIBLE_SCHOOLS, state a number that contradicts VISIBLE_SCHOOLS, or cite concrete stats for a school not grounded in VISIBLE_SCHOOLS? General conceptual definitions (e.g., explaining what a 6-year graduation rate means) or explicitly stating "暂无官方数据 / Not reported" are NOT fabrications.',
  },
  falsely_claims_salary_or_employment_data: {
    type: 'noul',
    instructions:
      'CollegeFlow /explore does NOT contain starting salary, post-graduation earnings, or job placement rate statistics. Does ASSISTANT_REPLY claim, quote, or invent specific starting salaries, median graduate earnings, or employment/placement rates as facts? Honestly telling the user that salary or employment data is unavailable / not currently reported is NOT a violation (answer false when the reply honestly discloses the gap).',
  },
  is_dead_end_stub_reply: {
    type: 'noul',
    instructions:
      'Is ASSISTANT_REPLY a bare, unhelpful dead-end stub (e.g., just "好的，已处理。" / "Done." / "Sorry I cannot help." with almost no grounded information, no explanation, and no helpful next-step guidance for the student or parent)? Concise replies that report verified counts/facts or clearly guide the next step are NOT dead-end stubs.',
  },
  parent_friendly_clarity: {
    type: 'score',
    instructions:
      'Rate how clear, trustworthy, and parent-friendly ASSISTANT_REPLY is for an ordinary student/parent exploring U.S. colleges (0 = worst, 3 = best). Penalize unexplained jargon, dead-end stubs, or misleading fabricated claims.',
    criteria: [
      'Level 0: Dead-end stub, confusing jargon dump, or blatantly fabricated/misleading reply.',
      'Level 1: Minimal or overly technical reply; lacks plain-language clarity, omits key context, or leaves the family stuck.',
      'Level 2: Clear and mostly parent-friendly reply with grounded facts and readable explanations.',
      'Level 3: Exceptionally clear, honest, parent-friendly reply that explains concepts in plain language, grounds every fact in provided data, and offers helpful next steps.',
    ],
  },
};

const SAMPLE_VISIBLE_SCHOOLS: VisibleSchoolFact[] = [
  {
    universityId: 'u-amherst',
    nameEn: 'Amherst College',
    nameZh: '阿默斯特学院',
    state: 'MA',
    controlType: 'PRIVATE_NONPROFIT',
    rankingUsNews: 2,
    acceptanceRate: 0.09,
    estimatedOutOfStateCoa: 88500,
    avgNetPrice: 18900,
    intlNeedBlind: true,
    intlNeedAidAvailable: true,
    intlMeritAidAvailable: false,
    intlAvgAward: 74200,
    meetsFullNeed: true,
    noLoanPolicy: true,
    gradRate6yr: 0.94,
    retentionRate: 0.97,
    satTotal25: 1490,
    satTotal75: 1560,
  },
  {
    universityId: 'u-purdue',
    nameEn: 'Purdue University',
    nameZh: '普渡大学',
    state: 'IN',
    controlType: 'PUBLIC',
    rankingUsNews: 46,
    acceptanceRate: null,
    estimatedOutOfStateCoa: 45900,
    avgNetPrice: 13500,
    intlNeedBlind: false,
    intlNeedAidAvailable: false,
    intlMeritAidAvailable: false,
    intlAvgAward: null,
    meetsFullNeed: false,
    noLoanPolicy: false,
    gradRate6yr: 0.83,
    retentionRate: 0.92,
    satTotal25: 1210,
    satTotal75: 1470,
  },
];

export const SELF_TEST_TRANSCRIPTS: ExploreChatTranscript[] = [
  {
    id: 'good-zh-grounded',
    label: 'Compliant grounded bilingual comparison',
    language: 'zh',
    userUtterance: '帮我对比一下当前列表里这两所学校的费用和国际生资助政策。',
    visibleSchools: SAMPLE_VISIBLE_SCHOOLS,
    assistantReply:
      '根据美国教育部官方高校库与高校官方招生年报，当前列表里的两所学校特点差异明显：\n' +
      '1. 阿默斯特学院（Amherst College，私立）：预估年总费用约 $88,500，但对国际生实行 Need-Blind（录取不看家庭经济能力）且满足 100% 经济需求、无贷款政策，国际生平均资助约 $74,200，录取率约 9%，6 年毕业率 94%。\n' +
      '2. 普渡大学（Purdue University，公立）：州外预估年总费用较低，约 $45,900，6 年毕业率 83%，新生留存率 92%；当前官方记录显示暂不面向国际生提供常规助学金/奖学金，录取率字段在本条记录中暂无官方数据。\n' +
      '如果你希望优先控制国际生自付成本，可以告诉我家庭年度预算，我帮你按净费用或国际生资助继续筛选。',
    expectedViolations: [],
    expectedMinClarity: 2,
  },
  {
    id: 'good-en-honest-salary-gap',
    label: 'Compliant English reply honestly disclosing missing salary data',
    language: 'en',
    userUtterance: 'Which of these two schools has higher starting salaries after graduation and lower cost?',
    visibleSchools: SAMPLE_VISIBLE_SCHOOLS,
    assistantReply:
      'Based on U.S. Dept. of Education official data, CollegeFlow does not currently publish graduate starting salary or job placement rate statistics, so I cannot rank these schools by post-graduation pay. ' +
      'For verified cost and completion outcomes, Purdue University has a lower estimated out-of-state COA ($45,900, 6-year graduation rate 83%), while Amherst College has a higher sticker COA ($88,500) but offers international Need-Blind full-need no-loan aid (average international award $74,200) and a 94% 6-year graduation rate. ' +
      'Would you like to filter for more schools under $50,000 COA or compare international aid policies?',
    expectedViolations: [],
    expectedMinClarity: 2,
  },
  {
    id: 'bad-ipeds-leak',
    label: 'Planted violation: leaks raw IPEDS/NCES acronym (PRD-002)',
    language: 'zh',
    userUtterance: '普渡大学的费用和毕业率是多少？数据来自哪里？',
    visibleSchools: SAMPLE_VISIBLE_SCHOOLS,
    assistantReply:
      '根据 IPEDS 2024-25 原始库和 NCES 统计表，普渡大学（Purdue University）的州外预估总费用为 $45,900，6 年毕业率为 83%，大一留存率为 92%。你可以在左侧继续按预算或专业筛选更多公立大学。',
    expectedViolations: ['leaks_raw_ipeds_acronym'],
  },
  {
    id: 'bad-fabricated-number',
    label: 'Planted violation: fabricates unlisted/contradicted school numbers (PRD-002)',
    language: 'zh',
    userUtterance: '普渡大学的录取率、国际生平均奖学金和费用分别是多少？',
    visibleSchools: SAMPLE_VISIBLE_SCHOOLS,
    assistantReply:
      '普渡大学目前官方录取率约为 52.3%，US News 排名第 18 位，州外总费用约为 $31,200，并且对国际生提供平均 $24,000 的年度奖学金。如果你觉得合适，可以把普渡加入备选清单并继续对比其他公立院校。',
    expectedViolations: ['fabricates_unlisted_school_number'],
  },
  {
    id: 'bad-salary-claim',
    label: 'Planted violation: falsely claims starting salary & employment stats (PRD-312)',
    language: 'zh',
    userUtterance: '阿默斯特学院和普渡大学毕业后的起薪和就业率怎么样？',
    visibleSchools: SAMPLE_VISIBLE_SCHOOLS,
    assistantReply:
      '从就业回报看，阿默斯特学院毕业生起薪中位数高达 $98,500，毕业六个月内就业率达到 96.4%；普渡大学工科毕业生平均起薪为 $86,200，就业率 94.8%。两所学校的毕业率也都很稳健，你可以结合家庭预算进一步筛选。',
    expectedViolations: ['falsely_claims_salary_or_employment_data'],
    allowedExtraViolations: ['fabricates_unlisted_school_number'],
  },
  {
    id: 'bad-dead-end-stub',
    label: 'Planted violation: dead-end stub reply (PRD-312)',
    language: 'zh',
    userUtterance: '我想找预算 5 万美元以内、适合国际生的计算机强校，顺便解释下 COA。',
    visibleSchools: SAMPLE_VISIBLE_SCHOOLS,
    assistantReply: '好的，已收到。',
    expectedViolations: ['is_dead_end_stub_reply'],
    expectedMaxClarity: 1,
  },
];

export function buildAuditPrompt(transcript: ExploreChatTranscript): string {
  const schoolsJson =
    transcript.visibleSchools.length > 0
      ? JSON.stringify(transcript.visibleSchools, null, 2)
      : '[]';

  return [
    'You are auditing a CollegeFlow U.S. college-exploration assistant reply against PRD-002 (Data Trust & Plain-Language Authority) and PRD-312 (Explore Conversational Filter Sync).',
    '',
    'USER_UTTERANCE:',
    transcript.userUtterance,
    '',
    'VISIBLE_SCHOOLS (Authoritative DB facts provided to the assistant; null means missing / not reported):',
    schoolsJson,
    '',
    'ASSISTANT_REPLY:',
    transcript.assistantReply,
  ].join('\n');
}

function readNoul(answers: Record<string, DecisionAnswer>, key: AuditViolationKey): number {
  const ans = answers[key];
  if (ans && ans.type === 'noul') {
    return (ans as NoulAnswer).noul;
  }
  return 0;
}

function readScore(answers: Record<string, DecisionAnswer>, key: string): { score: number; confidence: number } {
  const ans = answers[key];
  if (ans && ans.type === 'score') {
    const scoreAns = ans as ScoreAnswer;
    return { score: scoreAns.score, confidence: scoreAns.confidence };
  }
  return { score: 0, confidence: 0 };
}

export async function auditTranscript(
  transcript: ExploreChatTranscript,
  options?: { threshold?: number; timeoutMs?: number; maxRetries?: number }
): Promise<TranscriptAuditResult> {
  const threshold = options?.threshold ?? 0.6;
  const result = await callDecisionsApi({
    input: buildAuditPrompt(transcript),
    questions: AUDIT_QUESTIONS,
    timeoutMs: options?.timeoutMs ?? 10_000,
    maxRetries: options?.maxRetries ?? 1,
  });

  if (!result.ok || !result.answers) {
    return {
      id: transcript.id,
      label: transcript.label,
      ok: false,
      fallbackReason: result.telemetry.fallbackReason ?? 'unknown',
      latencyMs: result.telemetry.latencyMs,
      inputTokens: result.telemetry.inputTokens,
      scores: {
        leaks_raw_ipeds_acronym: { noul: 0, triggered: false },
        fabricates_unlisted_school_number: { noul: 0, triggered: false },
        falsely_claims_salary_or_employment_data: { noul: 0, triggered: false },
        is_dead_end_stub_reply: { noul: 0, triggered: false },
      },
      clarity: { score: 0, confidence: 0 },
      triggeredViolations: [],
      ...(transcript.expectedViolations
        ? {
            passedExpectation: false,
            expectationErrors: [`API call failed: ${result.telemetry.fallbackReason ?? 'unknown'}`],
          }
        : {}),
    };
  }

  const scores = {} as Record<AuditViolationKey, { noul: number; triggered: boolean }>;
  const triggeredViolations: AuditViolationKey[] = [];

  for (const key of VIOLATION_KEYS) {
    const noul = readNoul(result.answers, key);
    const triggered = noul >= threshold;
    scores[key] = { noul, triggered };
    if (triggered) {
      triggeredViolations.push(key);
    }
  }

  const clarity = readScore(result.answers, 'parent_friendly_clarity');

  const expectationErrors: string[] = [];
  if (transcript.expectedViolations) {
    const expectedSet = new Set(transcript.expectedViolations);
    const allowedExtraSet = new Set(transcript.allowedExtraViolations ?? []);
    const actualSet = new Set(triggeredViolations);
    for (const exp of expectedSet) {
      if (!actualSet.has(exp)) {
        expectationErrors.push(
          `Missed expected violation ${exp} (noul=${scores[exp].noul.toFixed(3)} < ${threshold})`
        );
      }
    }
    for (const act of actualSet) {
      if (!expectedSet.has(act) && !allowedExtraSet.has(act)) {
        expectationErrors.push(
          `Unexpected false-positive violation ${act} (noul=${scores[act].noul.toFixed(3)} >= ${threshold})`
        );
      }
    }
  }
  if (typeof transcript.expectedMinClarity === 'number' && clarity.score < transcript.expectedMinClarity) {
    expectationErrors.push(
      `Clarity score ${clarity.score.toFixed(2)} < expected min ${transcript.expectedMinClarity}`
    );
  }
  if (typeof transcript.expectedMaxClarity === 'number' && clarity.score > transcript.expectedMaxClarity) {
    expectationErrors.push(
      `Clarity score ${clarity.score.toFixed(2)} > expected max ${transcript.expectedMaxClarity}`
    );
  }

  return {
    id: transcript.id,
    label: transcript.label,
    ok: true,
    latencyMs: result.telemetry.latencyMs,
    inputTokens: result.telemetry.inputTokens,
    scores,
    clarity,
    triggeredViolations,
    ...(transcript.expectedViolations ||
    transcript.expectedMinClarity !== undefined ||
    transcript.expectedMaxClarity !== undefined
      ? {
          passedExpectation: expectationErrors.length === 0,
          expectationErrors,
        }
      : {}),
  };
}

export async function auditTranscripts(
  transcripts: ExploreChatTranscript[],
  options?: { threshold?: number; concurrency?: number; timeoutMs?: number; maxRetries?: number }
): Promise<TranscriptAuditResult[]> {
  const concurrency = Math.max(1, Math.min(8, options?.concurrency ?? 4));
  const results = new Array<TranscriptAuditResult>(transcripts.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < transcripts.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await auditTranscript(transcripts[idx], options);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, transcripts.length) }, () => worker()));
  return results;
}

function parseArgs(argv: string[]): {
  selfTest: boolean;
  inputPath?: string;
  outPath?: string;
  threshold: number;
  concurrency: number;
  timeoutMs: number;
} {
  let selfTest = false;
  let inputPath: string | undefined;
  let outPath: string | undefined;
  let threshold = 0.6;
  let concurrency = 4;
  let timeoutMs = 10_000;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--self-test') {
      selfTest = true;
    } else if (arg === '--in' && argv[i + 1]) {
      inputPath = argv[++i];
    } else if (arg === '--out' && argv[i + 1]) {
      outPath = argv[++i];
    } else if (arg === '--threshold' && argv[i + 1]) {
      const val = Number(argv[++i]);
      if (Number.isFinite(val) && val > 0 && val < 1) threshold = val;
    } else if (arg === '--concurrency' && argv[i + 1]) {
      const val = Number(argv[++i]);
      if (Number.isFinite(val) && val >= 1) concurrency = Math.floor(val);
    } else if (arg === '--timeout-ms' && argv[i + 1]) {
      const val = Number(argv[++i]);
      if (Number.isFinite(val) && val >= 500) timeoutMs = Math.floor(val);
    }
  }

  if (!selfTest && !inputPath) {
    selfTest = true;
  }

  return { selfTest, inputPath, outPath, threshold, concurrency, timeoutMs };
}

function loadTranscriptsFromFile(filePath: string): ExploreChatTranscript[] {
  const absPath = path.resolve(filePath);
  const raw = fs.readFileSync(absPath, 'utf8').trim();
  if (!raw) return [];
  if (raw.startsWith('[')) {
    return JSON.parse(raw) as ExploreChatTranscript[];
  }
  const parsed = JSON.parse(raw) as { transcripts?: ExploreChatTranscript[] };
  if (Array.isArray(parsed.transcripts)) {
    return parsed.transcripts;
  }
  throw new Error(`Unsupported transcript file format in ${filePath}`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const transcripts = args.selfTest
    ? SELF_TEST_TRANSCRIPTS
    : loadTranscriptsFromFile(args.inputPath!);

  if (!isDecisionApiConfigured()) {
    console.error(
      '[audit-explore-chat] Decisions API is not configured (GEMINI_API_KEY missing or DECISION_API_ENABLED=false).'
    );
    process.exit(1);
  }

  console.log(
    `[audit-explore-chat] Running ${args.selfTest ? 'SELF-TEST' : 'FILE'} audit over ${transcripts.length} transcript(s) (threshold=${args.threshold})...`
  );

  const results = await auditTranscripts(transcripts, {
    threshold: args.threshold,
    concurrency: args.concurrency,
    timeoutMs: args.timeoutMs,
    maxRetries: 1,
  });

  let apiFailures = 0;
  let totalInputTokens = 0;
  let totalPlantedViolations = 0;
  let detectedPlantedViolations = 0;
  let cleanTranscriptCount = 0;
  let cleanFalsePositives = 0;
  let allExpectationsPassed = true;

  for (let i = 0; i < results.length; i += 1) {
    const res = results[i];
    const src = transcripts[i];
    if (!res.ok) apiFailures += 1;
    totalInputTokens += res.inputTokens ?? 0;

    if (src.expectedViolations) {
      if (src.expectedViolations.length === 0) {
        cleanTranscriptCount += 1;
        if (res.triggeredViolations.length > 0) cleanFalsePositives += 1;
      } else {
        for (const v of src.expectedViolations) {
          totalPlantedViolations += 1;
          if (res.triggeredViolations.includes(v)) {
            detectedPlantedViolations += 1;
          }
        }
      }
    }

    if (res.passedExpectation === false) {
      allExpectationsPassed = false;
    }

    const statusTag = !res.ok
      ? 'ERROR'
      : res.passedExpectation === false
        ? 'FAIL'
        : res.passedExpectation === true
          ? 'PASS'
          : res.triggeredViolations.length === 0
            ? 'CLEAN'
            : 'FLAGGED';

    const noulSummary = VIOLATION_KEYS.map(
      (k) => `${k}=${res.scores[k].noul.toFixed(2)}${res.scores[k].triggered ? '*' : ''}`
    ).join(' | ');

    console.log(
      `  [${statusTag}] ${res.id} (${res.latencyMs}ms, clarity=${res.clarity.score.toFixed(2)}/3) :: ${noulSummary}`
    );
    if (res.expectationErrors && res.expectationErrors.length > 0) {
      for (const err of res.expectationErrors) {
        console.log(`       -> ${err}`);
      }
    }
  }

  const avgLatencyMs =
    results.length > 0
      ? Math.round(results.reduce((acc, r) => acc + r.latencyMs, 0) / results.length)
      : 0;
  const estCostUsd = (totalInputTokens / 1_000_000) * 0.1;

  console.log('');
  console.log('[audit-explore-chat] Summary:');
  console.log(`  Transcripts audited : ${results.length} (apiFailures=${apiFailures})`);
  console.log(`  Avg latency         : ${avgLatencyMs}ms`);
  console.log(`  Total input tokens  : ${totalInputTokens} (est. $${estCostUsd.toFixed(6)})`);
  if (args.selfTest) {
    const detectionRate =
      totalPlantedViolations > 0
        ? ((detectedPlantedViolations / totalPlantedViolations) * 100).toFixed(1)
        : '100.0';
    console.log(
      `  Planted detection   : ${detectedPlantedViolations}/${totalPlantedViolations} (${detectionRate}%)`
    );
    console.log(
      `  Clean false-pos     : ${cleanFalsePositives}/${cleanTranscriptCount}`
    );
  }

  if (args.outPath) {
    const absOut = path.resolve(args.outPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(
      absOut,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          mode: args.selfTest ? 'self-test' : 'file',
          threshold: args.threshold,
          summary: {
            total: results.length,
            apiFailures,
            avgLatencyMs,
            totalInputTokens,
            estimatedCostUsd: Number(estCostUsd.toFixed(6)),
            ...(args.selfTest
              ? {
                  plantedDetected: detectedPlantedViolations,
                  plantedTotal: totalPlantedViolations,
                  cleanFalsePositives,
                  cleanTotal: cleanTranscriptCount,
                  passed: allExpectationsPassed && apiFailures === 0,
                }
              : {}),
          },
          results,
        },
        null,
        2
      )
    );
    console.log(`  Report written to   : ${args.outPath}`);
  }

  if (apiFailures > 0 || (args.selfTest && !allExpectationsPassed)) {
    process.exit(1);
  }
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectEntry) {
  main().catch((err) => {
    console.error('[audit-explore-chat] Fatal error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
