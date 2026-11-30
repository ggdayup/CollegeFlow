/**
 * @intent: Conversational admissions discovery & `/explore` filter-sync engine for POST /api/explore/chat (Gemini Decision 1 pre-router/closed-set NLU + OpenAI-compatible LLM + guided bilingual fallback, PRD-309, PRD-312, PRD-603).
 * @hard-gate: Sanitize all extracted criteria at the boundary and verify counts strictly against PostgreSQL; never fabricate university stats; block prompt-injection/off-topic abuse before generative LLM; keep pure terminology/school-comparison Q&A non-mutating; fail open to deterministic rules & bilingual guided discovery if Decision 1 or generative LLM fails or times out.
 * @rejected: Never return unverified LLM school counts or throw unhandled LLM/Decision API errors to block exploration.
 */
import type {
  DiscoveryChatRequest,
  DiscoveryChatResponse,
  DiscoveryChatSurface,
  DiscoveryCriteriaDelta,
  DiscoveryPreviewResponse,
  ExtractedExploreCriteria,
} from '../src/types/explore.ts';
import {
  DECISION_NLU_THRESHOLDS,
  runExploreDecisionNlu,
  type ExploreDecisionNluInput,
  type ExploreDecisionResult,
} from './exploreDecisionNlu.ts';
import {
  countActiveDimensions,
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
  buildZeroMatchRelaxationSuggestions,
  computeCriteriaDelta,
  ensureNonDeadEndReply,
} from './exploreChatCopy.ts';

export * from './exploreDeterministicNlu.ts';
export * from './exploreChatCopy.ts';

const DEFAULT_LLM_TIMEOUT_MS = 45_000;
const DEFAULT_LLM_MODEL = 'ggdayup/free/good';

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

async function callOpenAiCompatibleLlm(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  currentCriteria: ExtractedExploreCriteria,
  language: ChatLanguage,
  catalogContext: ExploreCatalogProvenanceContext,
  surface: DiscoveryChatSurface,
  visibleSchools?: HydratedVisibleSchool[]
): Promise<{ payload: ParsedLlmPayload; model: string } | null> {
  const baseUrl = process.env.LLM_BASE_URL?.trim();
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!baseUrl || !apiKey) return null;

  const model = process.env.LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;
  const endpoint = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const systemPrompt = buildSystemPrompt(currentCriteria, language, catalogContext, surface, visibleSchools);
  const recentMessages = messages.slice(-12).map((m) => ({ role: m.role, content: m.content.slice(0, 1500) }));
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), resolveLlmTimeoutMs());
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
        messages: [{ role: 'system', content: systemPrompt }, ...recentMessages],
      }),
      signal: controller.signal,
    });
    if (!response.ok) return fallbackNull(`LLM HTTP ${response.status}`);

    const data = (await response.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const rawContent = data?.choices?.[0]?.message?.content;
    if (typeof rawContent !== 'string' || !rawContent.trim()) return fallbackNull('LLM returned empty content');

    const parsed = parseLlmJsonPayload(rawContent);
    if (!parsed) return fallbackNull('LLM output failed JSON parsing');
    return { payload: parsed, model: data.model || model };
  } catch (err) {
    return fallbackNull(`LLM request failed (${err instanceof Error ? err.message : String(err)})`);
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface HandleDiscoveryChatOptions {
  decisionNluFn?: (input: ExploreDecisionNluInput) => Promise<ExploreDecisionResult>;
  llmCallFn?: typeof callOpenAiCompatibleLlm;
}

function isExploreFastFilterBypassEnabled(): boolean {
  const raw = (process.env.EXPLORE_FAST_FILTER_BYPASS ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function mergeUniqueArray<T extends string>(a?: T[], b?: T[]): T[] | undefined {
  const merged = Array.from(new Set([...(a ?? []), ...(b ?? [])]));
  return merged.length > 0 ? merged : undefined;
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
  const mergedTopics = Array.from(
    new Set<TerminologyTopic>([
      ...(det.terminologyTopics ?? []),
      ...(decision.terminologyTopics as TerminologyTopic[]),
    ])
  );

  if (det.isPureTerminologyQuestion || isDecisionPureTerminology) {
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

  const buildResponse = (
    extractedCriteria: ExtractedExploreCriteria,
    preview: DiscoveryPreviewResponse,
    reply: string,
    suggestedReplies: string[],
    readyToExplore: boolean,
    mode: DiscoveryChatResponse['mode'],
    model: string | null,
    criteriaDelta?: DiscoveryCriteriaDelta
  ): DiscoveryChatResponse => ({
    reply, suggestedReplies, extractedCriteria, readyToExplore, mode, model,
    criteriaDelta:
      criteriaDelta ??
      computeCriteriaDelta(baseCriteria, extractedCriteria, previousMatchCount, preview.matchCount, language),
    matchCount: preview.matchCount,
    sampleSchools: preview.sampleSchools,
  });

  const decisionNluFn = options?.decisionNluFn ?? runExploreDecisionNlu;
  const llmCallFn = options?.llmCallFn ?? callOpenAiCompatibleLlm;
  const [nluLatest, decisionNlu] = await Promise.all([
    Promise.resolve(extractCriteriaDeterministically(latestUserMsg, language, { hasVisibleSchools })),
    decisionNluFn({
      latestMessage: latestUserMsg, recentMessages: safeMessages,
      currentCriteria: baseCriteria, surface, hasVisibleSchools, language,
    }),
  ]);

  if (!decisionNlu.ok) {
    console.warn(
      `[ExploreChat] Decision 1 fail-open (${decisionNlu.telemetry.fallbackReason ?? 'unknown'}, ${decisionNlu.telemetry.latencyMs}ms${decisionNlu.telemetry.httpStatus ? `, HTTP ${decisionNlu.telemetry.httpStatus}` : ''}${decisionNlu.telemetry.errorDetail ? `, ${decisionNlu.telemetry.errorDetail}` : ''})`
    );
  }

  const isScopeBlocked =
    decisionNlu.ok &&
    (decisionNlu.isPromptInjection ||
      (decisionNlu.turnIntent === 'off_topic_or_abuse' &&
        decisionNlu.turnIntentConfidence > DECISION_NLU_THRESHOLDS.offTopicBlock));

  if (isScopeBlocked) {
    console.info(
      `[ExploreChat] Decision 1 scope-guard blocked (intent=${decisionNlu.turnIntent}, conf=${decisionNlu.turnIntentConfidence.toFixed(3)}, inj=${decisionNlu.promptInjectionProb.toFixed(3)}, ${decisionNlu.telemetry.latencyMs}ms)`
    );
    const preview = await previewFn(baseCriteria);
    const guard = buildScopeGuardReply(language, surface);
    return buildResponse(
      baseCriteria, preview, guard.reply, guard.suggestedReplies,
      countActiveDimensions(baseCriteria) >= 1, 'guided', 'gemini-decision-1-guard'
    );
  }

  const combinedNlu = mergeDecisionWithDeterministicNlu(nluLatest, decisionNlu, hasVisibleSchools);
  const isDecisionNonMutating =
    decisionNlu.ok &&
    (decisionNlu.turnIntent === 'pure_terminology_qa' ||
      decisionNlu.turnIntent === 'visible_school_compare') &&
    decisionNlu.turnIntentConfidence > DECISION_NLU_THRESHOLDS.nonMutatingIntent;
  const isPureNonMutatingQa = Boolean(
    combinedNlu.isPureTerminologyQuestion || combinedNlu.isVisibleSchoolQuestion || isDecisionNonMutating
  );

  const canFastSyncBypass =
    surface === 'explore' &&
    isExploreFastFilterBypassEnabled() &&
    decisionNlu.ok &&
    decisionNlu.turnIntent === 'filter_mutate' &&
    decisionNlu.turnIntentConfidence >= DECISION_NLU_THRESHOLDS.fastFilterBypass &&
    !isPureNonMutatingQa &&
    !decisionNlu.hasOpenEndedQuestion &&
    !decisionNlu.asksUnavailableOutcomes &&
    !decisionNlu.mentionsSpecificSchoolName &&
    (Object.keys(combinedNlu.patch).length > 0 || combinedNlu.clearFields.length > 0);

  if (canFastSyncBypass) {
    const extractedCriteria = mergeCriteria(baseCriteria, combinedNlu.patch, combinedNlu.clearFields);
    const preview = await previewFn(extractedCriteria);
    const criteriaDelta = computeCriteriaDelta(
      baseCriteria, extractedCriteria, previousMatchCount, preview.matchCount, language
    );
    const newlyMentionedNonUs = (combinedNlu.patch.nonUsRegionsMentioned ?? []) as NonUsRegionCode[];
    const fastSync = buildFastSyncExploreReply(
      extractedCriteria, criteriaDelta, preview.matchCount, language, newlyMentionedNonUs, resolvedCatalogContext
    );
    return buildResponse(
      extractedCriteria, preview, fastSync.reply, fastSync.suggestedReplies,
      countActiveDimensions(extractedCriteria) >= 1 || userTurnCount >= 2,
      'llm', 'gemini-decision-1-fast', criteriaDelta
    );
  }

  const llmResult = await llmCallFn(
    safeMessages, baseCriteria, language, resolvedCatalogContext, surface, safeVisibleSchools
  );

  if (llmResult) {
    const { payload, model } = llmResult;
    let extractedCriteria: ExtractedExploreCriteria;
    if (isPureNonMutatingQa) {
      extractedCriteria = baseCriteria;
    } else {
      const { safetyPatch, effectiveClearFields } = applySafetyNetNlu(
        payload.criteriaPatch, payload.clearFields, combinedNlu
      );
      const mergedWithSafety = mergeCriteria(baseCriteria, safetyPatch, effectiveClearFields);
      const patchWithFlags: ExtractedExploreCriteria = {
        ...payload.criteriaPatch,
        ...(payload.rawOnlyRankedFalse ? { onlyRanked: false } : {}),
        ...(payload.rawMeritAidFalse ? { meritAid: false } : {}),
        ...(payload.rawSortDefault ? { sort: 'default' } : {}),
      };
      extractedCriteria = mergeCriteria(mergedWithSafety, patchWithFlags);
    }

    const preview = await previewFn(extractedCriteria);
    const activeCount = countActiveDimensions(extractedCriteria);
    const readyToExplore =
      (payload.readyToExplore && (activeCount >= 1 || userTurnCount >= 2)) || activeCount >= 2;
    const suggestedReplies =
      preview.matchCount === 0
        ? buildZeroMatchRelaxationSuggestions(extractedCriteria, language)
        : payload.suggestedReplies.length >= 2
          ? payload.suggestedReplies
          : buildDefaultSuggestions(extractedCriteria, language, preview.matchCount, surface);
    const reply = isPureNonMutatingQa
      ? payload.reply.trim()
      : ensureNonDeadEndReply(payload.reply, extractedCriteria, preview.matchCount, language, surface);

    return buildResponse(extractedCriteria, preview, reply, suggestedReplies, readyToExplore, 'llm', model);
  }

  let extractedCriteria = baseCriteria;
  if (!isPureNonMutatingQa) {
    if (Object.keys(baseCriteria).length === 0 && userTurnCount > 1) {
      for (const msg of safeMessages) {
        if (msg.role !== 'user') continue;
        const step = extractCriteriaDeterministically(msg.content, language, { hasVisibleSchools });
        if (step.isPureTerminologyQuestion || step.isVisibleSchoolQuestion) continue;
        extractedCriteria = mergeCriteria(extractedCriteria, step.patch, step.clearFields);
      }
    }
    extractedCriteria = mergeCriteria(extractedCriteria, combinedNlu.patch, combinedNlu.clearFields);
  }

  const preview = await previewFn(extractedCriteria);
  const newlyMentionedNonUs = (combinedNlu.patch.nonUsRegionsMentioned ?? []) as NonUsRegionCode[];
  const guided = buildGuidedAdvice(
    latestUserMsg, extractedCriteria, language, newlyMentionedNonUs, resolvedCatalogContext,
    {
      surface,
      matchCount: preview.matchCount,
      terminologyTopics: combinedNlu.terminologyTopics,
      isVisibleSchoolQuestion: combinedNlu.isVisibleSchoolQuestion,
      visibleSchools: safeVisibleSchools,
      asksUnavailableOutcomes: decisionNlu.asksUnavailableOutcomes,
    }
  );
  const suggestedReplies =
    preview.matchCount === 0 && !isPureNonMutatingQa
      ? buildZeroMatchRelaxationSuggestions(extractedCriteria, language)
      : guided.suggestedReplies;

  return buildResponse(
    extractedCriteria, preview, guided.reply, suggestedReplies,
    countActiveDimensions(extractedCriteria) >= 1 || userTurnCount >= 2, 'guided', null
  );
}
