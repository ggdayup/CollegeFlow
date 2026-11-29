/**
 * @intent: Local persistence and URL handoff helpers for conversational university discovery (PRD-309).
 * @hard-gate: Keep criteria serialization aligned 1:1 with /explore URL query params and /api/explore/universities filters.
 */
import type {
  ControlType,
  DiscoveryChatMessage,
  DiscoveryChatMode,
  DiscoveryCriteriaDelta,
  DiscoverySampleSchool,
  ExploreSortKey,
  ExtractedExploreCriteria,
} from '../types/explore';

export const DISCOVERY_CHAT_STORAGE_KEY = 'collegeflow_discovery_chat_v1';

export interface DiscoveryChatState {
  messages: DiscoveryChatMessage[];
  criteria: ExtractedExploreCriteria;
  matchCount: number | null;
  sampleSchools: DiscoverySampleSchool[];
}

const VALID_SORT_KEYS: ReadonlySet<ExploreSortKey> = new Set([
  'default',
  'usnews_asc',
  'accept_asc',
  'accept_desc',
  'coa_asc',
  'grad_desc',
  'enrollment_desc',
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

function parseOptionalBoundedNumber(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (value < min || value > max) return undefined;
  return Math.round(value);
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

export function createEmptyDiscoveryChatState(): DiscoveryChatState {
  return {
    messages: [],
    criteria: {},
    matchCount: null,
    sampleSchools: [],
  };
}

function sanitizeCriteria(raw: unknown): ExtractedExploreCriteria {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const next: ExtractedExploreCriteria = {};

  if (typeof obj.q === 'string' && obj.q.trim()) {
    next.q = obj.q.trim();
  }
  if (typeof obj.cip === 'string' && obj.cip.trim()) {
    next.cip = obj.cip.trim();
  }
  const states = sanitizeStringArray(obj.states, true);
  if (states) {
    next.states = states;
  }
  if (isValidControlType(obj.control)) {
    next.control = obj.control;
  }
  const maxCoa = parseOptionalBoundedNumber(obj.maxCoa, 1000, 500000);
  if (maxCoa !== undefined) {
    next.maxCoa = maxCoa;
  }
  if (obj.onlyRanked === true) {
    next.onlyRanked = true;
  }
  if (isValidSortKey(obj.sort) && obj.sort !== 'default') {
    next.sort = obj.sort;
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

  return {
    added: sanitizeStringArray(obj.added, false) ?? [],
    updated: sanitizeStringArray(obj.updated, false) ?? [],
    removed: sanitizeStringArray(obj.removed, false) ?? [],
    previousMatchCount,
    currentMatchCount: Math.round(obj.currentMatchCount),
  };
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
    const mode = isValidMode(obj.mode) ? obj.mode : undefined;
    const model = typeof obj.model === 'string' ? obj.model : obj.model === null ? null : undefined;
    const criteriaDelta = sanitizeCriteriaDelta(obj.criteriaDelta);

    messages.push({
      id,
      role: obj.role,
      content: obj.content,
      createdAt,
      ...(suggestedReplies ? { suggestedReplies } : {}),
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

    return {
      messages: sanitizeMessages(parsed.messages),
      criteria: sanitizeCriteria(parsed.criteria),
      matchCount,
      sampleSchools: sanitizeSampleSchools(parsed.sampleSchools),
    };
  } catch {
    return createEmptyDiscoveryChatState();
  }
}

export function saveDiscoveryChat(state: DiscoveryChatState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DISCOVERY_CHAT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or restricted-mode errors
  }
}

export function clearDiscoveryChat(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DISCOVERY_CHAT_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

export function hasActiveCriteria(criteria: ExtractedExploreCriteria): boolean {
  if (criteria.q?.trim()) return true;
  if (criteria.cip?.trim()) return true;
  if (Array.isArray(criteria.states) && criteria.states.length > 0) return true;
  if (criteria.control === 'PUBLIC' || criteria.control === 'PRIVATE_NONPROFIT') return true;
  if (typeof criteria.maxCoa === 'number' && Number.isFinite(criteria.maxCoa) && criteria.maxCoa > 0) return true;
  if (criteria.onlyRanked === true) return true;
  if (criteria.sort && criteria.sort !== 'default') return true;
  if (criteria.background?.sat != null) return true;
  if (criteria.background?.act != null) return true;
  if (criteria.background?.annualBudgetUsd != null) return true;
  if (Array.isArray(criteria.focusNotes) && criteria.focusNotes.length > 0) return true;
  return false;
}

export function buildExploreQueryFromCriteria(
  criteria: ExtractedExploreCriteria,
  includeFromChat = false
): string {
  const params = new URLSearchParams();

  if (criteria.q?.trim()) {
    params.set('q', criteria.q.trim());
  }
  if (criteria.cip?.trim()) {
    params.set('cip', criteria.cip.trim());
  }
  if (Array.isArray(criteria.states) && criteria.states.length > 0) {
    const normalizedStates = Array.from(
      new Set(
        criteria.states
          .map((st) => st.trim().toUpperCase())
          .filter(Boolean)
      )
    );
    if (normalizedStates.length > 0) {
      params.set('state', normalizedStates.join(','));
    }
  }
  if (criteria.control === 'PUBLIC' || criteria.control === 'PRIVATE_NONPROFIT') {
    params.set('control', criteria.control);
  }
  if (typeof criteria.maxCoa === 'number' && Number.isFinite(criteria.maxCoa) && criteria.maxCoa > 0) {
    params.set('maxCoa', String(Math.round(criteria.maxCoa)));
  }
  if (criteria.onlyRanked === true) {
    params.set('onlyRanked', 'true');
  }
  if (criteria.sort && criteria.sort !== 'default') {
    params.set('sort', criteria.sort);
  }
  if (includeFromChat) {
    params.set('from', 'chat');
  }

  return params.toString();
}

export function removeCriterionKey(
  criteria: ExtractedExploreCriteria,
  key: string
): ExtractedExploreCriteria {
  const next: ExtractedExploreCriteria = {
    ...criteria,
    ...(criteria.states ? { states: [...criteria.states] } : {}),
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
    case 'cip':
      delete next.cip;
      break;
    case 'states':
      delete next.states;
      break;
    case 'control':
      delete next.control;
      break;
    case 'maxCoa':
      delete next.maxCoa;
      break;
    case 'onlyRanked':
      delete next.onlyRanked;
      break;
    case 'q':
      delete next.q;
      break;
    case 'sort':
      delete next.sort;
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
