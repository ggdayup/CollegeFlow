/**
 * @intent: Conversational admissions discovery, `/explore` filter-sync, and PRD-313 Adaptive Guided Discovery Tree orchestrator for POST /api/explore/chat (Gemini Decision 1 pre-router/closed-set NLU + live-DB 7-axis split engine + OpenAI-compatible LLM + guided bilingual fallback, PRD-309, PRD-312, PRD-313, PRD-603).
 * @hard-gate: Sanitize all extracted criteria at the boundary and verify counts strictly against PostgreSQL; never fabricate university stats; block prompt-injection/off-topic abuse before generative LLM; keep pure terminology/school-comparison/concept-explanation Q&A and qualitative-anxiety probes strictly non-mutating; execute structured `pillAction` clicks deterministically with zero drift; fail open to deterministic rules & bilingual guided discovery if Decision 1 or generative LLM fails or times out.
 * @rejected: Never return unverified LLM school counts, never auto-mutate filters from qualitative anxiety probes, and never throw unhandled LLM/Decision API errors to block exploration.
 */
import type {
  AidPerspective,
  DiscoveryActionPill,
  DiscoveryChatRequest,
  DiscoveryChatResponse,
  DiscoveryChatSurface,
  DiscoveryCriteriaDelta,
  DiscoveryGuidanceStage,
  DiscoveryPillActionPayload,
  DiscoveryPreviewResponse,
  ExtractedExploreCriteria,
  GuidedSplitAxis,
  QualitativeAnxietyTag,
} from '../src/types/explore.ts';
import {
  DECISION_NLU_THRESHOLDS,
  runExploreDecisionNlu,
  type ExploreDecisionNluInput,
  type ExploreDecisionResult,
} from './exploreDecisionNlu.ts';
import {
  countActiveDimensions,
  detectDeterministicPromptInjectionOrAbuse,
  detectLanguage,
  extractCriteriaDeterministically,
  mergeCriteria,
  normalizeCatalogContext,
  sanitizeCriteria,
  type ChatLanguage,
  type DeterministicExtraction,
  type ExploreCatalogProvenanceContext,
  type HydratedVisibleSchool,
  type NonUsRegionCode,
  type PreviewCriteriaMatchesFn,
  type TerminologyTopic,
} from './exploreDeterministicNlu.ts';
import {
  buildDefaultSuggestions,
  buildFastSyncExploreReply,
  buildGuidedAdvice,
  buildScopeGuardReply,
  buildSystemPrompt,
  buildUntrustedCriteriaContextMessage,
  buildZeroMatchRelaxationSuggestions,
  computeCriteriaDelta,
  ensureNonDeadEndReply,
} from './exploreChatCopy.ts';
import { localizeZhText } from '../src/utils/exploreDisplay.ts';
import {
  ALL_GUIDED_SPLIT_AXES,
  buildDeterministicGuidedSplitReply,
  buildGuidedActionPills,
  detectActiveAxes,
  determineGuidanceStage,
  inferAnxietyHeuristically,
  inferConceptExplanationHeuristically,
  inferIndifferenceHeuristically,
  resolveEffectiveAidPerspective,
  scoreAndSelectNextSplitAxis,
  type GuidedSplitStats,
  type ScoredGuidedAxis,
} from './exploreGuidedTree.ts';
import {
  estimateExploreTurnTokens,
  type ExploreQuotaReservation,
} from './exploreQuota.ts';
import type { BoundedConcurrencyLimiter } from './security.ts';

export * from './exploreDeterministicNlu.ts';
export * from './exploreChatCopy.ts';

export function sanitizeLlmReply(reply: string, language: ChatLanguage): string {
  let cleaned = reply;
  // Preserve markdown link label while stripping outbound https?:// URLs (PRD-002)
  cleaned = cleaned.replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/gi, '$1');
  cleaned = cleaned.replace(/https?:\/\/\S+/gi, '');
  // Scrub potential prompt-boundary tags or secret tokens
  cleaned = cleaned.replace(/<\/?untrusted_criteria_json>/gi, '');
  cleaned = cleaned.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]');
  cleaned = cleaned.replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED]');
  cleaned = cleaned.replace(/(?:CURRENT ACCUMULATED CRITERIA|SURFACE MODE:|CONVERSATION RULES:|VALID 2-DIGIT CIP MAJOR CODES)/gi, '');
  cleaned = cleaned.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!cleaned) {
    return language === 'en'
      ? 'Let us keep narrowing down U.S. undergraduate programs using official admissions, cost, and financial aid data.'
      : language === 'zht'
        ? '我們可以繼續依官方錄取、費用與獎助學金數據篩選合適的美國本科院校。'
        : '我们可以继续结合官方录取、费用与奖助学金数据为您筛选合适的美国本科院校。';
  }
  return cleaned;
}

export function selectBoundedLlmHistory(
  messages: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const recent = messages.slice(-12);
  let assistantKept = 0;
  const selectedReversed: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const m = recent[i];
    if (m.role === 'user') {
      selectedReversed.push({ role: 'user', content: m.content.slice(0, 1500) });
    } else if (m.role === 'assistant' && assistantKept < 2) {
      assistantKept += 1;
      selectedReversed.push({ role: 'assistant', content: m.content.slice(0, 400) });
    }
  }
  return selectedReversed.reverse();
}

const DEFAULT_LLM_TIMEOUT_MS = 45_000;
const DEFAULT_LLM_MODEL = 'ggdayup/free/good';
const VALID_GUIDED_AXIS_SET = new Set<GuidedSplitAxis>(ALL_GUIDED_SPLIT_AXES);

function resolveLlmTimeoutMs(): number {
  const raw = Number(process.env.LLM_TIMEOUT_MS);
  return Number.isFinite(raw) && raw >= 3_000 && raw <= 120_000 ? Math.round(raw) : DEFAULT_LLM_TIMEOUT_MS;
}

export interface ParsedLlmPayload {
  reply: string;
  suggestedReplies: string[];
  criteriaPatch: ExtractedExploreCriteria;
  rawOnlyRankedFalse: boolean;
  rawMeritAidFalse: boolean;
  rawSortDefault: boolean;
  clearFields: string[];
  readyToExplore: boolean;
}

function extractFirstJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

export function parseLlmJsonPayload(rawText: string): ParsedLlmPayload | null {
  let cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (cleaned.toLowerCase().startsWith('<think>')) {
    const jsonStart = cleaned.indexOf('{');
    if (jsonStart !== -1) cleaned = cleaned.slice(jsonStart);
  }
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const extracted = extractFirstJsonObject(cleaned);
    if (!extracted) return null;
    try { parsed = JSON.parse(extracted); } catch { return null; }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.reply !== 'string' || obj.reply.trim().length === 0) return null;

  const suggestedReplies = Array.isArray(obj.suggestedReplies)
    ? obj.suggestedReplies
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim().slice(0, 48))
        .filter((s) => s.length > 0)
        .slice(0, 3)
    : [];
  const clearFields = Array.isArray(obj.clearFields)
    ? obj.clearFields.filter((s): s is string => typeof s === 'string').map((s) => s.trim()).filter(Boolean)
    : [];
  const rawPatch =
    obj.criteriaPatch && typeof obj.criteriaPatch === 'object' && !Array.isArray(obj.criteriaPatch)
      ? (obj.criteriaPatch as Record<string, unknown>)
      : {};

  return {
    reply: obj.reply.trim(),
    suggestedReplies,
    criteriaPatch: sanitizeCriteria(rawPatch),
    rawOnlyRankedFalse: rawPatch.onlyRanked === false,
    rawMeritAidFalse: rawPatch.meritAid === false,
    rawSortDefault: rawPatch.sort === 'default',
    clearFields,
    readyToExplore: obj.readyToExplore === true,
  };
}

const SIMPLE_SAFETY_FIELDS: ReadonlyArray<
  readonly [key: keyof ExtractedExploreCriteria, clearKeys: readonly string[]]
> = [
  ['cip', ['cip']], ['control', ['control']],
  ['usnCategories', ['usnCategories', 'usnCategory']],
  ['minCoa', ['minCoa', 'coa']], ['maxCoa', ['maxCoa', 'coa']],
  ['acceptTiers', ['acceptTiers', 'acceptTier']],
  ['satMin', ['satMin', 'satRange']], ['satMax', ['satMax', 'satRange']],
  ['actMin', ['actMin', 'actRange']], ['actMax', ['actMax', 'actRange']],
  ['sizes', ['sizes', 'size']], ['nicheGrades', ['nicheGrades', 'nicheGrade']],
  ['gradRateMin', ['gradRateMin']], ['retentionMin', ['retentionMin']],
  ['rankMax', ['rankMax']], ['majorRankingSource', ['majorRankingSource']],
  ['princetonTopics', ['princetonTopics', 'princetonTopic']],
  ['aidPerspective', ['aidPerspective']], ['aidPolicies', ['aidPolicies', 'aidPolicy', 'aid']],
  ['meritAid', ['meritAid', 'aid']], ['minAvgAid', ['minAvgAid', 'aid']],
  ['minNetPrice', ['minNetPrice', 'netPrice', 'aid']],
  ['maxNetPrice', ['maxNetPrice', 'netPrice', 'aid']],
];

function applySafetyNetNlu(
  llmPatch: ExtractedExploreCriteria,
  llmClearFields: string[],
  nlu: DeterministicExtraction
): { safetyPatch: ExtractedExploreCriteria; effectiveClearFields: string[] } {
  const cleared = new Set(llmClearFields);
  const llmRec = llmPatch as Record<string, unknown>;
  for (const field of nlu.clearFields) {
    if (field === 'all' || llmRec[field] === undefined) cleared.add(field);
  }
  const effectiveClearFields = Array.from(cleared);
  if (cleared.has('all') || cleared.has('*')) return { safetyPatch: {}, effectiveClearFields };

  const safety: ExtractedExploreCriteria = {};
  const nluRec = nlu.patch as Record<string, unknown>;
  const safetyRec = safety as Record<string, unknown>;
  const hasCleared = (...keys: readonly string[]) => keys.some((k) => cleared.has(k));

  for (const [key, clearKeys] of SIMPLE_SAFETY_FIELDS) {
    if (!llmRec[key] && nluRec[key] && !hasCleared(...clearKeys)) safetyRec[key] = nluRec[key];
  }

  let appliedLocation = false;
  if (!llmPatch.states && !llmPatch.regions && nlu.patch.states && !hasCleared('states', 'state', 'location')) {
    safety.states = nlu.patch.states;
    appliedLocation = true;
  }
  if (!llmPatch.regions && !llmPatch.states && nlu.patch.regions && !hasCleared('regions', 'region', 'location')) {
    safety.regions = nlu.patch.regions;
    appliedLocation = true;
  }
  if (appliedLocation && !llmPatch.regionNote && nlu.patch.regionNote && !cleared.has('regionNote')) {
    safety.regionNote = nlu.patch.regionNote;
  }
  if (!llmPatch.onlyRanked && !llmPatch.rankMax && nlu.patch.onlyRanked && !cleared.has('onlyRanked')) {
    safety.onlyRanked = nlu.patch.onlyRanked;
  }
  if (!llmPatch.sort && !llmPatch.sortBy && nlu.patch.sort && !cleared.has('sort')) {
    safety.sort = nlu.patch.sort;
  }
  if (nlu.patch.nonUsRegionsMentioned && !cleared.has('nonUsRegionsMentioned')) {
    safety.nonUsRegionsMentioned = nlu.patch.nonUsRegionsMentioned;
  }
  if (
    !llmPatch.focusNotes?.length &&
    nlu.patch.focusNotes?.length &&
    !cleared.has('focusNotes')
  ) {
    safety.focusNotes = nlu.patch.focusNotes;
  }

  if (nlu.patch.background && !cleared.has('background')) {
    const bg: NonNullable<ExtractedExploreCriteria['background']> = {};
    const llmBg = llmPatch.background;
    const nluBg = nlu.patch.background;
    if (!llmBg?.sat && nluBg.sat && !hasCleared('background.sat', 'sat')) bg.sat = nluBg.sat;
    if (!llmBg?.act && nluBg.act && !hasCleared('background.act', 'act')) bg.act = nluBg.act;
    if (
      !llmBg?.annualBudgetUsd &&
      nluBg.annualBudgetUsd &&
      !hasCleared('background.annualBudgetUsd', 'annualBudgetUsd', 'budget')
    ) {
      bg.annualBudgetUsd = nluBg.annualBudgetUsd;
    }
    if (Object.keys(bg).length > 0) safety.background = bg;
  }

  return { safetyPatch: safety, effectiveClearFields };
}

export interface LlmCallUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

export interface LlmCallResult {
  payload: ParsedLlmPayload;
  model: string;
  usage?: LlmCallUsage;
}

async function callOpenAiCompatibleLlm(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  currentCriteria: ExtractedExploreCriteria,
  language: ChatLanguage,
  catalogContext: ExploreCatalogProvenanceContext,
  surface: DiscoveryChatSurface,
  visibleSchools?: HydratedVisibleSchool[],
  guidedPromptAddon?: string,
  externalSignal?: AbortSignal,
): Promise<LlmCallResult | null> {
  const baseUrl = process.env.LLM_BASE_URL?.trim();
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!baseUrl || !apiKey) return null;
  if (externalSignal?.aborted) return null;

  const model = process.env.LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;
  const endpoint = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const basePrompt = buildSystemPrompt(currentCriteria, language, catalogContext, surface, visibleSchools);
  const systemPrompt = guidedPromptAddon ? `${basePrompt}\n\n${guidedPromptAddon}` : basePrompt;
  const criteriaContextMsg = buildUntrustedCriteriaContextMessage(currentCriteria);
  const recentMessages = selectBoundedLlmHistory(messages);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), resolveLlmTimeoutMs());
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  const fallbackNull = (msg: string) => {
    console.warn(`[ExploreChat] ${msg}, falling back to guided mode`);
    return null;
  };

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        max_tokens: 1100,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: criteriaContextMsg },
          ...recentMessages,
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) return fallbackNull(`LLM HTTP ${response.status}`);

    const data = (await response.json()) as {
      model?: string;
      usage?: LlmCallUsage;
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const rawContent = data?.choices?.[0]?.message?.content;
    if (typeof rawContent !== 'string' || !rawContent.trim()) return fallbackNull('LLM returned empty content');

    const parsed = parseLlmJsonPayload(rawContent);
    if (!parsed) return fallbackNull('LLM output failed JSON parsing');
    return { payload: parsed, model: data.model || model, usage: data.usage };
  } catch (err) {
    return fallbackNull(`LLM request failed (${err instanceof Error ? err.message : String(err)})`);
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export type SplitStatsFn = (criteria: ExtractedExploreCriteria) => Promise<GuidedSplitStats>;

export interface ExploreChatQuotaGate {
  reserve: (estimatedUnits: number) => Promise<ExploreQuotaReservation>;
}

export interface HandleDiscoveryChatOptions {
  decisionNluFn?: (input: ExploreDecisionNluInput) => Promise<ExploreDecisionResult>;
  llmCallFn?: (
    messages: Array<{ role: 'user' | 'assistant'; content: string }>,
    currentCriteria: ExtractedExploreCriteria,
    language: ChatLanguage,
    catalogContext: ExploreCatalogProvenanceContext,
    surface: DiscoveryChatSurface,
    visibleSchools?: HydratedVisibleSchool[],
    guidedPromptAddon?: string,
    signal?: AbortSignal,
  ) => Promise<LlmCallResult | null>;
  splitStatsFn?: SplitStatsFn;
  signal?: AbortSignal;
  quotaGate?: ExploreChatQuotaGate;
  concurrencyLimiter?: BoundedConcurrencyLimiter;
}

function isExploreFastFilterBypassEnabled(): boolean {
  const raw = (process.env.EXPLORE_FAST_FILTER_BYPASS ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function mergeUniqueArray<T extends string>(a?: T[], b?: T[]): T[] | undefined {
  const merged = Array.from(new Set([...(a ?? []), ...(b ?? [])]));
  return merged.length > 0 ? merged : undefined;
}

function sanitizeGuidedAxis(raw: unknown): GuidedSplitAxis | null {
  return typeof raw === 'string' && VALID_GUIDED_AXIS_SET.has(raw as GuidedSplitAxis)
    ? (raw as GuidedSplitAxis)
    : null;
}

function sanitizeSkippedAxes(raw: unknown): GuidedSplitAxis[] {
  if (!Array.isArray(raw)) return [];
  const out: GuidedSplitAxis[] = [];
  const seen = new Set<GuidedSplitAxis>();
  for (const item of raw) {
    const axis = sanitizeGuidedAxis(item);
    if (!axis || seen.has(axis)) continue;
    seen.add(axis);
    out.push(axis);
  }
  return out;
}

function removeResolvedAxesFromSkipped(
  skippedAxes: readonly GuidedSplitAxis[],
  criteria: ExtractedExploreCriteria,
  explicitResolvedAxis?: GuidedSplitAxis | null
): GuidedSplitAxis[] {
  const activeSet = new Set<GuidedSplitAxis>(detectActiveAxes(criteria));
  if (explicitResolvedAxis) activeSet.add(explicitResolvedAxis);
  return skippedAxes.filter((axis) => !activeSet.has(axis));
}

function tightenSplitPatchMonotonically(
  base: ExtractedExploreCriteria,
  patch: ExtractedExploreCriteria
): ExtractedExploreCriteria {
  const adjusted: ExtractedExploreCriteria = { ...patch };
  if (typeof base.maxCoa === 'number' && typeof adjusted.maxCoa === 'number') {
    adjusted.maxCoa = Math.min(base.maxCoa, adjusted.maxCoa);
  }
  if (typeof base.minCoa === 'number' && typeof adjusted.minCoa === 'number') {
    adjusted.minCoa = Math.max(base.minCoa, adjusted.minCoa);
  }
  if (typeof base.maxNetPrice === 'number' && typeof adjusted.maxNetPrice === 'number') {
    adjusted.maxNetPrice = Math.min(base.maxNetPrice, adjusted.maxNetPrice);
  }
  if (typeof base.minNetPrice === 'number' && typeof adjusted.minNetPrice === 'number') {
    adjusted.minNetPrice = Math.max(base.minNetPrice, adjusted.minNetPrice);
  }
  if (typeof base.gradRateMin === 'number' && typeof adjusted.gradRateMin === 'number') {
    adjusted.gradRateMin = Math.max(base.gradRateMin, adjusted.gradRateMin);
  }
  if (typeof base.retentionMin === 'number' && typeof adjusted.retentionMin === 'number') {
    adjusted.retentionMin = Math.max(base.retentionMin, adjusted.retentionMin);
  }
  return adjusted;
}

const HARD_FILTER_PATCH_KEYS: ReadonlyArray<keyof ExtractedExploreCriteria> = [
  'q',
  'cip',
  'states',
  'regions',
  'control',
  'usnCategories',
  'minCoa',
  'maxCoa',
  'acceptTiers',
  'satMin',
  'satMax',
  'actMin',
  'actMax',
  'sizes',
  'nicheGrades',
  'gradRateMin',
  'retentionMin',
  'rankMax',
  'onlyRanked',
  'majorRankingSource',
  'princetonTopics',
  'aidPolicies',
  'meritAid',
  'minNetPrice',
  'maxNetPrice',
  'minAvgAid',
  'sort',
  'sortBy',
];

function hasAnyHardFilterPatch(patch: ExtractedExploreCriteria): boolean {
  const rec = patch as Record<string, unknown>;
  return HARD_FILTER_PATCH_KEYS.some((key) => {
    const val = rec[key];
    if (val === undefined || val === null) return false;
    if (Array.isArray(val)) return val.length > 0;
    return true;
  });
}

function hasExplicitHardFilterCommand(text: string): boolean {
  return /帮我筛|幫我篩|给我筛|給我篩|筛选|篩選|过滤|過濾|只要|只看|加上|去掉|取消|清空|重置|排序|以内|以內|以下|以上|不超过|不超過|低于|低於|高于|高於|至少|每年预算|每年預算|一年预算|一年預算|\bfilter\s+by\b|\bshow\s+me\s+(?:only|schools|universities)\b|\bonly\s+show\b|\bsort\s+by\b|\bunder\s+\$|\bbelow\s+\$|\bmax\s+\$|\btop\s+\d+/i.test(
    text
  );
}

function hasExplicitNumericOrLocationFilter(patch: ExtractedExploreCriteria, text: string): boolean {
  if (
    patch.states?.length ||
    patch.regions?.length ||
    patch.rankMax != null ||
    patch.satMin != null ||
    patch.satMax != null ||
    patch.actMin != null ||
    patch.actMax != null ||
    patch.background?.sat != null ||
    patch.background?.act != null ||
    patch.maxNetPrice != null ||
    patch.minNetPrice != null ||
    patch.minAvgAid != null ||
    patch.aidPolicies?.length ||
    patch.q
  ) {
    return true;
  }
  if (
    (patch.maxCoa != null || patch.minCoa != null) &&
    /每年|一年|年预算|年預算|annual|per\s+year|\/yr|以内|以內|以下|不超过|不超過|under\s+\$|below\s+\$/i.test(
      text
    )
  ) {
    return true;
  }
  return false;
}

function isPureQualitativeAnxietyTurn(params: {
  primaryAnxiety: QualitativeAnxietyTag | null;
  decisionNlu: ExploreDecisionResult;
  detNlu: DeterministicExtraction;
  latestUserMsg: string;
}): boolean {
  const { primaryAnxiety, decisionNlu, detNlu, latestUserMsg } = params;
  if (!primaryAnxiety) return false;

  if (decisionNlu.ok) {
    if (hasAnyHardFilterPatch(decisionNlu.patch) || decisionNlu.clearFields.length > 0) {
      return false;
    }
    if (hasExplicitNumericOrLocationFilter(detNlu.patch, latestUserMsg)) {
      return false;
    }
    if (
      decisionNlu.parentClarityStage === 'vague_anxiety' ||
      decisionNlu.turnIntent === 'general_admissions_chat' ||
      (!hasExplicitHardFilterCommand(latestUserMsg) &&
        decisionNlu.turnIntent !== 'filter_mutate' &&
        decisionNlu.turnIntent !== 'mixed_qa_and_filter')
    ) {
      return true;
    }
    return false;
  }

  // Fail-open heuristic mode when Decision 1 is unavailable
  if (hasExplicitHardFilterCommand(latestUserMsg)) return false;
  if (hasExplicitNumericOrLocationFilter(detNlu.patch, latestUserMsg)) return false;
  if (detNlu.patch.cip && primaryAnxiety !== 'undecided_major') return false;
  return true;
}

function didTurnApplyStructuredSplit(
  before: ExtractedExploreCriteria,
  after: ExtractedExploreCriteria
): boolean {
  const beforeAxes = detectActiveAxes(before);
  const afterAxes = detectActiveAxes(after);
  if (afterAxes.length > beforeAxes.length) return true;
  const splitKeys: ReadonlyArray<keyof ExtractedExploreCriteria> = [
    'cip',
    'states',
    'regions',
    'control',
    'usnCategories',
    'minCoa',
    'maxCoa',
    'acceptTiers',
    'sizes',
    'gradRateMin',
    'retentionMin',
    'rankMax',
    'onlyRanked',
    'aidPolicies',
    'meritAid',
    'minNetPrice',
    'maxNetPrice',
    'minAvgAid',
  ];
  return splitKeys.some(
    (key) => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)
  );
}

function computeReadyToExplore(params: {
  surface: DiscoveryChatSurface;
  matchCount: number;
  effectiveSplitTurns: number;
  guidanceStage: DiscoveryGuidanceStage;
  criteria: ExtractedExploreCriteria;
  userTurnCount: number;
  llmReadyFlag?: boolean;
  hasSplitStats: boolean;
}): boolean {
  const {
    surface,
    matchCount,
    effectiveSplitTurns,
    guidanceStage,
    criteria,
    userTurnCount,
    llmReadyFlag = false,
    hasSplitStats,
  } = params;
  if (matchCount <= 0) return false;
  if (surface === 'home') {
    if (hasSplitStats) {
      return matchCount <= 50 || effectiveSplitTurns >= 3 || guidanceStage === 'converged';
    }
    const activeCount = countActiveDimensions(criteria);
    return (
      matchCount <= 50 ||
      effectiveSplitTurns >= 3 ||
      (llmReadyFlag && (activeCount >= 1 || userTurnCount >= 2)) ||
      activeCount >= 2
    );
  }
  return (
    countActiveDimensions(criteria) >= 1 ||
    effectiveSplitTurns >= 1 ||
    userTurnCount >= 2 ||
    llmReadyFlag
  );
}

function resolveActiveSplitAxisFromPills(params: {
  actionPills: readonly DiscoveryActionPill[];
  selectedAxis: ScoredGuidedAxis | null;
  explainAxis?: GuidedSplitAxis | null;
  guidanceStage: DiscoveryGuidanceStage;
}): GuidedSplitAxis | null {
  const { actionPills, selectedAxis, explainAxis, guidanceStage } = params;
  if (explainAxis) return explainAxis;
  if (guidanceStage === 'zero_match' || guidanceStage === 'compare') return null;

  const proxySkipAxis = actionPills.find((p) => p.kind === 'proxy_split')
    ? (actionPills.find((p) => p.kind === 'skip')?.skipAxis ??
      actionPills.find((p) => p.kind === 'proxy_split')?.axis ??
      null)
    : null;
  if (proxySkipAxis) return proxySkipAxis;

  if (guidanceStage === 'exploring' && selectedAxis) {
    return selectedAxis.axis;
  }
  if (guidanceStage === 'converged') {
    return actionPills.find((p) => p.kind === 'split')?.axis ?? null;
  }
  return selectedAxis?.axis ?? null;
}

function buildGuidedPromptAddon(params: {
  language: ChatLanguage;
  surface: DiscoveryChatSurface;
  matchCount: number;
  guidanceStage: DiscoveryGuidanceStage;
  selectedAxis: ScoredGuidedAxis | null;
  actionPills: readonly DiscoveryActionPill[];
  skippedAxes: readonly GuidedSplitAxis[];
  explainAxis?: GuidedSplitAxis | null;
  primaryAnxiety?: QualitativeAnxietyTag | null;
  isPureQualitativeAnxiety?: boolean;
}): string {
  const {
    language,
    surface,
    matchCount,
    guidanceStage,
    selectedAxis,
    actionPills,
    skippedAxes,
    explainAxis,
    primaryAnxiety,
    isPureQualitativeAnxiety,
  } = params;

  const lines: string[] = [
    `PRD-313 ADAPTIVE GUIDED DISCOVERY CONTEXT (LIVE POSTGRESQL COUNTS — DO NOT CONTRADICT):`,
    `- Current verified matching schools: ${matchCount}`,
    `- Guidance stage: ${guidanceStage} (surface: ${surface})`,
  ];

  if (skippedAxes.length > 0) {
    lines.push(
      `- SKIPPED AXES (parent already said no preference / skipped — DO NOT re-ask these dimensions): ${skippedAxes.join(', ')}`
    );
  }

  if (explainAxis) {
    lines.push(
      `- MODE: CONCEPT EXPLANATION for axis "${explainAxis}". Give a warm, plain-language explanation in AT MOST 3 short sentences (zero bare IPEDS/CIP/COA jargon), keep "criteriaPatch": {} and "clearFields": [], and invite the parent to pick from the preserved clickable options below.`
    );
  } else if (isPureQualitativeAnxiety && primaryAnxiety) {
    lines.push(
      `- MODE: QUALITATIVE ANXIETY BRIDGE (${primaryAnxiety}). Empathize warmly first, honestly state if starting salary / employment rate / safety score / personal admission probability is not in our database, keep "criteriaPatch": {} and "clearFields": [] (NEVER auto-mutate filters!), and invite the parent to tap one of these exact verified proxy options below:`
    );
    for (const pill of actionPills) {
      if (pill.kind === 'proxy_split') {
        lines.push(`  * "${pill.label}" (${pill.count ?? 0} verified schools)`);
      }
    }
  } else if (guidanceStage === 'exploring' && selectedAxis) {
    lines.push(
      `- NEXT SELECTED SPLIT AXIS: ${selectedAxis.axis}. Keep your reply concise (2-3 plain-language sentences, zero unexplained jargon) and end with ONE natural framing question that leads directly into these exact clickable pills rendered beneath your message:`
    );
    for (const branch of selectedAxis.branches) {
      lines.push(`  * "${branch.label}" (${branch.count} verified schools)`);
    }
    lines.push(
      `- Do NOT invent different numbers or ask about a different dimension than "${selectedAxis.axis}".`
    );
  } else if (guidanceStage === 'converged') {
    lines.push(
      `- MODE: CONVERGED on / (${matchCount} schools). Congratulate briefly and highlight that they can click the button below to view all ${matchCount} matching schools (or optionally refine one more step).`
    );
  } else if (guidanceStage === 'compare') {
    lines.push(
      `- MODE: COMPARE on /explore (${matchCount} schools). Do not push another broad binary split; invite them to compare visible schools, sort by cost/graduation rate, or ask about financial aid policies.`
    );
  }

  if (language === 'zh' || language === 'zht') {
    lines.push(`- Use warm, parent-friendly Chinese with zero bare technical acronyms (no bare IPEDS/CIP/COA).`);
  }

  return lines.join('\n');
}

function buildPillActionAcknowledgment(
  pillAction: DiscoveryPillActionPayload,
  latestUserMsg: string,
  language: ChatLanguage
): string {
  if (pillAction.kind === 'relax') {
    if (pillAction.clearFields?.includes('all') || pillAction.clearFields?.includes('*')) {
      return language === 'en'
        ? 'Cleared all filters so we can start fresh. '
        : language === 'zht'
          ? '已為您清空全部條件，我們重新輕鬆挑選。'
          : '已为您清空全部条件，我们重新轻松挑选。';
    }
    return language === 'en'
      ? 'Relaxed that filter for you. '
      : language === 'zht'
        ? '已為您放寬這項限制。'
        : '已为您放宽这项限制。';
  }

  const cleanedLabel = latestUserMsg
    .replace(/\s*[·•]\s*(?:约|約|~)?\s*[\d,]+\s*(?:所|schools?)\s*$/i, '')
    .trim()
    .slice(0, 48);

  if (!cleanedLabel) return '';

  if (language === 'en') {
    return `Applied "${cleanedLabel}". `;
  }
  if (language === 'zht') {
    return `已按「${cleanedLabel}」篩選。`;
  }
  return `已按「${cleanedLabel}」筛选。`;
}

async function computeGuidedStateSafe(params: {
  criteria: ExtractedExploreCriteria;
  matchCount: number;
  surface: DiscoveryChatSurface;
  language: ChatLanguage;
  effectiveSplitTurns: number;
  skippedAxes: readonly GuidedSplitAxis[];
  splitStatsFn?: SplitStatsFn;
  precomputedStats?: GuidedSplitStats | null;
  explainAxis?: GuidedSplitAxis | null;
  primaryAnxiety?: QualitativeAnxietyTag | null;
  hasExplicitFilterMutation?: boolean;
  impliedFamilyContext?: AidPerspective | 'unspecified' | null;
  axisRelevanceScores?: Partial<Record<GuidedSplitAxis, number>> | null;
}): Promise<{
  stats: GuidedSplitStats | null;
  selectedAxis: ScoredGuidedAxis | null;
  effectiveAidPerspective: AidPerspective;
  guidanceStage: DiscoveryGuidanceStage;
  actionPills: DiscoveryActionPill[];
  activeSplitAxis: GuidedSplitAxis | null;
}> {
  const {
    criteria,
    matchCount,
    surface,
    language,
    effectiveSplitTurns,
    skippedAxes,
    splitStatsFn,
    precomputedStats,
    explainAxis = null,
    primaryAnxiety = null,
    hasExplicitFilterMutation = false,
    impliedFamilyContext = 'unspecified',
    axisRelevanceScores,
  } = params;

  let stats: GuidedSplitStats | null = precomputedStats ?? null;
  if (!stats && splitStatsFn && matchCount > 0) {
    try {
      stats = await splitStatsFn(criteria);
    } catch (err) {
      console.warn(
        `[ExploreChat] splitStatsFn failed (${err instanceof Error ? err.message : String(err)}), failing open`
      );
      stats = null;
    }
  }

  const selection =
    stats && matchCount > 0
      ? scoreAndSelectNextSplitAxis({
          criteria,
          stats,
          skippedAxes,
          language,
          impliedFamilyContext,
          axisRelevanceScores,
        })
      : null;

  const selectedAxis = selection?.selected ?? null;
  const effectiveAidPerspective =
    selection?.effectiveAidPerspective ??
    resolveEffectiveAidPerspective(criteria, language, impliedFamilyContext);

  const guidanceStage = determineGuidanceStage({
    surface,
    matchCount,
    effectiveSplitTurns,
    hasValidSplitAxis: Boolean(selectedAxis),
  });

  const actionPills =
    stats || matchCount <= 0 || explainAxis || surface === 'explore'
      ? buildGuidedActionPills({
          criteria,
          stats,
          matchCount,
          surface,
          language,
          effectiveSplitTurns,
          skippedAxes,
          selectedAxis,
          explainAxis,
          primaryAnxiety,
          hasExplicitFilterMutation,
          impliedFamilyContext,
        })
      : [];

  const activeSplitAxis = resolveActiveSplitAxisFromPills({
    actionPills,
    selectedAxis,
    explainAxis,
    guidanceStage,
  });

  return {
    stats,
    selectedAxis,
    effectiveAidPerspective,
    guidanceStage,
    actionPills,
    activeSplitAxis,
  };
}

export function mergeDecisionWithDeterministicNlu(
  det: DeterministicExtraction,
  decision: ExploreDecisionResult,
  hasVisibleSchools: boolean
): DeterministicExtraction {
  if (!decision.ok) return det;

  const isDecisionPureTerminology =
    decision.turnIntent === 'pure_terminology_qa' &&
    decision.turnIntentConfidence > DECISION_NLU_THRESHOLDS.nonMutatingIntent;
  const isDecisionVisibleCompare =
    decision.turnIntent === 'visible_school_compare' &&
    decision.turnIntentConfidence > DECISION_NLU_THRESHOLDS.nonMutatingIntent;
  const isDecisionConceptExplain = Boolean(decision.needsConceptExplanation);
  const mergedTopics = Array.from(
    new Set<TerminologyTopic>([
      ...(det.terminologyTopics ?? []),
      ...(decision.terminologyTopics as TerminologyTopic[]),
    ])
  );

  if (det.isPureTerminologyQuestion || isDecisionPureTerminology || isDecisionConceptExplain) {
    return { patch: {}, clearFields: [], isPureTerminologyQuestion: true, terminologyTopics: mergedTopics };
  }
  if (det.isVisibleSchoolQuestion || isDecisionVisibleCompare) {
    return {
      patch: {},
      clearFields: [],
      isVisibleSchoolQuestion: hasVisibleSchools,
      isPureTerminologyQuestion: !hasVisibleSchools && mergedTopics.length > 0,
      ...(mergedTopics.length > 0 ? { terminologyTopics: mergedTopics } : {}),
    };
  }

  const clearSet = new Set<string>([...det.clearFields, ...decision.clearFields]);
  const clearFields = Array.from(clearSet);
  if (clearSet.has('all') && Object.keys(det.patch).length === 0) {
    return { patch: {}, clearFields, ...(mergedTopics.length > 0 ? { terminologyTopics: mergedTopics } : {}) };
  }

  const dPatch = decision.patch;
  const rPatch = det.patch;
  const merged: ExtractedExploreCriteria = { ...rPatch };
  const mergeList = <K extends 'usnCategories' | 'acceptTiers' | 'sizes' | 'aidPolicies'>(
    key: K,
    ...clearKeys: string[]
  ) => {
    if (clearKeys.some((k) => clearSet.has(k))) return;
    const combined = mergeUniqueArray(rPatch[key], dPatch[key]);
    if (combined) merged[key] = combined as ExtractedExploreCriteria[K];
  };

  if (!merged.cip && dPatch.cip && !clearSet.has('cip')) merged.cip = dPatch.cip;
  if (
    !merged.states?.length &&
    !merged.regions?.length &&
    dPatch.regions?.length &&
    !clearSet.has('regions') &&
    !clearSet.has('location')
  ) {
    merged.regions = dPatch.regions;
  }
  if (!merged.control && dPatch.control && !clearSet.has('control')) merged.control = dPatch.control;
  mergeList('usnCategories', 'usnCategories');
  mergeList('acceptTiers', 'acceptTiers');
  mergeList('sizes', 'sizes');
  mergeList('aidPolicies', 'aidPolicies', 'aid');
  if (!merged.aidPerspective && dPatch.aidPerspective && !clearSet.has('aid')) {
    merged.aidPerspective = dPatch.aidPerspective;
  }
  if (
    merged.meritAid === undefined &&
    dPatch.meritAid === true &&
    !clearSet.has('meritAid') &&
    !clearSet.has('aid') &&
    !merged.aidPolicies?.includes('intl_merit_aid')
  ) {
    merged.meritAid = true;
  }
  if (!merged.sort && !merged.sortBy && dPatch.sort && !clearSet.has('sort')) merged.sort = dPatch.sort;
  if (
    !merged.majorRankingSource &&
    dPatch.majorRankingSource &&
    !clearSet.has('majorRankingSource') &&
    !clearSet.has('rankMax')
  ) {
    merged.majorRankingSource = dPatch.majorRankingSource;
  }
  if (merged.gradRateMin === undefined && dPatch.gradRateMin !== undefined && !clearSet.has('gradRateMin')) {
    merged.gradRateMin = dPatch.gradRateMin;
  }
  if (merged.retentionMin === undefined && dPatch.retentionMin !== undefined && !clearSet.has('retentionMin')) {
    merged.retentionMin = dPatch.retentionMin;
  }
  const nonUs = mergeUniqueArray(rPatch.nonUsRegionsMentioned, dPatch.nonUsRegionsMentioned);
  if (nonUs) merged.nonUsRegionsMentioned = nonUs;

  return {
    patch: sanitizeCriteria(merged),
    clearFields,
    ...(mergedTopics.length > 0 ? { terminologyTopics: mergedTopics } : {}),
  };
}

export async function handleDiscoveryChat(
  req: DiscoveryChatRequest,
  previewFn: PreviewCriteriaMatchesFn,
  catalogContext?: ExploreCatalogProvenanceContext,
  visibleSchools?: HydratedVisibleSchool[],
  options?: HandleDiscoveryChatOptions
): Promise<DiscoveryChatResponse> {
  const resolvedCatalogContext = normalizeCatalogContext(catalogContext);
  const surface: DiscoveryChatSurface = req.surface === 'explore' ? 'explore' : 'home';
  const safeVisibleSchools = Array.isArray(visibleSchools) ? visibleSchools.slice(0, 6) : [];
  const hasVisibleSchools = safeVisibleSchools.length > 0;
  const safeMessages = (req.messages ?? [])
    .filter(
      (m): m is { role: 'user' | 'assistant'; content: string } =>
        Boolean(m) &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0
    )
    .map((m) => ({ role: m.role, content: m.content.trim() }));

  const latestUserMsg = [...safeMessages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const language = detectLanguage(req.language, latestUserMsg);
  const baseCriteria = sanitizeCriteria(req.currentCriteria);
  const userTurnCount = safeMessages.filter((m) => m.role === 'user').length;
  const previousMatchCount =
    typeof req.previousMatchCount === 'number' &&
    Number.isFinite(req.previousMatchCount) &&
    req.previousMatchCount >= 0
      ? Math.round(req.previousMatchCount)
      : null;

  const initialSkippedAxes = sanitizeSkippedAxes(req.skippedAxes);
  const incomingActiveSplitAxis = sanitizeGuidedAxis(req.activeSplitAxis);
  const initialEffectiveSplitTurns =
    typeof req.effectiveSplitTurns === 'number' &&
    Number.isFinite(req.effectiveSplitTurns) &&
    req.effectiveSplitTurns >= 0
      ? Math.min(50, Math.floor(req.effectiveSplitTurns))
      : 0;
  const pillAction: DiscoveryPillActionPayload | null = req.pillAction ?? null;

  const decisionNluFn = options?.decisionNluFn ?? runExploreDecisionNlu;
  const llmCallFn = options?.llmCallFn ?? callOpenAiCompatibleLlm;
  const splitStatsFn = options?.splitStatsFn;

  const buildResponse = (
    extractedCriteria: ExtractedExploreCriteria,
    preview: DiscoveryPreviewResponse,
    reply: string,
    suggestedReplies: string[],
    readyToExplore: boolean,
    mode: DiscoveryChatResponse['mode'],
    model: string | null,
    criteriaDelta?: DiscoveryCriteriaDelta,
    guidedMeta?: {
      actionPills?: DiscoveryActionPill[];
      activeSplitAxis?: GuidedSplitAxis | null;
      skippedAxes?: GuidedSplitAxis[];
      effectiveSplitTurns?: number;
      guidanceStage?: DiscoveryGuidanceStage;
    }
  ): DiscoveryChatResponse => {
    const rawDelta =
      criteriaDelta ??
      computeCriteriaDelta(baseCriteria, extractedCriteria, previousMatchCount, preview.matchCount, language);
    const norm = (text: string) => (language === 'en' ? text : localizeZhText(language, text));

    const normalizedActionPills = guidedMeta?.actionPills?.map((pill) => ({
      ...pill,
      label: norm(pill.label),
    }));

    const normalizedDelta: DiscoveryCriteriaDelta = {
      ...rawDelta,
      added: (rawDelta.added ?? []).map(norm),
      updated: (rawDelta.updated ?? []).map(norm),
      removed: (rawDelta.removed ?? []).map(norm),
    };

    const normalizedSamples = preview.sampleSchools.map((school) => ({
      ...school,
      nameZh: school.nameZh && language !== 'en' ? localizeZhText(language, school.nameZh) : school.nameZh,
    }));

    return {
      reply: norm(reply),
      suggestedReplies: suggestedReplies.map(norm),
      ...(normalizedActionPills ? { actionPills: normalizedActionPills } : {}),
      ...(guidedMeta?.activeSplitAxis !== undefined
        ? { activeSplitAxis: guidedMeta.activeSplitAxis }
        : {}),
      ...(guidedMeta?.skippedAxes !== undefined ? { skippedAxes: guidedMeta.skippedAxes } : {}),
      ...(guidedMeta?.effectiveSplitTurns !== undefined
        ? { effectiveSplitTurns: guidedMeta.effectiveSplitTurns }
        : {}),
      ...(guidedMeta?.guidanceStage !== undefined ? { guidanceStage: guidedMeta.guidanceStage } : {}),
      extractedCriteria,
      readyToExplore,
      mode,
      model,
      criteriaDelta: normalizedDelta,
      matchCount: preview.matchCount,
      sampleSchools: normalizedSamples,
    };
  };

  // =========================================================================
  // PRD-313 DETERMINISTIC PILL-ACTION FAST PATH (zero LLM/NLU drift)
  // =========================================================================
  if (pillAction) {
    const pillAxis = sanitizeGuidedAxis(pillAction.axis);
    const pillSkipAxis = sanitizeGuidedAxis(pillAction.skipAxis) ?? pillAxis ?? incomingActiveSplitAxis;
    const pillExplainAxis = sanitizeGuidedAxis(pillAction.explainAxis) ?? pillAxis ?? incomingActiveSplitAxis;
    const pillClearFields = Array.isArray(pillAction.clearFields)
      ? pillAction.clearFields.filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
      : [];
    const pillPatch = sanitizeCriteria(pillAction.actionPatch);
    const hasPillMutation = Object.keys(pillPatch).length > 0 || pillClearFields.length > 0;

    // 1) Split / Proxy-Split / Relax / Mutating Action (e.g., compare-mode sort)
    if (
      pillAction.kind === 'split' ||
      pillAction.kind === 'proxy_split' ||
      pillAction.kind === 'relax' ||
      (pillAction.kind === 'action' && hasPillMutation)
    ) {
      const effectivePatch =
        pillAction.kind === 'split' || pillAction.kind === 'proxy_split'
          ? tightenSplitPatchMonotonically(baseCriteria, pillPatch)
          : pillPatch;
      const extractedCriteria = mergeCriteria(baseCriteria, effectivePatch, pillClearFields);
      const clearedAll = pillClearFields.includes('all') || pillClearFields.includes('*');
      const nextEffectiveSplitTurns = clearedAll
        ? 0
        : pillAction.kind === 'split' || pillAction.kind === 'proxy_split'
          ? initialEffectiveSplitTurns + 1
          : initialEffectiveSplitTurns;
      const nextSkippedAxes = clearedAll
        ? []
        : removeResolvedAxesFromSkipped(initialSkippedAxes, extractedCriteria, pillAxis);

      const [preview, precomputedStats] = await Promise.all([
        previewFn(extractedCriteria),
        splitStatsFn
          ? splitStatsFn(extractedCriteria).catch((err) => {
              console.warn(
                `[ExploreChat] splitStatsFn failed on pillAction (${err instanceof Error ? err.message : String(err)})`
              );
              return null;
            })
          : Promise.resolve(null),
      ]);

      const guidedState = await computeGuidedStateSafe({
        criteria: extractedCriteria,
        matchCount: preview.matchCount,
        surface,
        language,
        effectiveSplitTurns: nextEffectiveSplitTurns,
        skippedAxes: nextSkippedAxes,
        splitStatsFn,
        precomputedStats: preview.matchCount > 0 ? precomputedStats : null,
      });

      const ackPrefix =
        preview.matchCount > 0
          ? buildPillActionAcknowledgment(pillAction, latestUserMsg, language)
          : '';
      const baseReply = buildDeterministicGuidedSplitReply({
        language,
        matchCount: preview.matchCount,
        surface,
        guidanceStage: guidedState.guidanceStage,
        selectedAxis: guidedState.selectedAxis,
        effectiveAidPerspective: guidedState.effectiveAidPerspective,
        actionPills: guidedState.actionPills,
      });
      const reply = `${ackPrefix}${baseReply}`;
      const suggestedReplies =
        guidedState.actionPills.length > 0
          ? guidedState.actionPills.map((p) => p.label)
          : buildDefaultSuggestions(extractedCriteria, language, preview.matchCount, surface);
      const readyToExplore = computeReadyToExplore({
        surface,
        matchCount: preview.matchCount,
        effectiveSplitTurns: nextEffectiveSplitTurns,
        guidanceStage: guidedState.guidanceStage,
        criteria: extractedCriteria,
        userTurnCount,
        hasSplitStats: Boolean(splitStatsFn),
      });

      return buildResponse(
        extractedCriteria,
        preview,
        reply,
        suggestedReplies,
        readyToExplore,
        'guided',
        'guided-tree-deterministic',
        undefined,
        {
          actionPills: guidedState.actionPills,
          activeSplitAxis: guidedState.activeSplitAxis,
          skippedAxes: nextSkippedAxes,
          effectiveSplitTurns: nextEffectiveSplitTurns,
          guidanceStage: guidedState.guidanceStage,
        }
      );
    }

    // 2) Skip axis escape hatch
    if (pillAction.kind === 'skip') {
      const nextSkippedAxes = pillSkipAxis
        ? Array.from(new Set([...initialSkippedAxes, pillSkipAxis]))
        : initialSkippedAxes;
      const [preview, precomputedStats] = await Promise.all([
        previewFn(baseCriteria),
        splitStatsFn
          ? splitStatsFn(baseCriteria).catch(() => null)
          : Promise.resolve(null),
      ]);
      const guidedState = await computeGuidedStateSafe({
        criteria: baseCriteria,
        matchCount: preview.matchCount,
        surface,
        language,
        effectiveSplitTurns: initialEffectiveSplitTurns,
        skippedAxes: nextSkippedAxes,
        splitStatsFn,
        precomputedStats: preview.matchCount > 0 ? precomputedStats : null,
      });
      const reply = buildDeterministicGuidedSplitReply({
        language,
        matchCount: preview.matchCount,
        surface,
        guidanceStage: guidedState.guidanceStage,
        selectedAxis: guidedState.selectedAxis,
        skippedAxisJustNow: pillSkipAxis,
        effectiveAidPerspective: guidedState.effectiveAidPerspective,
        actionPills: guidedState.actionPills,
      });
      const suggestedReplies =
        guidedState.actionPills.length > 0
          ? guidedState.actionPills.map((p) => p.label)
          : buildDefaultSuggestions(baseCriteria, language, preview.matchCount, surface);
      const readyToExplore = computeReadyToExplore({
        surface,
        matchCount: preview.matchCount,
        effectiveSplitTurns: initialEffectiveSplitTurns,
        guidanceStage: guidedState.guidanceStage,
        criteria: baseCriteria,
        userTurnCount,
        hasSplitStats: Boolean(splitStatsFn),
      });

      return buildResponse(
        baseCriteria,
        preview,
        reply,
        suggestedReplies,
        readyToExplore,
        'guided',
        'guided-tree-deterministic',
        undefined,
        {
          actionPills: guidedState.actionPills,
          activeSplitAxis: guidedState.activeSplitAxis,
          skippedAxes: nextSkippedAxes,
          effectiveSplitTurns: initialEffectiveSplitTurns,
          guidanceStage: guidedState.guidanceStage,
        }
      );
    }

    // 3) Concept explanation escape hatch (zero criteria mutation, preserve 2 split pills + 1 skip pill)
    if (pillAction.kind === 'explain' && pillExplainAxis) {
      const [preview, precomputedStats] = await Promise.all([
        previewFn(baseCriteria),
        splitStatsFn
          ? splitStatsFn(baseCriteria).catch(() => null)
          : Promise.resolve(null),
      ]);
      const guidedState = await computeGuidedStateSafe({
        criteria: baseCriteria,
        matchCount: preview.matchCount,
        surface,
        language,
        effectiveSplitTurns: initialEffectiveSplitTurns,
        skippedAxes: initialSkippedAxes,
        splitStatsFn,
        precomputedStats: preview.matchCount > 0 ? precomputedStats : null,
        explainAxis: pillExplainAxis,
      });
      const reply = buildDeterministicGuidedSplitReply({
        language,
        matchCount: preview.matchCount,
        surface,
        guidanceStage: guidedState.guidanceStage,
        selectedAxis: guidedState.selectedAxis,
        explainAxis: pillExplainAxis,
        effectiveAidPerspective: guidedState.effectiveAidPerspective,
        actionPills: guidedState.actionPills,
      });
      const suggestedReplies =
        guidedState.actionPills.length > 0
          ? guidedState.actionPills.map((p) => p.label)
          : buildDefaultSuggestions(baseCriteria, language, preview.matchCount, surface);
      const readyToExplore = computeReadyToExplore({
        surface,
        matchCount: preview.matchCount,
        effectiveSplitTurns: initialEffectiveSplitTurns,
        guidanceStage: guidedState.guidanceStage,
        criteria: baseCriteria,
        userTurnCount,
        hasSplitStats: Boolean(splitStatsFn),
      });

      return buildResponse(
        baseCriteria,
        preview,
        reply,
        suggestedReplies,
        readyToExplore,
        'guided',
        'guided-tree-deterministic',
        undefined,
        {
          actionPills: guidedState.actionPills,
          activeSplitAxis: pillExplainAxis,
          skippedAxes: initialSkippedAxes,
          effectiveSplitTurns: initialEffectiveSplitTurns,
          guidanceStage: guidedState.guidanceStage,
        }
      );
    }
    // Non-mutating `action` pills (e.g., `compare-top-visible`) fall through to normal chat path.
  }

  // =========================================================================
  // FREE-TEXT DISCOVERY & /EXPLORE SYNC PATH (Quota + Decision 1 + NLU)
  // =========================================================================
  const runUpstream = <T>(fn: () => Promise<T>): Promise<T> =>
    options?.concurrencyLimiter ? options.concurrencyLimiter.run(fn, options.signal) : fn();

  // Deterministic zero-cost injection reject before touching Decision 1 or LLM when no test mock is injected
  if (!options?.decisionNluFn && detectDeterministicPromptInjectionOrAbuse(safeMessages)) {
    const preview = await previewFn(baseCriteria);
    const guard = buildScopeGuardReply(language, surface);
    return buildResponse(
      baseCriteria,
      preview,
      guard.reply,
      guard.suggestedReplies,
      countActiveDimensions(baseCriteria) >= 1,
      'guided',
      'deterministic-scope-guard',
      undefined,
      {
        activeSplitAxis: incomingActiveSplitAxis,
        skippedAxes: initialSkippedAxes,
        effectiveSplitTurns: initialEffectiveSplitTurns,
      }
    );
  }

  const estimatedTurnUnits = estimateExploreTurnTokens({
    messages: safeMessages,
    visibleSchoolCount: safeVisibleSchools.length,
    decisionEnabled: true,
  });
  const quotaReservation = options?.quotaGate
    ? await options.quotaGate.reserve(estimatedTurnUnits)
    : null;

  let actualDecisionInputTokens = 0;
  let actualLlmTotalTokens = 0;

  try {
    const [nluLatestRaw, decisionNlu] = await Promise.all([
      Promise.resolve(extractCriteriaDeterministically(latestUserMsg, language, { hasVisibleSchools })),
      runUpstream(() =>
        decisionNluFn({
          latestMessage: latestUserMsg,
          recentMessages: safeMessages,
          currentCriteria: baseCriteria,
          surface,
          hasVisibleSchools,
          language,
          activeSplitAxis: incomingActiveSplitAxis,
          skippedAxes: initialSkippedAxes,
          signal: options?.signal,
        })
      ),
    ]);

    actualDecisionInputTokens =
      decisionNlu.usage?.total_input_tokens ??
      decisionNlu.usage?.total_tokens ??
      decisionNlu.telemetry.inputTokens ??
      0;

    const nluLatest: DeterministicExtraction =
      pillAction?.id === 'compare-top-visible' && hasVisibleSchools
        ? { patch: {}, clearFields: [], isVisibleSchoolQuestion: true }
        : nluLatestRaw;

    if (!decisionNlu.ok) {
      console.warn(
        `[ExploreChat] Decision 1 fail-open (${decisionNlu.telemetry.fallbackReason ?? 'unknown'}, ${decisionNlu.telemetry.latencyMs}ms${decisionNlu.telemetry.httpStatus ? `, HTTP ${decisionNlu.telemetry.httpStatus}` : ''}${decisionNlu.telemetry.errorDetail ? `, ${decisionNlu.telemetry.errorDetail}` : ''})`
      );
    }

    const deterministicScopeBlocked =
      !decisionNlu.ok && detectDeterministicPromptInjectionOrAbuse(safeMessages);

    const isScopeBlocked =
      deterministicScopeBlocked ||
      (decisionNlu.ok &&
        (decisionNlu.isPromptInjection ||
          (decisionNlu.turnIntent === 'off_topic_or_abuse' &&
            decisionNlu.turnIntentConfidence > DECISION_NLU_THRESHOLDS.offTopicBlock)));

    if (isScopeBlocked) {
      console.info(
        `[ExploreChat] Scope-guard blocked (deterministic=${deterministicScopeBlocked}, intent=${decisionNlu.turnIntent}, conf=${decisionNlu.turnIntentConfidence.toFixed(3)}, inj=${decisionNlu.promptInjectionProb.toFixed(3)}, ${decisionNlu.telemetry.latencyMs}ms)`
      );
      const preview = await previewFn(baseCriteria);
      const guard = buildScopeGuardReply(language, surface);
      return buildResponse(
        baseCriteria,
        preview,
        guard.reply,
        guard.suggestedReplies,
        countActiveDimensions(baseCriteria) >= 1,
        'guided',
        deterministicScopeBlocked ? 'deterministic-scope-guard' : 'gemini-decision-1-guard',
        undefined,
        {
          activeSplitAxis: incomingActiveSplitAxis,
          skippedAxes: initialSkippedAxes,
          effectiveSplitTurns: initialEffectiveSplitTurns,
        }
      );
    }

    // PRD-313 signals with deterministic fail-open heuristics when Decision 1 is unavailable
    const impliedFamilyContext: AidPerspective | 'unspecified' =
      decisionNlu.ok && decisionNlu.impliedFamilyContext
        ? decisionNlu.impliedFamilyContext
        : 'unspecified';
    const axisRelevanceScores = decisionNlu.ok ? decisionNlu.axisRelevanceScores : undefined;
    const qualitativeAnxieties: QualitativeAnxietyTag[] = decisionNlu.ok
      ? (decisionNlu.qualitativeAnxieties ?? [])
      : inferAnxietyHeuristically(latestUserMsg);
    const primaryAnxiety: QualitativeAnxietyTag | null = qualitativeAnxieties[0] ?? null;

    const expressesIndifference = decisionNlu.ok
      ? Boolean(decisionNlu.expressesAxisIndifference)
      : Boolean(incomingActiveSplitAxis) && inferIndifferenceHeuristically(latestUserMsg);
    const needsConceptExplanation = decisionNlu.ok
      ? Boolean(decisionNlu.needsConceptExplanation)
      : Boolean(incomingActiveSplitAxis) && inferConceptExplanationHeuristically(latestUserMsg);

    const combinedNlu = mergeDecisionWithDeterministicNlu(nluLatest, decisionNlu, hasVisibleSchools);
    const isDecisionNonMutating =
      decisionNlu.ok &&
      (decisionNlu.turnIntent === 'pure_terminology_qa' ||
        decisionNlu.turnIntent === 'visible_school_compare') &&
      decisionNlu.turnIntentConfidence > DECISION_NLU_THRESHOLDS.nonMutatingIntent;
    const isPureNonMutatingQa = Boolean(
      combinedNlu.isPureTerminologyQuestion ||
        combinedNlu.isVisibleSchoolQuestion ||
        isDecisionNonMutating ||
        needsConceptExplanation
    );

    const isPureQualitativeAnxiety =
      !isPureNonMutatingQa &&
      isPureQualitativeAnxietyTurn({
        primaryAnxiety,
        decisionNlu,
        detNlu: nluLatest,
        latestUserMsg,
      });

    // Track axis skipped via free-text indifference ("无所谓 / 跳过")
    const skippedAxisJustNow: GuidedSplitAxis | null =
      expressesIndifference && incomingActiveSplitAxis ? incomingActiveSplitAxis : null;
    const workingSkippedAxes: GuidedSplitAxis[] = skippedAxisJustNow
      ? Array.from(new Set([...initialSkippedAxes, skippedAxisJustNow]))
      : initialSkippedAxes;
    const hasExplicitFilterInTurn =
      !isPureNonMutatingQa &&
      !isPureQualitativeAnxiety &&
      (hasAnyHardFilterPatch(combinedNlu.patch) || combinedNlu.clearFields.length > 0);
    const isIndifferenceOnly = Boolean(expressesIndifference && !hasExplicitFilterInTurn);
    const activeExplainAxis: GuidedSplitAxis | null =
      needsConceptExplanation && incomingActiveSplitAxis ? incomingActiveSplitAxis : null;
    const lockCriteriaUnchanged = isPureNonMutatingQa || isPureQualitativeAnxiety || isIndifferenceOnly;

    // PRD-312 Fast-Sync Bypass on `/explore` (preserved + enriched with live split pills)
    const canFastSyncBypass =
      surface === 'explore' &&
      isExploreFastFilterBypassEnabled() &&
      decisionNlu.ok &&
      decisionNlu.turnIntent === 'filter_mutate' &&
      decisionNlu.turnIntentConfidence >= DECISION_NLU_THRESHOLDS.fastFilterBypass &&
      !lockCriteriaUnchanged &&
      !decisionNlu.hasOpenEndedQuestion &&
      !decisionNlu.asksUnavailableOutcomes &&
      !decisionNlu.mentionsSpecificSchoolName &&
      (Object.keys(combinedNlu.patch).length > 0 || combinedNlu.clearFields.length > 0);

    if (canFastSyncBypass) {
      const extractedCriteria = mergeCriteria(baseCriteria, combinedNlu.patch, combinedNlu.clearFields);
      const clearedAll =
        combinedNlu.clearFields.includes('all') || combinedNlu.clearFields.includes('*');
      const nextEffectiveSplitTurns = clearedAll
        ? 0
        : didTurnApplyStructuredSplit(baseCriteria, extractedCriteria)
          ? initialEffectiveSplitTurns + 1
          : initialEffectiveSplitTurns;
      const nextSkippedAxes = clearedAll
        ? []
        : removeResolvedAxesFromSkipped(workingSkippedAxes, extractedCriteria);

      const [preview, precomputedStats] = await Promise.all([
        previewFn(extractedCriteria),
        splitStatsFn ? splitStatsFn(extractedCriteria).catch(() => null) : Promise.resolve(null),
      ]);

      const criteriaDelta = computeCriteriaDelta(
        baseCriteria,
        extractedCriteria,
        previousMatchCount,
        preview.matchCount,
        language
      );
      const newlyMentionedNonUs = (combinedNlu.patch.nonUsRegionsMentioned ?? []) as NonUsRegionCode[];
      const fastSync = buildFastSyncExploreReply(
        extractedCriteria,
        criteriaDelta,
        preview.matchCount,
        language,
        newlyMentionedNonUs,
        resolvedCatalogContext
      );

      const guidedState = await computeGuidedStateSafe({
        criteria: extractedCriteria,
        matchCount: preview.matchCount,
        surface,
        language,
        effectiveSplitTurns: nextEffectiveSplitTurns,
        skippedAxes: nextSkippedAxes,
        splitStatsFn,
        precomputedStats: preview.matchCount > 0 ? precomputedStats : null,
        impliedFamilyContext,
        axisRelevanceScores,
      });

      const suggestedReplies =
        guidedState.actionPills.length > 0
          ? guidedState.actionPills.map((p) => p.label)
          : fastSync.suggestedReplies;

      return buildResponse(
        extractedCriteria,
        preview,
        fastSync.reply,
        suggestedReplies,
        countActiveDimensions(extractedCriteria) >= 1 || userTurnCount >= 2,
        'llm',
        'gemini-decision-1-fast',
        criteriaDelta,
        {
          actionPills: guidedState.actionPills,
          activeSplitAxis: guidedState.activeSplitAxis,
          skippedAxes: nextSkippedAxes,
          effectiveSplitTurns: nextEffectiveSplitTurns,
          guidanceStage: guidedState.guidanceStage,
        }
      );
    }

    // Pre-compute preliminary split stats to ground the generative LLM prompt in real PostgreSQL counts
    const prelimCriteria = lockCriteriaUnchanged
      ? baseCriteria
      : mergeCriteria(baseCriteria, combinedNlu.patch, combinedNlu.clearFields);
    const prelimCriteriaKey = JSON.stringify(prelimCriteria);
    let prelimStats: GuidedSplitStats | null = null;
    let guidedPromptAddon: string | undefined;

    if (splitStatsFn) {
      try {
        prelimStats = await splitStatsFn(prelimCriteria);
        const prelimClearedAll =
          !lockCriteriaUnchanged &&
          (combinedNlu.clearFields.includes('all') || combinedNlu.clearFields.includes('*'));
        const prelimEffectiveTurns = prelimClearedAll
          ? 0
          : !lockCriteriaUnchanged && didTurnApplyStructuredSplit(baseCriteria, prelimCriteria)
            ? initialEffectiveSplitTurns + 1
            : initialEffectiveSplitTurns;
        const prelimSkippedAxes = prelimClearedAll
          ? []
          : removeResolvedAxesFromSkipped(workingSkippedAxes, prelimCriteria);

        const prelimGuided = await computeGuidedStateSafe({
          criteria: prelimCriteria,
          matchCount: prelimStats.total,
          surface,
          language,
          effectiveSplitTurns: prelimEffectiveTurns,
          skippedAxes: prelimSkippedAxes,
          splitStatsFn,
          precomputedStats: prelimStats,
          explainAxis: activeExplainAxis,
          primaryAnxiety: isPureQualitativeAnxiety ? primaryAnxiety : null,
          hasExplicitFilterMutation: hasExplicitFilterInTurn,
          impliedFamilyContext,
          axisRelevanceScores,
        });

        guidedPromptAddon = buildGuidedPromptAddon({
          language,
          surface,
          matchCount: prelimStats.total,
          guidanceStage: prelimGuided.guidanceStage,
          selectedAxis: prelimGuided.selectedAxis,
          actionPills: prelimGuided.actionPills,
          skippedAxes: prelimSkippedAxes,
          explainAxis: activeExplainAxis,
          primaryAnxiety: isPureQualitativeAnxiety ? primaryAnxiety : null,
          isPureQualitativeAnxiety,
        });
      } catch (err) {
        console.warn(
          `[ExploreChat] preliminary splitStatsFn failed (${err instanceof Error ? err.message : String(err)}), continuing`
        );
        prelimStats = null;
      }
    }

    const llmResult = await runUpstream(() =>
      llmCallFn(
        safeMessages,
        baseCriteria,
        language,
        resolvedCatalogContext,
        surface,
        safeVisibleSchools,
        guidedPromptAddon,
        options?.signal,
      )
    );

    if (llmResult?.usage) {
      const total =
        typeof llmResult.usage.total_tokens === 'number' && Number.isFinite(llmResult.usage.total_tokens)
          ? llmResult.usage.total_tokens
          : (llmResult.usage.prompt_tokens ?? 0) + (llmResult.usage.completion_tokens ?? 0);
      actualLlmTotalTokens = Math.max(0, total);
    }

    if (llmResult) {
      const { payload, model } = llmResult;
      let extractedCriteria: ExtractedExploreCriteria;
      let clearedAll = false;

      if (lockCriteriaUnchanged) {
        extractedCriteria = baseCriteria;
      } else {
        const { safetyPatch, effectiveClearFields } = applySafetyNetNlu(
          payload.criteriaPatch,
          payload.clearFields,
          combinedNlu
        );
        clearedAll = effectiveClearFields.includes('all') || effectiveClearFields.includes('*');
        const mergedWithSafety = mergeCriteria(baseCriteria, safetyPatch, effectiveClearFields);
        const patchWithFlags: ExtractedExploreCriteria = {
          ...payload.criteriaPatch,
          ...(payload.rawOnlyRankedFalse ? { onlyRanked: false } : {}),
          ...(payload.rawMeritAidFalse ? { meritAid: false } : {}),
          ...(payload.rawSortDefault ? { sort: 'default' } : {}),
        };
        extractedCriteria = mergeCriteria(mergedWithSafety, patchWithFlags);
      }

      const nextEffectiveSplitTurns = clearedAll
        ? 0
        : !lockCriteriaUnchanged && didTurnApplyStructuredSplit(baseCriteria, extractedCriteria)
          ? initialEffectiveSplitTurns + 1
          : initialEffectiveSplitTurns;
      const nextSkippedAxes = clearedAll
        ? []
        : removeResolvedAxesFromSkipped(workingSkippedAxes, extractedCriteria);

      const reusePrelimStats =
        prelimStats !== null && JSON.stringify(extractedCriteria) === prelimCriteriaKey;
      const [preview, freshStats] = await Promise.all([
        previewFn(extractedCriteria),
        reusePrelimStats
          ? Promise.resolve(prelimStats)
          : splitStatsFn
            ? splitStatsFn(extractedCriteria).catch(() => null)
            : Promise.resolve(null),
      ]);

      const guidedState = await computeGuidedStateSafe({
        criteria: extractedCriteria,
        matchCount: preview.matchCount,
        surface,
        language,
        effectiveSplitTurns: nextEffectiveSplitTurns,
        skippedAxes: nextSkippedAxes,
        splitStatsFn,
        precomputedStats: preview.matchCount > 0 ? freshStats : null,
        explainAxis: activeExplainAxis,
        primaryAnxiety: isPureQualitativeAnxiety ? primaryAnxiety : null,
        hasExplicitFilterMutation: !lockCriteriaUnchanged && hasExplicitFilterInTurn,
        impliedFamilyContext,
        axisRelevanceScores,
      });

      const readyToExplore = computeReadyToExplore({
        surface,
        matchCount: preview.matchCount,
        effectiveSplitTurns: nextEffectiveSplitTurns,
        guidanceStage: guidedState.guidanceStage,
        criteria: extractedCriteria,
        userTurnCount,
        llmReadyFlag: payload.readyToExplore,
        hasSplitStats: Boolean(splitStatsFn),
      });

      const suggestedReplies =
        guidedState.actionPills.length > 0
          ? guidedState.actionPills.map((p) => p.label)
          : preview.matchCount === 0
            ? buildZeroMatchRelaxationSuggestions(extractedCriteria, language)
            : payload.suggestedReplies.length >= 2
              ? payload.suggestedReplies
              : buildDefaultSuggestions(extractedCriteria, language, preview.matchCount, surface);

      const filteredReply = sanitizeLlmReply(payload.reply, language);
      const reply =
        isPureNonMutatingQa || isPureQualitativeAnxiety || isIndifferenceOnly
          ? filteredReply
          : ensureNonDeadEndReply(filteredReply, extractedCriteria, preview.matchCount, language, surface);

      return buildResponse(
        extractedCriteria,
        preview,
        reply,
        suggestedReplies,
        readyToExplore,
        'llm',
        model,
        undefined,
        {
          actionPills: guidedState.actionPills,
          activeSplitAxis: guidedState.activeSplitAxis,
          skippedAxes: nextSkippedAxes,
          effectiveSplitTurns: nextEffectiveSplitTurns,
          guidanceStage: guidedState.guidanceStage,
        }
      );
    }

    // =========================================================================
    // DETERMINISTIC GUIDED FALLBACK (when generative LLM is unavailable/failed)
    // =========================================================================
    let extractedCriteria = baseCriteria;
    let clearedAll = false;
    if (!lockCriteriaUnchanged) {
      clearedAll =
        combinedNlu.clearFields.includes('all') || combinedNlu.clearFields.includes('*');
      if (Object.keys(baseCriteria).length === 0 && userTurnCount > 1 && !clearedAll) {
        for (const msg of safeMessages) {
          if (msg.role !== 'user') continue;
          const step = extractCriteriaDeterministically(msg.content, language, { hasVisibleSchools });
          if (step.isPureTerminologyQuestion || step.isVisibleSchoolQuestion) continue;
          extractedCriteria = mergeCriteria(extractedCriteria, step.patch, step.clearFields);
        }
      }
      extractedCriteria = mergeCriteria(extractedCriteria, combinedNlu.patch, combinedNlu.clearFields);
    }

    const nextEffectiveSplitTurns = clearedAll
      ? 0
      : !lockCriteriaUnchanged && didTurnApplyStructuredSplit(baseCriteria, extractedCriteria)
        ? initialEffectiveSplitTurns + 1
        : initialEffectiveSplitTurns;
    const nextSkippedAxes = clearedAll
      ? []
      : removeResolvedAxesFromSkipped(workingSkippedAxes, extractedCriteria);

    const reusePrelimStats =
      prelimStats !== null && JSON.stringify(extractedCriteria) === prelimCriteriaKey;
    const [preview, freshStats] = await Promise.all([
      previewFn(extractedCriteria),
      reusePrelimStats
        ? Promise.resolve(prelimStats)
        : splitStatsFn
          ? splitStatsFn(extractedCriteria).catch(() => null)
          : Promise.resolve(null),
    ]);

    const guidedState = await computeGuidedStateSafe({
      criteria: extractedCriteria,
      matchCount: preview.matchCount,
      surface,
      language,
      effectiveSplitTurns: nextEffectiveSplitTurns,
      skippedAxes: nextSkippedAxes,
      splitStatsFn,
      precomputedStats: preview.matchCount > 0 ? freshStats : null,
      explainAxis: activeExplainAxis,
      primaryAnxiety: isPureQualitativeAnxiety ? primaryAnxiety : null,
      hasExplicitFilterMutation: !lockCriteriaUnchanged && hasExplicitFilterInTurn,
      impliedFamilyContext,
      axisRelevanceScores,
    });

    const newlyMentionedNonUs = (combinedNlu.patch.nonUsRegionsMentioned ?? []) as NonUsRegionCode[];
    const useDeterministicTreeReply = Boolean(
      activeExplainAxis ||
        isPureQualitativeAnxiety ||
        isIndifferenceOnly ||
        (splitStatsFn &&
          !combinedNlu.isVisibleSchoolQuestion &&
          !(combinedNlu.isPureTerminologyQuestion && (combinedNlu.terminologyTopics?.length ?? 0) > 0))
    );

    let reply: string;
    let fallbackSuggestions: string[];

    if (useDeterministicTreeReply) {
      reply = buildDeterministicGuidedSplitReply({
        language,
        matchCount: preview.matchCount,
        surface,
        guidanceStage: guidedState.guidanceStage,
        selectedAxis: guidedState.selectedAxis,
        explainAxis: activeExplainAxis,
        skippedAxisJustNow,
        primaryAnxiety: isPureQualitativeAnxiety ? primaryAnxiety : null,
        effectiveAidPerspective: guidedState.effectiveAidPerspective,
        actionPills: guidedState.actionPills,
      });
      fallbackSuggestions = buildDefaultSuggestions(extractedCriteria, language, preview.matchCount, surface);
    } else {
      const guided = buildGuidedAdvice(
        latestUserMsg,
        extractedCriteria,
        language,
        newlyMentionedNonUs,
        resolvedCatalogContext,
        {
          surface,
          matchCount: preview.matchCount,
          terminologyTopics: combinedNlu.terminologyTopics,
          isVisibleSchoolQuestion: combinedNlu.isVisibleSchoolQuestion,
          visibleSchools: safeVisibleSchools,
          asksUnavailableOutcomes: decisionNlu.asksUnavailableOutcomes,
        }
      );
      reply = guided.reply;
      fallbackSuggestions = guided.suggestedReplies;
    }

    const suggestedReplies =
      guidedState.actionPills.length > 0
        ? guidedState.actionPills.map((p) => p.label)
        : preview.matchCount === 0 && !isPureNonMutatingQa
          ? buildZeroMatchRelaxationSuggestions(extractedCriteria, language)
          : fallbackSuggestions;

    const readyToExplore = computeReadyToExplore({
      surface,
      matchCount: preview.matchCount,
      effectiveSplitTurns: nextEffectiveSplitTurns,
      guidanceStage: guidedState.guidanceStage,
      criteria: extractedCriteria,
      userTurnCount,
      hasSplitStats: Boolean(splitStatsFn),
    });

    return buildResponse(
      extractedCriteria,
      preview,
      reply,
      suggestedReplies,
      readyToExplore,
      'guided',
      null,
      undefined,
      {
        actionPills: guidedState.actionPills,
        activeSplitAxis: guidedState.activeSplitAxis,
        skippedAxes: nextSkippedAxes,
        effectiveSplitTurns: nextEffectiveSplitTurns,
        guidanceStage: guidedState.guidanceStage,
      }
    );
  } finally {
    if (quotaReservation) {
      await quotaReservation
        .reconcile({
          llmTotalTokens: actualLlmTotalTokens,
          decisionInputTokens: actualDecisionInputTokens,
        })
        .catch((err) => {
          console.warn('[ExploreChat] Quota reconcile failed:', err);
        });
    }
  }
}
