/**
 * @intent: Local persistence and bidirectional URL codec for conversational university discovery across `/` and `/explore` (PRD-309, PRD-312, PRD-313).
 * @hard-gate: Keep criteria serialization aligned 1:1 with `/explore` URL query params and `/api/explore/universities` filters; preserve `DISCOVERY_CHAT_STORAGE_KEY` for session continuity across guided split state and action pills.
 */
import type {
  AcceptanceTierBucket,
  AidPerspective,
  AidPolicyFilter,
  CampusSizeBucket,
  ControlType,
  DiscoveryActionPill,
  DiscoveryChatMessage,
  DiscoveryChatMode,
  DiscoveryCriteriaDelta,
  DiscoveryGuidanceStage,
  DiscoveryPillActionPayload,
  DiscoveryPillKind,
  DiscoverySampleSchool,
  ExploreSortKey,
  ExtractedExploreCriteria,
  GuidedSplitAxis,
  NicheGradeTier,
  SubjectRankingSource,
  UsCensusRegion,
  UsNewsCategory,
} from '../types/explore.ts';
import {
  parseMultiParam,
  parseSortByParam,
  serializeSortByParam,
} from './exploreFacets.ts';

export const DISCOVERY_CHAT_STORAGE_KEY = 'collegeflow_discovery_chat_v1';
export const DISCOVERY_CHAT_SYNC_EVENT = 'collegeflow:discovery-chat-updated';

export const EXPLORE_CRITERIA_URL_KEYS = [
  'q',
  'cip',
  'state',
  'region',
  'control',
  'usnCategory',
  'minCoa',
  'maxCoa',
  'acceptTier',
  'satMin',
  'satMax',
  'actMin',
  'actMax',
  'size',
  'nicheGrade',
  'gradRateMin',
  'retentionMin',
  'rankMax',
  'onlyRanked',
  'majorRankingSource',
  'princetonTopic',
  'aidPerspective',
  'aidPolicy',
  'meritAid',
  'minNetPrice',
  'maxNetPrice',
  'minAvgAid',
  'sort',
  'sortBy',
] as const;

export interface DiscoveryChatState {
  messages: DiscoveryChatMessage[];
  criteria: ExtractedExploreCriteria;
  matchCount: number | null;
  sampleSchools: DiscoverySampleSchool[];
  skippedAxes?: GuidedSplitAxis[];
  activeSplitAxis?: GuidedSplitAxis | null;
  effectiveSplitTurns?: number;
  guidanceStage?: DiscoveryGuidanceStage | null;
}

export const VALID_SORT_KEYS: ReadonlySet<ExploreSortKey> = new Set([
  'default',
  'usnews_asc',
  'qs_asc',
  'the_asc',
  'wsj_asc',
  'niche_asc',
  'niche_grade_asc',
  'major_rank_asc',
  'accept_asc',
  'accept_desc',
  'coa_asc',
  'grad_desc',
  'enrollment_desc',
  'net_price_asc',
  'avg_grant_desc',
  'avg_intl_award_desc',
  'avg_merit_award_desc',
  'pct_need_met_desc',
]);

const VALID_REGIONS: ReadonlySet<UsCensusRegion> = new Set([
  'NORTHEAST',
  'MIDWEST',
  'SOUTH',
  'WEST',
]);

const VALID_USN_CATEGORIES: ReadonlySet<UsNewsCategory> = new Set([
  'NATIONAL',
  'LIBERAL_ARTS',
]);

const VALID_ACCEPT_TIERS: ReadonlySet<AcceptanceTierBucket> = new Set([
  'ultra',
  'selective',
  'moderate',
  'accessible',
]);

const VALID_CAMPUS_SIZES: ReadonlySet<CampusSizeBucket> = new Set([
  'tiny',
  'small',
  'medium',
  'large',
]);

const VALID_NICHE_GRADES: ReadonlySet<NicheGradeTier> = new Set([
  'A+',
  'A',
  'A-',
  'B+',
]);

const VALID_MAJOR_RANKING_SOURCES: ReadonlySet<SubjectRankingSource> = new Set([
  'USN_UNDERGRAD',
  'QS_SUBJECT',
  'CSRANKINGS',
  'NICHE_MAJOR',
]);

const VALID_AID_PERSPECTIVES: ReadonlySet<AidPerspective> = new Set([
  'international',
  'domestic',
]);

const VALID_AID_POLICIES: ReadonlySet<AidPolicyFilter> = new Set([
  'intl_need_blind',
  'intl_need_aid',
  'intl_merit_aid',
  'dom_need_blind',
  'meets_full_need',
  'no_loan',
]);

const VALID_GUIDED_SPLIT_AXES: ReadonlySet<GuidedSplitAxis> = new Set([
  'budget',
  'school_type',
  'selectivity_outcomes',
  'major_cluster',
  'financial_aid',
  'ranking_tier',
  'region',
]);

const VALID_PILL_KINDS: ReadonlySet<DiscoveryPillKind> = new Set([
  'split',
  'proxy_split',
  'skip',
  'explain',
  'action',
  'relax',
]);

const VALID_GUIDANCE_STAGES: ReadonlySet<DiscoveryGuidanceStage> = new Set([
  'exploring',
  'converged',
  'compare',
  'zero_match',
]);

function isValidControlType(value: unknown): value is ControlType {
  return value === 'PUBLIC' || value === 'PRIVATE_NONPROFIT';
}

function isValidSortKey(value: unknown): value is ExploreSortKey {
  return typeof value === 'string' && VALID_SORT_KEYS.has(value as ExploreSortKey);
}

function isValidMode(value: unknown): value is DiscoveryChatMode {
  return value === 'llm' || value === 'guided';
}

function isValidGuidedSplitAxis(value: unknown): value is GuidedSplitAxis {
  return typeof value === 'string' && VALID_GUIDED_SPLIT_AXES.has(value as GuidedSplitAxis);
}

function isValidPillKind(value: unknown): value is DiscoveryPillKind {
  return typeof value === 'string' && VALID_PILL_KINDS.has(value as DiscoveryPillKind);
}

function isValidGuidanceStage(value: unknown): value is DiscoveryGuidanceStage {
  return typeof value === 'string' && VALID_GUIDANCE_STAGES.has(value as DiscoveryGuidanceStage);
}

function parseOptionalBoundedNumber(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (value < min || value > max) return undefined;
  return Math.round(value);
}

function parseQueryBoundedNumber(raw: string | null, min: number, max: number): number | undefined {
  if (!raw || !raw.trim()) return undefined;
  const num = Number(raw.trim());
  return parseOptionalBoundedNumber(num, min, max);
}

function parseOptionalRatio(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (value <= 0 || value > 100) return undefined;
  const normalized = value > 1 ? value / 100 : value;
  if (normalized <= 0 || normalized > 1) return undefined;
  return Math.round(normalized * 100) / 100;
}

function parseQueryRatio(raw: string | null): number | undefined {
  if (!raw || !raw.trim()) return undefined;
  const num = Number(raw.trim());
  return parseOptionalRatio(num);
}

function formatRatioParam(ratio: number): string {
  return ratio.toFixed(2);
}

function normalizeSortBy(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const serialized = serializeSortByParam(parseSortByParam(value));
  return serialized || undefined;
}

function sanitizeStringArray(value: unknown, uppercase = false): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const cleaned = uppercase ? item.trim().toUpperCase() : item.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result.length > 0 ? result : undefined;
}

function sanitizeEnumArray<T extends string>(
  value: unknown,
  validSet: ReadonlySet<T>,
  transform: 'upper' | 'lower' | 'none' = 'none'
): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<T>();
  const result: T[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const normalized =
      transform === 'upper'
        ? trimmed.toUpperCase()
        : transform === 'lower'
          ? trimmed.toLowerCase()
          : trimmed;
    if (!validSet.has(normalized as T)) continue;
    const typed = normalized as T;
    if (seen.has(typed)) continue;
    seen.add(typed);
    result.push(typed);
  }
  return result.length > 0 ? result : undefined;
}

function sanitizeStateCodes(value: unknown): string[] | undefined {
  const cleaned = sanitizeStringArray(value, true);
  if (!cleaned) return undefined;
  const valid = cleaned.filter((code) => /^[A-Z]{2}$/.test(code));
  return valid.length > 0 ? valid : undefined;
}

export function createEmptyDiscoveryChatState(): DiscoveryChatState {
  return {
    messages: [],
    criteria: {},
    matchCount: null,
    sampleSchools: [],
    skippedAxes: [],
    activeSplitAxis: null,
    effectiveSplitTurns: 0,
    guidanceStage: null,
  };
}

export function sanitizeCriteria(raw: unknown): ExtractedExploreCriteria {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const next: ExtractedExploreCriteria = {};

  if (typeof obj.q === 'string' && obj.q.trim()) {
    next.q = obj.q.trim();
  }
  if (typeof obj.cip === 'string' && obj.cip.trim()) {
    next.cip = obj.cip.trim();
  }
  const states = sanitizeStateCodes(obj.states);
  if (states) {
    next.states = states;
  }
  const regions = sanitizeEnumArray(obj.regions, VALID_REGIONS, 'upper');
  if (regions) {
    next.regions = regions;
  }
  if (isValidControlType(obj.control)) {
    next.control = obj.control;
  }
  const usnCategories = sanitizeEnumArray(obj.usnCategories, VALID_USN_CATEGORIES, 'upper');
  if (usnCategories) {
    next.usnCategories = usnCategories;
  }
  const minCoa = parseOptionalBoundedNumber(obj.minCoa, 1, 500000);
  if (minCoa !== undefined) {
    next.minCoa = minCoa;
  }
  const maxCoa = parseOptionalBoundedNumber(obj.maxCoa, 1000, 500000);
  if (maxCoa !== undefined) {
    next.maxCoa = maxCoa;
  }
  const acceptTiers = sanitizeEnumArray(obj.acceptTiers, VALID_ACCEPT_TIERS, 'lower');
  if (acceptTiers) {
    next.acceptTiers = acceptTiers;
  }
  const satMin = parseOptionalBoundedNumber(obj.satMin, 400, 1600);
  if (satMin !== undefined) {
    next.satMin = satMin;
  }
  const satMax = parseOptionalBoundedNumber(obj.satMax, 400, 1600);
  if (satMax !== undefined) {
    next.satMax = satMax;
  }
  const actMin = parseOptionalBoundedNumber(obj.actMin, 1, 36);
  if (actMin !== undefined) {
    next.actMin = actMin;
  }
  const actMax = parseOptionalBoundedNumber(obj.actMax, 1, 36);
  if (actMax !== undefined) {
    next.actMax = actMax;
  }
  const sizes = sanitizeEnumArray(obj.sizes, VALID_CAMPUS_SIZES, 'lower');
  if (sizes) {
    next.sizes = sizes;
  }
  const nicheGrades = sanitizeEnumArray(obj.nicheGrades, VALID_NICHE_GRADES, 'upper');
  if (nicheGrades) {
    next.nicheGrades = nicheGrades;
  }
  const gradRateMin = parseOptionalRatio(obj.gradRateMin);
  if (gradRateMin !== undefined) {
    next.gradRateMin = gradRateMin;
  }
  const retentionMin = parseOptionalRatio(obj.retentionMin);
  if (retentionMin !== undefined) {
    next.retentionMin = retentionMin;
  }
  const rankMax = parseOptionalBoundedNumber(obj.rankMax, 1, 1000);
  if (rankMax !== undefined) {
    next.rankMax = rankMax;
  }
  if (obj.onlyRanked === true) {
    next.onlyRanked = true;
  }
  if (
    typeof obj.majorRankingSource === 'string' &&
    VALID_MAJOR_RANKING_SOURCES.has(obj.majorRankingSource.trim().toUpperCase() as SubjectRankingSource)
  ) {
    next.majorRankingSource = obj.majorRankingSource.trim().toUpperCase() as SubjectRankingSource;
  }
  const princetonTopics = sanitizeStringArray(obj.princetonTopics, false);
  if (princetonTopics) {
    next.princetonTopics = princetonTopics;
  }
  if (
    typeof obj.aidPerspective === 'string' &&
    VALID_AID_PERSPECTIVES.has(obj.aidPerspective.trim().toLowerCase() as AidPerspective)
  ) {
    next.aidPerspective = obj.aidPerspective.trim().toLowerCase() as AidPerspective;
  }
  const aidPolicies = sanitizeEnumArray(obj.aidPolicies, VALID_AID_POLICIES, 'lower');
  if (aidPolicies) {
    next.aidPolicies = aidPolicies;
  }
  if (obj.meritAid === true) {
    next.meritAid = true;
  }
  const minNetPrice = parseOptionalBoundedNumber(obj.minNetPrice, 1, 500000);
  if (minNetPrice !== undefined) {
    next.minNetPrice = minNetPrice;
  }
  const maxNetPrice = parseOptionalBoundedNumber(obj.maxNetPrice, 1, 500000);
  if (maxNetPrice !== undefined) {
    next.maxNetPrice = maxNetPrice;
  }
  const minAvgAid = parseOptionalBoundedNumber(obj.minAvgAid, 1, 500000);
  if (minAvgAid !== undefined) {
    next.minAvgAid = minAvgAid;
  }
  if (isValidSortKey(obj.sort) && obj.sort !== 'default') {
    next.sort = obj.sort;
  }
  const sortBy = normalizeSortBy(obj.sortBy);
  if (sortBy) {
    next.sortBy = sortBy;
  }

  if (obj.background && typeof obj.background === 'object') {
    const bgObj = obj.background as Record<string, unknown>;
    const sat = parseOptionalBoundedNumber(bgObj.sat, 400, 1600);
    const act = parseOptionalBoundedNumber(bgObj.act, 1, 36);
    const annualBudgetUsd = parseOptionalBoundedNumber(bgObj.annualBudgetUsd, 1000, 500000);
    if (sat !== undefined || act !== undefined || annualBudgetUsd !== undefined) {
      next.background = {
        ...(sat !== undefined ? { sat } : {}),
        ...(act !== undefined ? { act } : {}),
        ...(annualBudgetUsd !== undefined ? { annualBudgetUsd } : {}),
      };
    }
  }

  if (typeof obj.regionNote === 'string' && obj.regionNote.trim()) {
    next.regionNote = obj.regionNote.trim();
  }
  const nonUs = sanitizeStringArray(obj.nonUsRegionsMentioned, false);
  if (nonUs) {
    next.nonUsRegionsMentioned = nonUs;
  }
  const focusNotes = sanitizeStringArray(obj.focusNotes, false);
  if (focusNotes) {
    next.focusNotes = focusNotes;
  }

  return next;
}

function sanitizeCriteriaDelta(raw: unknown): DiscoveryCriteriaDelta | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.currentMatchCount !== 'number' || !Number.isFinite(obj.currentMatchCount) || obj.currentMatchCount < 0) {
    return undefined;
  }
  const previousMatchCount =
    typeof obj.previousMatchCount === 'number' &&
    Number.isFinite(obj.previousMatchCount) &&
    obj.previousMatchCount >= 0
      ? Math.round(obj.previousMatchCount)
      : null;
  const changedKeys = sanitizeStringArray(obj.changedKeys, false);

  return {
    added: sanitizeStringArray(obj.added, false) ?? [],
    updated: sanitizeStringArray(obj.updated, false) ?? [],
    removed: sanitizeStringArray(obj.removed, false) ?? [],
    ...(changedKeys ? { changedKeys } : {}),
    previousMatchCount,
    currentMatchCount: Math.round(obj.currentMatchCount),
  };
}

function sanitizeSkippedAxes(raw: unknown): GuidedSplitAxis[] {
  return sanitizeEnumArray(raw, VALID_GUIDED_SPLIT_AXES, 'lower') ?? [];
}

function sanitizeActionPills(raw: unknown): DiscoveryActionPill[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const pills: DiscoveryActionPill[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.id.trim()) continue;
    if (typeof obj.label !== 'string' || !obj.label.trim()) continue;
    if (!isValidPillKind(obj.kind)) continue;
    const id = obj.id.trim();
    if (seen.has(id)) continue;
    seen.add(id);

    const axis = isValidGuidedSplitAxis(obj.axis) ? obj.axis : undefined;
    const count =
      typeof obj.count === 'number' && Number.isFinite(obj.count) && obj.count >= 0
        ? Math.round(obj.count)
        : obj.count === null
          ? null
          : undefined;
    const rawPatch =
      obj.actionPatch && typeof obj.actionPatch === 'object'
        ? sanitizeCriteria(obj.actionPatch)
        : undefined;
    const actionPatch =
      rawPatch && Object.keys(rawPatch).length > 0 ? rawPatch : undefined;
    const clearFields = sanitizeStringArray(obj.clearFields, false);
    const skipAxis = isValidGuidedSplitAxis(obj.skipAxis) ? obj.skipAxis : undefined;
    const explainAxis = isValidGuidedSplitAxis(obj.explainAxis) ? obj.explainAxis : undefined;
    const navigateToExplore = obj.navigateToExplore === true ? true : undefined;

    pills.push({
      id,
      label: obj.label.trim(),
      kind: obj.kind,
      ...(axis ? { axis } : {}),
      ...(count !== undefined ? { count } : {}),
      ...(actionPatch ? { actionPatch } : {}),
      ...(clearFields ? { clearFields } : {}),
      ...(skipAxis ? { skipAxis } : {}),
      ...(explainAxis ? { explainAxis } : {}),
      ...(navigateToExplore ? { navigateToExplore } : {}),
    });
  }
  return pills.length > 0 ? pills : undefined;
}

export function buildPillActionPayload(
  pill: DiscoveryActionPill
): DiscoveryPillActionPayload {
  return {
    id: pill.id,
    kind: pill.kind,
    ...(pill.axis ? { axis: pill.axis } : {}),
    ...(pill.actionPatch ? { actionPatch: pill.actionPatch } : {}),
    ...(pill.clearFields && pill.clearFields.length > 0
      ? { clearFields: [...pill.clearFields] }
      : {}),
    ...(pill.skipAxis ? { skipAxis: pill.skipAxis } : {}),
    ...(pill.explainAxis ? { explainAxis: pill.explainAxis } : {}),
  };
}

export function getGuidedAxisForCriterionKey(key: string): GuidedSplitAxis | null {
  switch (key) {
    case 'minCoa':
    case 'maxCoa':
    case 'minNetPrice':
    case 'maxNetPrice':
    case 'annualBudgetUsd':
      return 'budget';
    case 'control':
    case 'usnCategory':
    case 'usnCategories':
    case 'size':
    case 'sizes':
      return 'school_type';
    case 'acceptTier':
    case 'acceptTiers':
    case 'gradRateMin':
    case 'retentionMin':
    case 'satMin':
    case 'satMax':
    case 'actMin':
    case 'actMax':
    case 'satRange':
    case 'actRange':
      return 'selectivity_outcomes';
    case 'cip':
      return 'major_cluster';
    case 'aidPerspective':
    case 'aidPolicy':
    case 'aidPolicies':
    case 'meritAid':
    case 'minAvgAid':
      return 'financial_aid';
    case 'rankMax':
    case 'onlyRanked':
      return 'ranking_tier';
    case 'region':
    case 'regions':
    case 'state':
    case 'states':
      return 'region';
    default:
      return null;
  }
}

function sanitizeMessages(raw: unknown): DiscoveryChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const messages: DiscoveryChatMessage[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (obj.role !== 'user' && obj.role !== 'assistant') continue;
    if (typeof obj.content !== 'string' || !obj.content.trim()) continue;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id : `msg_${messages.length}`;
    const createdAt = typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt : new Date().toISOString();
    const suggestedReplies = sanitizeStringArray(obj.suggestedReplies, false);
    const actionPills = sanitizeActionPills(obj.actionPills);
    const mode = isValidMode(obj.mode) ? obj.mode : undefined;
    const model = typeof obj.model === 'string' ? obj.model : obj.model === null ? null : undefined;
    const criteriaDelta = sanitizeCriteriaDelta(obj.criteriaDelta);

    messages.push({
      id,
      role: obj.role,
      content: obj.content,
      createdAt,
      ...(suggestedReplies ? { suggestedReplies } : {}),
      ...(actionPills ? { actionPills } : {}),
      ...(mode ? { mode } : {}),
      ...(model !== undefined ? { model } : {}),
      ...(criteriaDelta !== undefined ? { criteriaDelta } : {}),
    });
  }
  return messages;
}

function sanitizeSampleSchools(raw: unknown): DiscoverySampleSchool[] {
  if (!Array.isArray(raw)) return [];
  const schools: DiscoverySampleSchool[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.universityId !== 'string' || !obj.universityId.trim()) continue;
    if (typeof obj.nameEn !== 'string' || !obj.nameEn.trim()) continue;
    if (seen.has(obj.universityId)) continue;
    seen.add(obj.universityId);

    const controlType = isValidControlType(obj.controlType)
      ? obj.controlType
      : obj.controlType === null
        ? null
        : undefined;
    const acceptanceRate =
      typeof obj.acceptanceRate === 'number' &&
      Number.isFinite(obj.acceptanceRate) &&
      obj.acceptanceRate >= 0 &&
      obj.acceptanceRate <= 1
        ? obj.acceptanceRate
        : obj.acceptanceRate === null
          ? null
          : undefined;
    const estimatedOutOfStateCoa =
      typeof obj.estimatedOutOfStateCoa === 'number' &&
      Number.isFinite(obj.estimatedOutOfStateCoa) &&
      obj.estimatedOutOfStateCoa >= 0
        ? Math.round(obj.estimatedOutOfStateCoa)
        : obj.estimatedOutOfStateCoa === null
          ? null
          : undefined;

    schools.push({
      universityId: obj.universityId,
      nameEn: obj.nameEn,
      nameZh: typeof obj.nameZh === 'string' ? obj.nameZh : null,
      state: typeof obj.state === 'string' ? obj.state : null,
      ...(controlType !== undefined ? { controlType } : {}),
      rankingUsNews:
        typeof obj.rankingUsNews === 'number' && Number.isFinite(obj.rankingUsNews)
          ? obj.rankingUsNews
          : null,
      ...(acceptanceRate !== undefined ? { acceptanceRate } : {}),
      ...(estimatedOutOfStateCoa !== undefined ? { estimatedOutOfStateCoa } : {}),
    });
  }
  return schools;
}

function emitDiscoveryChatSync(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(DISCOVERY_CHAT_SYNC_EVENT));
  } catch {
    // Ignore event dispatch errors in restricted environments
  }
}

export function loadDiscoveryChat(): DiscoveryChatState {
  if (typeof window === 'undefined') return createEmptyDiscoveryChatState();
  try {
    const raw = window.localStorage.getItem(DISCOVERY_CHAT_STORAGE_KEY);
    if (!raw) return createEmptyDiscoveryChatState();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return createEmptyDiscoveryChatState();

    const matchCount =
      typeof parsed.matchCount === 'number' && Number.isFinite(parsed.matchCount) && parsed.matchCount >= 0
        ? Math.round(parsed.matchCount)
        : null;
    const effectiveSplitTurns =
      typeof parsed.effectiveSplitTurns === 'number' &&
      Number.isFinite(parsed.effectiveSplitTurns) &&
      parsed.effectiveSplitTurns >= 0
        ? Math.round(parsed.effectiveSplitTurns)
        : 0;

    return {
      messages: sanitizeMessages(parsed.messages),
      criteria: sanitizeCriteria(parsed.criteria),
      matchCount,
      sampleSchools: sanitizeSampleSchools(parsed.sampleSchools),
      skippedAxes: sanitizeSkippedAxes(parsed.skippedAxes),
      activeSplitAxis: isValidGuidedSplitAxis(parsed.activeSplitAxis)
        ? parsed.activeSplitAxis
        : null,
      effectiveSplitTurns,
      guidanceStage: isValidGuidanceStage(parsed.guidanceStage)
        ? parsed.guidanceStage
        : null,
    };
  } catch {
    return createEmptyDiscoveryChatState();
  }
}

export function saveDiscoveryChat(state: DiscoveryChatState): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized: DiscoveryChatState = {
      messages: sanitizeMessages(state.messages),
      criteria: sanitizeCriteria(state.criteria),
      matchCount:
        typeof state.matchCount === 'number' &&
        Number.isFinite(state.matchCount) &&
        state.matchCount >= 0
          ? Math.round(state.matchCount)
          : null,
      sampleSchools: sanitizeSampleSchools(state.sampleSchools),
      skippedAxes: sanitizeSkippedAxes(state.skippedAxes),
      activeSplitAxis: isValidGuidedSplitAxis(state.activeSplitAxis)
        ? state.activeSplitAxis
        : null,
      effectiveSplitTurns:
        typeof state.effectiveSplitTurns === 'number' &&
        Number.isFinite(state.effectiveSplitTurns) &&
        state.effectiveSplitTurns >= 0
          ? Math.round(state.effectiveSplitTurns)
          : 0,
      guidanceStage: isValidGuidanceStage(state.guidanceStage)
        ? state.guidanceStage
        : null,
    };
    window.localStorage.setItem(DISCOVERY_CHAT_STORAGE_KEY, JSON.stringify(normalized));
    emitDiscoveryChatSync();
  } catch {
    // Ignore storage quota or restricted-mode errors
  }
}

export function clearDiscoveryChat(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DISCOVERY_CHAT_STORAGE_KEY);
    emitDiscoveryChatSync();
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

export function subscribeDiscoveryChat(
  listener: (state: DiscoveryChatState) => void
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  const onCustomSync = () => {
    listener(loadDiscoveryChat());
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== DISCOVERY_CHAT_STORAGE_KEY) return;
    listener(loadDiscoveryChat());
  };
  window.addEventListener(DISCOVERY_CHAT_SYNC_EVENT, onCustomSync);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(DISCOVERY_CHAT_SYNC_EVENT, onCustomSync);
    window.removeEventListener('storage', onStorage);
  };
}

export function hasActiveCriteria(criteria: ExtractedExploreCriteria): boolean {
  const s = sanitizeCriteria(criteria);
  if (s.q) return true;
  if (s.cip) return true;
  if (s.states && s.states.length > 0) return true;
  if (s.regions && s.regions.length > 0) return true;
  if (s.control) return true;
  if (s.usnCategories && s.usnCategories.length > 0) return true;
  if (s.minCoa != null) return true;
  if (s.maxCoa != null) return true;
  if (s.acceptTiers && s.acceptTiers.length > 0) return true;
  if (s.satMin != null || s.satMax != null) return true;
  if (s.actMin != null || s.actMax != null) return true;
  if (s.sizes && s.sizes.length > 0) return true;
  if (s.nicheGrades && s.nicheGrades.length > 0) return true;
  if (s.gradRateMin != null) return true;
  if (s.retentionMin != null) return true;
  if (s.rankMax != null) return true;
  if (s.onlyRanked === true) return true;
  if (s.majorRankingSource) return true;
  if (s.princetonTopics && s.princetonTopics.length > 0) return true;
  if (s.aidPolicies && s.aidPolicies.length > 0) return true;
  if (s.meritAid === true) return true;
  if (s.minNetPrice != null || s.maxNetPrice != null) return true;
  if (s.minAvgAid != null) return true;
  if (s.sort && s.sort !== 'default') return true;
  if (s.sortBy) return true;
  if (s.background?.sat != null) return true;
  if (s.background?.act != null) return true;
  if (s.background?.annualBudgetUsd != null) return true;
  if (s.focusNotes && s.focusNotes.length > 0) return true;
  return false;
}

function writeCriteriaToSearchParams(
  params: URLSearchParams,
  criteria: ExtractedExploreCriteria
): void {
  const s = sanitizeCriteria(criteria);

  if (s.q) params.set('q', s.q);
  if (s.cip) params.set('cip', s.cip);
  if (s.states && s.states.length > 0) params.set('state', s.states.join(','));
  if (s.regions && s.regions.length > 0) params.set('region', s.regions.join(','));
  if (s.control) params.set('control', s.control);
  if (s.usnCategories && s.usnCategories.length > 0) {
    params.set('usnCategory', s.usnCategories.join(','));
  }
  if (s.minCoa != null) params.set('minCoa', String(s.minCoa));
  if (s.maxCoa != null) params.set('maxCoa', String(s.maxCoa));
  if (s.acceptTiers && s.acceptTiers.length > 0) {
    params.set('acceptTier', s.acceptTiers.join(','));
  }
  if (s.satMin != null) params.set('satMin', String(s.satMin));
  if (s.satMax != null) params.set('satMax', String(s.satMax));
  if (s.actMin != null) params.set('actMin', String(s.actMin));
  if (s.actMax != null) params.set('actMax', String(s.actMax));
  if (s.sizes && s.sizes.length > 0) params.set('size', s.sizes.join(','));
  if (s.nicheGrades && s.nicheGrades.length > 0) {
    params.set('nicheGrade', s.nicheGrades.join(','));
  }
  if (s.gradRateMin != null) params.set('gradRateMin', formatRatioParam(s.gradRateMin));
  if (s.retentionMin != null) params.set('retentionMin', formatRatioParam(s.retentionMin));
  if (s.rankMax != null) params.set('rankMax', String(s.rankMax));
  if (s.onlyRanked === true) params.set('onlyRanked', 'true');
  if (s.majorRankingSource) params.set('majorRankingSource', s.majorRankingSource);
  if (s.princetonTopics && s.princetonTopics.length > 0) {
    params.set('princetonTopic', s.princetonTopics.join(','));
  }
  if (s.aidPerspective) params.set('aidPerspective', s.aidPerspective);
  if (s.aidPolicies && s.aidPolicies.length > 0) {
    params.set('aidPolicy', s.aidPolicies.join(','));
  }
  if (s.meritAid === true) params.set('meritAid', '1');
  if (s.minNetPrice != null) params.set('minNetPrice', String(s.minNetPrice));
  if (s.maxNetPrice != null) params.set('maxNetPrice', String(s.maxNetPrice));
  if (s.minAvgAid != null) params.set('minAvgAid', String(s.minAvgAid));
  if (s.sort && s.sort !== 'default') params.set('sort', s.sort);
  if (s.sortBy) params.set('sortBy', s.sortBy);
}

export function buildExploreQueryFromCriteria(
  criteria: ExtractedExploreCriteria,
  includeFromChat = false
): string {
  const params = new URLSearchParams();
  writeCriteriaToSearchParams(params, criteria);
  if (includeFromChat) {
    params.set('from', 'chat');
  }
  return params.toString();
}

export function parseExploreCriteriaFromSearchParams(
  params: URLSearchParams,
  baseCriteria?: ExtractedExploreCriteria
): ExtractedExploreCriteria {
  const next: ExtractedExploreCriteria = {};

  const q = params.get('q')?.trim();
  if (q) next.q = q;

  const cip = params.get('cip')?.trim();
  if (cip) next.cip = cip;

  const states = sanitizeStateCodes(parseMultiParam(params.get('state')));
  if (states) next.states = states;

  const regions = sanitizeEnumArray(
    parseMultiParam(params.get('region')),
    VALID_REGIONS,
    'upper'
  );
  if (regions) next.regions = regions;

  const controls = sanitizeEnumArray<ControlType>(
    parseMultiParam(params.get('control')),
    new Set<ControlType>(['PUBLIC', 'PRIVATE_NONPROFIT']),
    'upper'
  );
  if (controls && controls.length === 1) {
    next.control = controls[0];
  }

  const usnCategories = sanitizeEnumArray(
    parseMultiParam(params.get('usnCategory')),
    VALID_USN_CATEGORIES,
    'upper'
  );
  if (usnCategories) next.usnCategories = usnCategories;

  const minCoa = parseQueryBoundedNumber(params.get('minCoa'), 1, 500000);
  if (minCoa !== undefined) next.minCoa = minCoa;

  const maxCoa = parseQueryBoundedNumber(params.get('maxCoa'), 1000, 500000);
  if (maxCoa !== undefined) next.maxCoa = maxCoa;

  const acceptTiers = sanitizeEnumArray(
    parseMultiParam(params.get('acceptTier')),
    VALID_ACCEPT_TIERS,
    'lower'
  );
  if (acceptTiers) next.acceptTiers = acceptTiers;

  const satMin = parseQueryBoundedNumber(params.get('satMin'), 400, 1600);
  if (satMin !== undefined) next.satMin = satMin;

  const satMax = parseQueryBoundedNumber(params.get('satMax'), 400, 1600);
  if (satMax !== undefined) next.satMax = satMax;

  const actMin = parseQueryBoundedNumber(params.get('actMin'), 1, 36);
  if (actMin !== undefined) next.actMin = actMin;

  const actMax = parseQueryBoundedNumber(params.get('actMax'), 1, 36);
  if (actMax !== undefined) next.actMax = actMax;

  const sizes = sanitizeEnumArray(
    parseMultiParam(params.get('size')),
    VALID_CAMPUS_SIZES,
    'lower'
  );
  if (sizes) next.sizes = sizes;

  const nicheGrades = sanitizeEnumArray(
    parseMultiParam(params.get('nicheGrade')),
    VALID_NICHE_GRADES,
    'upper'
  );
  if (nicheGrades) next.nicheGrades = nicheGrades;

  const gradRateMin = parseQueryRatio(params.get('gradRateMin'));
  if (gradRateMin !== undefined) next.gradRateMin = gradRateMin;

  const retentionMin = parseQueryRatio(params.get('retentionMin'));
  if (retentionMin !== undefined) next.retentionMin = retentionMin;

  const rankMax = parseQueryBoundedNumber(params.get('rankMax'), 1, 1000);
  if (rankMax !== undefined) next.rankMax = rankMax;

  const onlyRankedRaw = params.get('onlyRanked')?.trim().toLowerCase();
  if (onlyRankedRaw === 'true' || onlyRankedRaw === '1') {
    next.onlyRanked = true;
  }

  const majorRankingSourceRaw = params.get('majorRankingSource')?.trim().toUpperCase();
  if (
    majorRankingSourceRaw &&
    VALID_MAJOR_RANKING_SOURCES.has(majorRankingSourceRaw as SubjectRankingSource)
  ) {
    next.majorRankingSource = majorRankingSourceRaw as SubjectRankingSource;
  }

  const princetonTopics = sanitizeStringArray(
    parseMultiParam(params.get('princetonTopic')),
    false
  );
  if (princetonTopics) next.princetonTopics = princetonTopics;

  const aidPerspectiveRaw = params.get('aidPerspective')?.trim().toLowerCase();
  if (
    aidPerspectiveRaw &&
    VALID_AID_PERSPECTIVES.has(aidPerspectiveRaw as AidPerspective)
  ) {
    next.aidPerspective = aidPerspectiveRaw as AidPerspective;
  }

  const aidPolicies = sanitizeEnumArray(
    parseMultiParam(params.get('aidPolicy')),
    VALID_AID_POLICIES,
    'lower'
  );
  if (aidPolicies) next.aidPolicies = aidPolicies;

  const meritAidRaw = params.get('meritAid')?.trim().toLowerCase();
  if (meritAidRaw === '1' || meritAidRaw === 'true') {
    next.meritAid = true;
  }

  const minNetPrice = parseQueryBoundedNumber(params.get('minNetPrice'), 1, 500000);
  if (minNetPrice !== undefined) next.minNetPrice = minNetPrice;

  const maxNetPrice = parseQueryBoundedNumber(params.get('maxNetPrice'), 1, 500000);
  if (maxNetPrice !== undefined) next.maxNetPrice = maxNetPrice;

  const minAvgAid = parseQueryBoundedNumber(params.get('minAvgAid'), 1, 500000);
  if (minAvgAid !== undefined) next.minAvgAid = minAvgAid;

  const sortRaw = params.get('sort')?.trim();
  if (isValidSortKey(sortRaw) && sortRaw !== 'default') {
    next.sort = sortRaw;
  }

  const sortBy = normalizeSortBy(params.get('sortBy'));
  if (sortBy) {
    next.sortBy = sortBy;
  }

  if (baseCriteria) {
    const cleanBase = sanitizeCriteria(baseCriteria);
    if (cleanBase.background) {
      next.background = { ...cleanBase.background };
    }
    if (cleanBase.regionNote) {
      next.regionNote = cleanBase.regionNote;
    }
    if (cleanBase.nonUsRegionsMentioned) {
      next.nonUsRegionsMentioned = [...cleanBase.nonUsRegionsMentioned];
    }
    if (cleanBase.focusNotes) {
      next.focusNotes = [...cleanBase.focusNotes];
    }
  }

  return next;
}

export function applyCriteriaToSearchParams(
  currentParams: URLSearchParams,
  nextCriteria: ExtractedExploreCriteria,
  options?: { preserveFrom?: boolean }
): URLSearchParams {
  const next = new URLSearchParams(currentParams);

  for (const key of EXPLORE_CRITERIA_URL_KEYS) {
    next.delete(key);
  }
  next.delete('page');

  if (!options?.preserveFrom) {
    next.delete('from');
  }

  writeCriteriaToSearchParams(next, nextCriteria);
  return next;
}

export function removeCriterionKey(
  criteria: ExtractedExploreCriteria,
  key: string
): ExtractedExploreCriteria {
  const next: ExtractedExploreCriteria = {
    ...criteria,
    ...(criteria.states ? { states: [...criteria.states] } : {}),
    ...(criteria.regions ? { regions: [...criteria.regions] } : {}),
    ...(criteria.usnCategories ? { usnCategories: [...criteria.usnCategories] } : {}),
    ...(criteria.acceptTiers ? { acceptTiers: [...criteria.acceptTiers] } : {}),
    ...(criteria.sizes ? { sizes: [...criteria.sizes] } : {}),
    ...(criteria.nicheGrades ? { nicheGrades: [...criteria.nicheGrades] } : {}),
    ...(criteria.princetonTopics ? { princetonTopics: [...criteria.princetonTopics] } : {}),
    ...(criteria.aidPolicies ? { aidPolicies: [...criteria.aidPolicies] } : {}),
    ...(criteria.background ? { background: { ...criteria.background } } : {}),
    ...(criteria.nonUsRegionsMentioned
      ? { nonUsRegionsMentioned: [...criteria.nonUsRegionsMentioned] }
      : {}),
    ...(criteria.focusNotes ? { focusNotes: [...criteria.focusNotes] } : {}),
  };

  if (key.startsWith('focusNote:')) {
    const target = key.slice('focusNote:'.length);
    if (next.focusNotes) {
      const remaining = next.focusNotes.filter((note) => note !== target);
      if (remaining.length > 0) {
        next.focusNotes = remaining;
      } else {
        delete next.focusNotes;
      }
    }
    return next;
  }

  switch (key) {
    case 'q':
      delete next.q;
      break;
    case 'cip':
      delete next.cip;
      break;
    case 'state':
    case 'states':
      delete next.states;
      break;
    case 'region':
    case 'regions':
      delete next.regions;
      break;
    case 'control':
      delete next.control;
      break;
    case 'usnCategory':
    case 'usnCategories':
      delete next.usnCategories;
      break;
    case 'minCoa':
      delete next.minCoa;
      break;
    case 'maxCoa':
      delete next.maxCoa;
      break;
    case 'acceptTier':
    case 'acceptTiers':
      delete next.acceptTiers;
      break;
    case 'satMin':
      delete next.satMin;
      break;
    case 'satMax':
      delete next.satMax;
      break;
    case 'actMin':
      delete next.actMin;
      break;
    case 'actMax':
      delete next.actMax;
      break;
    case 'size':
    case 'sizes':
      delete next.sizes;
      break;
    case 'nicheGrade':
    case 'nicheGrades':
      delete next.nicheGrades;
      break;
    case 'gradRateMin':
      delete next.gradRateMin;
      break;
    case 'retentionMin':
      delete next.retentionMin;
      break;
    case 'rankMax':
      delete next.rankMax;
      break;
    case 'onlyRanked':
      delete next.onlyRanked;
      break;
    case 'majorRankingSource':
      delete next.majorRankingSource;
      break;
    case 'princetonTopic':
    case 'princetonTopics':
      delete next.princetonTopics;
      break;
    case 'aidPerspective':
      delete next.aidPerspective;
      break;
    case 'aidPolicy':
    case 'aidPolicies':
      delete next.aidPolicies;
      break;
    case 'meritAid':
      delete next.meritAid;
      break;
    case 'minNetPrice':
      delete next.minNetPrice;
      break;
    case 'maxNetPrice':
      delete next.maxNetPrice;
      break;
    case 'minAvgAid':
      delete next.minAvgAid;
      break;
    case 'sort':
      delete next.sort;
      break;
    case 'sortBy':
      delete next.sortBy;
      break;
    case 'sat':
    case 'act':
    case 'annualBudgetUsd':
      if (next.background) {
        delete next.background[key];
        if (
          next.background.sat == null &&
          next.background.act == null &&
          next.background.annualBudgetUsd == null
        ) {
          delete next.background;
        }
      }
      break;
    default:
      break;
  }

  return next;
}
