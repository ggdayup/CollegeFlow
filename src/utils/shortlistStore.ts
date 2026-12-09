/**
 * @intent: Local storage state and workspace sync for student background, shortlist items, and shared snapshot import (PRD-011, PRD-403).
 * @hard-gate: Sanitize all persisted values at the storage boundary and broadcast updates across open tabs/components.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AdmissionTier,
  AiShortlistDraftItem,
  AiShortlistDraftMode,
  ControlType,
  ExploreUniversityItem,
  SharedShortlistHydratedItem,
  ShortlistItem,
  StudentBackground,
  TierAssessment,
  TieringSensitivity,
} from '../types/explore';
import { evaluateUniversityTier } from './tieringEngine';

const BACKGROUND_STORAGE_KEY = 'collegeflow_background_v1';
const SHORTLIST_STORAGE_KEY = 'collegeflow_shortlist_v1';
const WORKSPACE_SYNC_EVENT = 'collegeflow:workspace-updated';

const DEFAULT_BACKGROUND: StudentBackground = {
  sat: null,
  act: null,
  annualBudgetUsd: null,
  intendedCip: null,
  sensitivity: 'BALANCED',
};

function isValidSensitivity(value: unknown): value is TieringSensitivity {
  return value === 'CONSERVATIVE' || value === 'BALANCED' || value === 'AGGRESSIVE';
}

function isValidManualTier(value: unknown): value is Exclude<AdmissionTier, 'UNRATED'> {
  return value === 'REACH' || value === 'TARGET' || value === 'SAFETY';
}

function isValidTier(value: unknown): value is AdmissionTier {
  return value === 'REACH' || value === 'TARGET' || value === 'SAFETY' || value === 'UNRATED';
}

function isValidControlType(value: unknown): value is ControlType {
  return value === 'PUBLIC' || value === 'PRIVATE_NONPROFIT';
}

function parseOptionalNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < min || value > max) return null;
  return Math.round(value);
}

function sanitizeBackground(raw: unknown): StudentBackground {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_BACKGROUND };
  }
  const obj = raw as Record<string, unknown>;
  return {
    sat: parseOptionalNumber(obj.sat, 400, 1600),
    act: parseOptionalNumber(obj.act, 1, 36),
    annualBudgetUsd: parseOptionalNumber(obj.annualBudgetUsd, 1000, 1000000),
    intendedCip: typeof obj.intendedCip === 'string' && obj.intendedCip.trim() ? obj.intendedCip.trim() : null,
    sensitivity: isValidSensitivity(obj.sensitivity) ? obj.sensitivity : 'BALANCED',
  };
}

function sanitizeShortlist(raw: unknown): ShortlistItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: ShortlistItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.universityId !== 'string' || !obj.universityId.trim()) continue;
    if (typeof obj.nameEn !== 'string' || !obj.nameEn.trim()) continue;
    if (seen.has(obj.universityId)) continue;
    seen.add(obj.universityId);

    items.push({
      universityId: obj.universityId,
      unitId: typeof obj.unitId === 'string' ? obj.unitId : null,
      nameEn: obj.nameEn,
      nameZh: typeof obj.nameZh === 'string' ? obj.nameZh : null,
      state: typeof obj.state === 'string' ? obj.state : null,
      controlType: isValidControlType(obj.controlType) ? obj.controlType : 'PRIVATE_NONPROFIT',
      rankingUsNews: typeof obj.rankingUsNews === 'number' && Number.isFinite(obj.rankingUsNews) ? obj.rankingUsNews : null,
      acceptanceRate: typeof obj.acceptanceRate === 'number' && Number.isFinite(obj.acceptanceRate) ? obj.acceptanceRate : null,
      estimatedOutOfStateCoa:
        typeof obj.estimatedOutOfStateCoa === 'number' && Number.isFinite(obj.estimatedOutOfStateCoa)
          ? obj.estimatedOutOfStateCoa
          : null,
      satTotal25: typeof obj.satTotal25 === 'number' && Number.isFinite(obj.satTotal25) ? obj.satTotal25 : null,
      satTotal75: typeof obj.satTotal75 === 'number' && Number.isFinite(obj.satTotal75) ? obj.satTotal75 : null,
      actComposite25:
        typeof obj.actComposite25 === 'number' && Number.isFinite(obj.actComposite25) ? obj.actComposite25 : null,
      actComposite75:
        typeof obj.actComposite75 === 'number' && Number.isFinite(obj.actComposite75) ? obj.actComposite75 : null,
      systemTier: isValidTier(obj.systemTier) ? obj.systemTier : 'UNRATED',
      manualTier: isValidManualTier(obj.manualTier) ? obj.manualTier : null,
      note: typeof obj.note === 'string' ? obj.note : '',
      addedAt: typeof obj.addedAt === 'string' ? obj.addedAt : new Date().toISOString(),
    });
  }

  return items;
}

export function loadBackground(): StudentBackground {
  if (typeof window === 'undefined') return { ...DEFAULT_BACKGROUND };
  try {
    const raw = window.localStorage.getItem(BACKGROUND_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BACKGROUND };
    return sanitizeBackground(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_BACKGROUND };
  }
}

export function loadShortlist(): ShortlistItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SHORTLIST_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeShortlist(JSON.parse(raw));
  } catch {
    return [];
  }
}

function broadcastWorkspaceUpdate() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(WORKSPACE_SYNC_EVENT));
  }
}

function persistBackground(next: StudentBackground) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BACKGROUND_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in restricted browsing modes
  }
  broadcastWorkspaceUpdate();
}

function persistShortlist(next: ShortlistItem[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SHORTLIST_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in restricted browsing modes
  }
  broadcastWorkspaceUpdate();
}

export function shortlistItemToTierSubject(
  item: ShortlistItem
): Pick<ExploreUniversityItem, 'admissions' | 'cost'> {
  return {
    admissions: {
      acceptanceRate: item.acceptanceRate,
      applicants: null,
      admitted: null,
      enrolled: null,
      satTotal25: item.satTotal25,
      satTotal75: item.satTotal75,
      satReading25: null,
      satReading75: null,
      satMath25: null,
      satMath75: null,
      actComposite25: item.actComposite25 ?? null,
      actComposite75: item.actComposite75 ?? null,
    },
    cost: {
      tuitionInState: null,
      tuitionOutOfState: null,
      roomAndBoard: null,
      otherExpenses: null,
      estimatedOutOfStateCoa: item.estimatedOutOfStateCoa,
    },
  };
}

export function resolveShortlistTier(
  item: ShortlistItem,
  background: StudentBackground
): {
  effectiveTier: AdmissionTier;
  systemTier: AdmissionTier;
  isManual: boolean;
  assessment: TierAssessment;
} {
  const assessment = evaluateUniversityTier(shortlistItemToTierSubject(item), background);
  const systemTier = assessment.tier;
  const effectiveTier = item.manualTier ?? systemTier;
  return {
    effectiveTier,
    systemTier,
    isManual: item.manualTier !== null,
    assessment,
  };
}

export function updateBackground(patch: Partial<StudentBackground>): StudentBackground {
  const current = loadBackground();
  const next = sanitizeBackground({ ...current, ...patch });
  persistBackground(next);
  return next;
}

export function resetBackground(): StudentBackground {
  const next: StudentBackground = { ...DEFAULT_BACKGROUND };
  persistBackground(next);
  return next;
}

export function toggleShortlist(uni: ExploreUniversityItem): ShortlistItem[] {
  const current = loadShortlist();
  const exists = current.some((item) => item.universityId === uni.universityId);
  if (exists) {
    const next = current.filter((item) => item.universityId !== uni.universityId);
    persistShortlist(next);
    return next;
  }

  const bg = loadBackground();
  const assessment = evaluateUniversityTier(uni, bg);
  const newItem: ShortlistItem = {
    universityId: uni.universityId,
    unitId: uni.unitId,
    nameEn: uni.nameEn,
    nameZh: uni.nameZh,
    state: uni.state,
    controlType: uni.controlType,
    rankingUsNews: uni.rankingUsNews,
    acceptanceRate: uni.admissions.acceptanceRate,
    estimatedOutOfStateCoa: uni.cost.estimatedOutOfStateCoa,
    satTotal25: uni.admissions.satTotal25,
    satTotal75: uni.admissions.satTotal75,
    actComposite25: uni.admissions.actComposite25,
    actComposite75: uni.admissions.actComposite75,
    systemTier: assessment.tier,
    manualTier: null,
    note: '',
    addedAt: new Date().toISOString(),
  };

  const next = [newItem, ...current];
  persistShortlist(next);
  return next;
}

export function setManualTier(
  universityId: string,
  tier: Exclude<AdmissionTier, 'UNRATED'> | null
): ShortlistItem[] {
  const current = loadShortlist();
  const next = current.map((item) =>
    item.universityId === universityId ? { ...item, manualTier: tier } : item
  );
  persistShortlist(next);
  return next;
}

export function setNote(universityId: string, note: string): ShortlistItem[] {
  const current = loadShortlist();
  const next = current.map((item) =>
    item.universityId === universityId ? { ...item, note } : item
  );
  persistShortlist(next);
  return next;
}

export function removeFromShortlist(universityId: string): ShortlistItem[] {
  const current = loadShortlist();
  const next = current.filter((item) => item.universityId !== universityId);
  persistShortlist(next);
  return next;
}

export function clearShortlist(): ShortlistItem[] {
  persistShortlist([]);
  return [];
}

export function importSharedShortlist(
  items: SharedShortlistHydratedItem[],
  background?: StudentBackground | null,
  mode: 'merge' | 'replace' = 'merge',
  importBackground?: boolean
): ShortlistItem[] {
  const localBg = loadBackground();
  const incomingBg = background ? sanitizeBackground(background) : null;
  const incomingHasActive = incomingBg !== null && hasActiveBackground(incomingBg);
  const shouldUpdateBackground =
    incomingHasActive &&
    (importBackground === true ||
      (importBackground !== false && (mode === 'replace' || !hasActiveBackground(localBg))));

  const effectiveBg = shouldUpdateBackground ? incomingBg : localBg;
  if (shouldUpdateBackground) {
    persistBackground(incomingBg);
  }

  const now = new Date().toISOString();
  const seen = new Set<string>();
  const incoming: ShortlistItem[] = [];

  for (const item of items) {
    if (!item.universityId || seen.has(item.universityId)) continue;
    seen.add(item.universityId);
    const systemTier =
      item.tierAssessment?.tier ?? evaluateUniversityTier(item, effectiveBg).tier;
    incoming.push({
      universityId: item.universityId,
      unitId: item.unitId,
      nameEn: item.nameEn,
      nameZh: item.nameZh,
      state: item.state,
      controlType: isValidControlType(item.controlType)
        ? item.controlType
        : 'PRIVATE_NONPROFIT',
      rankingUsNews: item.rankingUsNews,
      acceptanceRate: item.admissions.acceptanceRate,
      estimatedOutOfStateCoa: item.cost.estimatedOutOfStateCoa,
      satTotal25: item.admissions.satTotal25,
      satTotal75: item.admissions.satTotal75,
      actComposite25: item.admissions.actComposite25,
      actComposite75: item.admissions.actComposite75,
      systemTier: isValidTier(systemTier) ? systemTier : 'UNRATED',
      manualTier: isValidManualTier(item.manualTier) ? item.manualTier : null,
      note: typeof item.note === 'string' ? item.note : '',
      addedAt: now,
    });
  }

  const next =
    mode === 'replace'
      ? incoming
      : [...incoming, ...loadShortlist().filter((existing) => !seen.has(existing.universityId))];

  persistShortlist(next);
  return next;
}

export interface AdoptAiDraftOptions {
  draftMode?: AiShortlistDraftMode;
  includeRationaleNotes?: boolean;
  language?: 'zh' | 'zht' | 'en';
  overriddenIds?: ReadonlySet<string>;
}

export function adoptAiDraftItems(
  draftItems: ReadonlyArray<AiShortlistDraftItem>,
  options: AdoptAiDraftOptions = {}
): { items: ShortlistItem[]; addedCount: number; skippedExistingCount: number } {
  const existing = loadShortlist();
  const existingIds = new Set(existing.map((item) => item.universityId));
  const bg = loadBackground();
  const now = new Date().toISOString();
  const lang = options.language ?? 'zh';
  const includeNotes = options.includeRationaleNotes ?? true;

  const additions: ShortlistItem[] = [];
  const seenIncoming = new Set<string>();
  let skippedExistingCount = 0;

  for (const draft of draftItems) {
    if (!draft.universityId || seenIncoming.has(draft.universityId)) continue;
    seenIncoming.add(draft.universityId);
    if (existingIds.has(draft.universityId)) {
      skippedExistingCount += 1;
      continue;
    }

    const computedAssessment = evaluateUniversityTier(
      {
        admissions: draft.admissions,
        cost: draft.cost,
      },
      bg
    );
    const isExplicitlyOverridden = options.overriddenIds?.has(draft.universityId) ?? false;
    const needsExplicitTier =
      isExplicitlyOverridden ||
      options.draftMode === 'SELECTIVITY_GRADIENT' ||
      computedAssessment.tier === 'UNRATED';

    const primaryReason =
      lang === 'en' ? draft.reasonsEn[0] ?? '' : draft.reasonsZh[0] ?? draft.reasonsEn[0] ?? '';
    const note = includeNotes && primaryReason ? primaryReason.slice(0, 260) : '';

    additions.push({
      universityId: draft.universityId,
      unitId: draft.unitId,
      nameEn: draft.nameEn,
      nameZh: draft.nameZh,
      state: draft.state,
      controlType: isValidControlType(draft.controlType)
        ? draft.controlType
        : 'PRIVATE_NONPROFIT',
      rankingUsNews: draft.rankingUsNews,
      acceptanceRate: draft.admissions.acceptanceRate,
      estimatedOutOfStateCoa: draft.cost.estimatedOutOfStateCoa,
      satTotal25: draft.admissions.satTotal25,
      satTotal75: draft.admissions.satTotal75,
      actComposite25: draft.admissions.actComposite25,
      actComposite75: draft.admissions.actComposite75,
      systemTier: computedAssessment.tier,
      manualTier: needsExplicitTier ? draft.recommendedTier : null,
      note,
      addedAt: now,
    });
  }

  const next = [...additions, ...existing];
  if (additions.length > 0) {
    persistShortlist(next);
  }
  return {
    items: next,
    addedCount: additions.length,
    skippedExistingCount,
  };
}

export function isInShortlist(universityId: string): boolean {
  return loadShortlist().some((item) => item.universityId === universityId);
}

export function hasActiveBackground(bg: StudentBackground): boolean {
  return bg.sat != null || bg.act != null || bg.annualBudgetUsd != null;
}

export function useExploreWorkspace() {
  const [background, setBackgroundState] = useState<StudentBackground>(() => loadBackground());
  const [shortlist, setShortlistState] = useState<ShortlistItem[]>(() => loadShortlist());

  useEffect(() => {
    const sync = () => {
      setBackgroundState(loadBackground());
      setShortlistState(loadShortlist());
    };
    const handleStorage = (event: StorageEvent) => {
      if (
        event.key === BACKGROUND_STORAGE_KEY ||
        event.key === SHORTLIST_STORAGE_KEY ||
        event.key === null
      ) {
        sync();
      }
    };
    window.addEventListener(WORKSPACE_SYNC_EVENT, sync);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(WORKSPACE_SYNC_EVENT, sync);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const shortlistById = useMemo(
    () => new Map(shortlist.map((item) => [item.universityId, item])),
    [shortlist]
  );

  const tierCounts = useMemo(() => {
    const counts: Record<AdmissionTier, number> & { total: number } = {
      REACH: 0,
      TARGET: 0,
      SAFETY: 0,
      UNRATED: 0,
      total: shortlist.length,
    };
    for (const item of shortlist) {
      const { effectiveTier } = resolveShortlistTier(item, background);
      counts[effectiveTier] += 1;
    }
    return counts;
  }, [shortlist, background]);

  const checkInShortlist = useCallback(
    (universityId: string) => shortlistById.has(universityId),
    [shortlistById]
  );

  const getShortlistItem = useCallback(
    (universityId: string) => shortlistById.get(universityId),
    [shortlistById]
  );

  return {
    background,
    shortlist,
    tierCounts,
    hasBackground: hasActiveBackground(background),
    updateBackground,
    resetBackground,
    toggleShortlist,
    setManualTier,
    setNote,
    removeFromShortlist,
    clearShortlist,
    importSharedShortlist,
    isInShortlist: checkInShortlist,
    getShortlistItem,
  };
}
