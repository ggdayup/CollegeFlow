/**
 * @intent: Live-DB 7-axis binary split scoring, qualitative anxiety proxy bridge, convergence logic, and deterministic fail-open detectors for PRD-313 (Adaptive Guided Discovery Tree).
 * @hard-gate: Every split/proxy pill count maps 1:1 to PostgreSQL `buildExploreWhereClause` semantics; exclude axes with active filters, `skippedAxes`, or branch ratios outside `[0.10, 0.90]` (or `count === 0`); qualitative anxiety probes NEVER auto-mutate `criteria`; fail open with `Decision1ContextBoost = 1.0` and deterministic heuristics when Decision 1 or LLM is unavailable.
 * @rejected: Never fabricate school counts, never force wizard steps or linear fixed question order, and never emit pills that lead to a 0-match dead end.
 */
import type {
  AidPerspective,
  DiscoveryActionPill,
  DiscoveryChatSurface,
  DiscoveryGuidanceStage,
  ExtractedExploreCriteria,
  GuidedSplitAxis,
  QualitativeAnxietyTag,
} from '../src/types/explore.ts';
import {
  buildAxisConceptExplanation,
  buildDeterministicGuidedSplitReply,
  EXPLAIN_PILL_LABELS,
  formatCipPlainLabel,
  formatConvergedExploreLabel,
  formatFallbackExploreLabel,
  GUIDED_ACTION_LABELS,
  PROXY_PILL_LABELS,
  RELAX_PILL_LABELS,
  SPLIT_BRANCH_LABELS,
} from './exploreGuidedTreeCopy.ts';

export { buildAxisConceptExplanation, buildDeterministicGuidedSplitReply };

export type GuidedChatLanguage = 'zh' | 'zht' | 'en';

export const ALL_GUIDED_SPLIT_AXES: readonly GuidedSplitAxis[] = [
  'budget',
  'school_type',
  'selectivity_outcomes',
  'major_cluster',
  'financial_aid',
  'ranking_tier',
  'region',
] as const;

export const CONCEPT_BARRIER_AXES: ReadonlySet<GuidedSplitAxis> = new Set<GuidedSplitAxis>([
  'budget',
  'school_type',
  'financial_aid',
]);

/**
 * Live PostgreSQL aggregate counts for the currently matched university pool.
 * Every count MUST match the exact SQL filter semantics of `buildExploreWhereClause`
 * so clicking any pill lands on the exact previewed school count (zero drift).
 */
export interface GuidedSplitStats {
  total: number;
  budget: {
    coaLe50k: number;
    coaGt50k: number;
    coaLe60k?: number;
    coaGt60k?: number;
    netPriceLe25k: number;
    netPriceGt25k: number;
    netPriceLe35k?: number;
    netPriceGt35k?: number;
  };
  schoolType: {
    publicControl: number;
    privateControl: number;
    smallCampus: number;
    largeCampus: number;
  };
  selectivityOutcomes: {
    selective: number;
    accessible: number;
    accessibleHighGrad: number;
  };
  majorCluster: {
    topCips: Array<{ code: string; count: number }>;
  };
  financialAid: {
    intlNeedAid: number;
    intlMeritAid: number;
    intlAnyAid: number;
    meetsFullNeed: number;
    domNeedBlind: number;
    noLoan?: number;
    meritAid: number;
  };
  rankingTier: {
    top50: number;
    top100: number;
    ranked: number;
    pragmaticHighGrad: number;
  };
  region: {
    eastWest: number;
    midwestSouth: number;
    northeast?: number;
    west?: number;
    midwest?: number;
    south?: number;
  };
  proxies: {
    smallPrivateOrLac: number;
    highRetention90: number;
    highGrad85Budget60k: number;
    generousAid: number;
    accessibleHighGrad: number;
    nationalResearch: number;
    liberalArts: number;
  };
}

export interface GuidedSplitBranch {
  id: string;
  label: string;
  count: number;
  actionPatch: ExtractedExploreCriteria;
}

export interface ScoredGuidedAxis {
  axis: GuidedSplitAxis;
  score: number;
  splitBalance: number;
  localeBaseWeight: number;
  contextBoost: number;
  branches: [GuidedSplitBranch, GuidedSplitBranch];
}

export interface ScoreSplitAxisInput {
  criteria: ExtractedExploreCriteria;
  stats: GuidedSplitStats;
  skippedAxes?: readonly GuidedSplitAxis[];
  language?: GuidedChatLanguage;
  impliedFamilyContext?: AidPerspective | 'unspecified' | null;
  axisRelevanceScores?: Partial<Record<GuidedSplitAxis, number>> | null;
}

export interface SplitAxisSelectionResult {
  selected: ScoredGuidedAxis | null;
  candidates: ScoredGuidedAxis[];
  activeAxes: GuidedSplitAxis[];
  effectiveAidPerspective: AidPerspective;
}

export interface BuildGuidedActionPillsInput {
  criteria: ExtractedExploreCriteria;
  stats: GuidedSplitStats | null;
  matchCount: number;
  surface: DiscoveryChatSurface;
  language: GuidedChatLanguage;
  effectiveSplitTurns: number;
  skippedAxes?: readonly GuidedSplitAxis[];
  selectedAxis?: ScoredGuidedAxis | null;
  explainAxis?: GuidedSplitAxis | null;
  primaryAnxiety?: QualitativeAnxietyTag | null;
  hasExplicitFilterMutation?: boolean;
  impliedFamilyContext?: AidPerspective | 'unspecified' | null;
}

export interface BuildDeterministicReplyInput {
  language: GuidedChatLanguage;
  matchCount: number;
  surface: DiscoveryChatSurface;
  guidanceStage: DiscoveryGuidanceStage;
  selectedAxis?: ScoredGuidedAxis | null;
  explainAxis?: GuidedSplitAxis | null;
  skippedAxisJustNow?: GuidedSplitAxis | null;
  primaryAnxiety?: QualitativeAnxietyTag | null;
  effectiveAidPerspective?: AidPerspective;
  actionPills?: readonly DiscoveryActionPill[];
}

const MIN_BRANCH_RATIO = 0.10;
const MAX_BRANCH_RATIO = 0.90;

const LOCALE_BASE_WEIGHTS: Record<AidPerspective, Record<GuidedSplitAxis, number>> = {
  international: {
    budget: 1.30,
    financial_aid: 1.18,
    selectivity_outcomes: 1.15,
    ranking_tier: 1.12,
    major_cluster: 1.05,
    school_type: 0.95,
    region: 0.90,
  },
  domestic: {
    budget: 1.28,
    school_type: 1.22,
    region: 1.15,
    selectivity_outcomes: 1.08,
    major_cluster: 1.05,
    financial_aid: 1.00,
    ranking_tier: 0.90,
  },
};

const PREFERRED_MAJOR_CLUSTER_ORDER: readonly string[] = [
  '11',
  '52',
  '14',
  '45',
  '26',
  '42',
  '51',
  '09',
  '27',
  '50',
  '40',
];

export function resolveEffectiveAidPerspective(
  criteria: ExtractedExploreCriteria,
  language: GuidedChatLanguage = 'zh',
  impliedFamilyContext?: AidPerspective | 'unspecified' | null
): AidPerspective {
  if (criteria.aidPerspective === 'international' || criteria.aidPerspective === 'domestic') {
    return criteria.aidPerspective;
  }
  if (impliedFamilyContext === 'international' || impliedFamilyContext === 'domestic') {
    return impliedFamilyContext;
  }
  return language === 'en' ? 'domestic' : 'international';
}

export function detectActiveAxes(criteria: ExtractedExploreCriteria): GuidedSplitAxis[] {
  const active: GuidedSplitAxis[] = [];

  if (
    criteria.maxCoa != null ||
    criteria.minCoa != null ||
    criteria.maxNetPrice != null ||
    criteria.minNetPrice != null ||
    criteria.background?.annualBudgetUsd != null
  ) {
    active.push('budget');
  }

  if (
    criteria.control != null ||
    (criteria.usnCategories && criteria.usnCategories.length > 0) ||
    (criteria.sizes && criteria.sizes.length > 0)
  ) {
    active.push('school_type');
  }

  if (
    (criteria.acceptTiers && criteria.acceptTiers.length > 0) ||
    criteria.gradRateMin != null ||
    criteria.retentionMin != null ||
    criteria.satMin != null ||
    criteria.satMax != null ||
    criteria.actMin != null ||
    criteria.actMax != null ||
    criteria.background?.sat != null ||
    criteria.background?.act != null
  ) {
    active.push('selectivity_outcomes');
  }

  if (typeof criteria.cip === 'string' && criteria.cip.trim().length > 0) {
    active.push('major_cluster');
  }

  if (
    (criteria.aidPolicies && criteria.aidPolicies.length > 0) ||
    criteria.meritAid === true ||
    criteria.minAvgAid != null
  ) {
    active.push('financial_aid');
  }

  if (criteria.rankMax != null || criteria.onlyRanked === true) {
    active.push('ranking_tier');
  }

  if (
    (criteria.regions && criteria.regions.length > 0) ||
    (criteria.states && criteria.states.length > 0)
  ) {
    active.push('region');
  }

  return active;
}

export function isValidBranchSplit(countA: number, countB: number, total: number): boolean {
  if (total <= 0 || countA <= 0 || countB <= 0) return false;
  const ratioA = countA / total;
  const ratioB = countB / total;
  return (
    ratioA >= MIN_BRANCH_RATIO &&
    ratioA <= MAX_BRANCH_RATIO &&
    ratioB >= MIN_BRANCH_RATIO &&
    ratioB <= MAX_BRANCH_RATIO
  );
}

/**
 * Computes how balanced a 2-branch split is in `[0.2, 1.0]`, peaking at `1.0` for 50/50.
 * Returns `0` if either branch violates the 10%–90% validity gate or has count <= 0.
 */
export function computeSplitBalance(countA: number, countB: number, total: number): number {
  if (!isValidBranchSplit(countA, countB, total)) return 0;
  const ratioA = countA / total;
  const ratioB = countB / total;
  const balA = Math.max(0, 1 - Math.abs(ratioA - 0.5) * 2);
  const balB = Math.max(0, 1 - Math.abs(ratioB - 0.5) * 2);
  return Number(((balA + balB) / 2).toFixed(4));
}

export function computeLocaleBaseWeight(
  axis: GuidedSplitAxis,
  language: GuidedChatLanguage,
  effectiveAidPerspective?: AidPerspective
): number {
  const perspective = effectiveAidPerspective ?? (language === 'en' ? 'domestic' : 'international');
  return LOCALE_BASE_WEIGHTS[perspective][axis] ?? 1.0;
}

/**
 * Maps Decision 1 `axis_relevance_*` score (`0..4`) linearly to `[0.8, 1.8]`.
 * Fails open to `1.0` when Decision 1 is disabled, timed out, or omits a score.
 */
export function computeDecision1ContextBoost(
  axis: GuidedSplitAxis,
  axisRelevanceScores?: Partial<Record<GuidedSplitAxis, number>> | null
): number {
  const raw = axisRelevanceScores?.[axis];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1.0;
  const clamped = Math.max(0, Math.min(4, raw));
  return Number((0.8 + (clamped / 4) * 1.0).toFixed(4));
}

function pickBestPair(
  candidates: Array<[GuidedSplitBranch, GuidedSplitBranch]>,
  total: number,
  requireRatioGate: boolean
): [GuidedSplitBranch, GuidedSplitBranch] | null {
  let bestPair: [GuidedSplitBranch, GuidedSplitBranch] | null = null;
  let bestBalance = -1;

  for (const pair of candidates) {
    const [a, b] = pair;
    if (a.count <= 0 || b.count <= 0) continue;
    if (requireRatioGate) {
      const bal = computeSplitBalance(a.count, b.count, total);
      if (bal > bestBalance) {
        bestBalance = bal;
        bestPair = pair;
      }
    } else if (!bestPair) {
      bestPair = pair;
    }
  }

  return bestPair;
}

/**
 * Constructs the 2 primary verifiable branches for a given axis from live `GuidedSplitStats`.
 * When `requireRatioGate = true` (default for scoring), enforces the 10%–90% balance filter.
 * When `requireRatioGate = false` (used to preserve options in explain mode), only requires `count > 0`.
 */
export function buildAxisBranches(
  axis: GuidedSplitAxis,
  stats: GuidedSplitStats,
  effectiveAidPerspective: AidPerspective,
  language: GuidedChatLanguage,
  requireRatioGate = true
): [GuidedSplitBranch, GuidedSplitBranch] | null {
  const total = stats.total;
  if (total <= 0) return null;

  switch (axis) {
    case 'budget': {
      const pairs: Array<[GuidedSplitBranch, GuidedSplitBranch]> = [];
      if (effectiveAidPerspective === 'domestic') {
        pairs.push([
          {
            id: 'split-budget-net-25k',
            label: SPLIT_BRANCH_LABELS.budgetNet25k[language],
            count: stats.budget.netPriceLe25k,
            actionPatch: { maxNetPrice: 25000, aidPerspective: 'domestic' },
          },
          {
            id: 'split-budget-net-over-25k',
            label: SPLIT_BRANCH_LABELS.budgetNetOver25k[language],
            count: stats.budget.netPriceGt25k,
            actionPatch: { minNetPrice: 25001, aidPerspective: 'domestic' },
          },
        ]);
        if (
          typeof stats.budget.netPriceLe35k === 'number' &&
          typeof stats.budget.netPriceGt35k === 'number'
        ) {
          pairs.push([
            {
              id: 'split-budget-net-35k',
              label: SPLIT_BRANCH_LABELS.budgetNet35k[language],
              count: stats.budget.netPriceLe35k,
              actionPatch: { maxNetPrice: 35000, aidPerspective: 'domestic' },
            },
            {
              id: 'split-budget-net-over-35k',
              label: SPLIT_BRANCH_LABELS.budgetNetOver35k[language],
              count: stats.budget.netPriceGt35k,
              actionPatch: { minNetPrice: 35001, aidPerspective: 'domestic' },
            },
          ]);
        }
      }

      pairs.push([
        {
          id: 'split-budget-coa-50k',
          label: SPLIT_BRANCH_LABELS.budgetCoa50k[language],
          count: stats.budget.coaLe50k,
          actionPatch: { maxCoa: 50000 },
        },
        {
          id: 'split-budget-coa-over-50k',
          label: SPLIT_BRANCH_LABELS.budgetCoaOver50k[language],
          count: stats.budget.coaGt50k,
          actionPatch: { minCoa: 50001 },
        },
      ]);

      if (
        typeof stats.budget.coaLe60k === 'number' &&
        typeof stats.budget.coaGt60k === 'number'
      ) {
        pairs.push([
          {
            id: 'split-budget-coa-60k',
            label: SPLIT_BRANCH_LABELS.budgetCoa60k[language],
            count: stats.budget.coaLe60k,
            actionPatch: { maxCoa: 60000 },
          },
          {
            id: 'split-budget-coa-over-60k',
            label: SPLIT_BRANCH_LABELS.budgetCoaOver60k[language],
            count: stats.budget.coaGt60k,
            actionPatch: { minCoa: 60001 },
          },
        ]);
      }

      if (effectiveAidPerspective === 'domestic') {
        const netCount = typeof stats.budget.netPriceLe35k === 'number' ? 2 : 1;
        const netPick = pickBestPair(pairs.slice(0, netCount), total, requireRatioGate);
        if (netPick) return netPick;
        return pickBestPair(pairs.slice(netCount), total, requireRatioGate);
      }

      return pickBestPair(pairs, total, requireRatioGate);
    }

    case 'school_type': {
      const pairs: Array<[GuidedSplitBranch, GuidedSplitBranch]> = [
        [
          {
            id: 'split-type-public',
            label: SPLIT_BRANCH_LABELS.schoolTypePublic[language],
            count: stats.schoolType.publicControl,
            actionPatch: { control: 'PUBLIC' },
          },
          {
            id: 'split-type-private',
            label: SPLIT_BRANCH_LABELS.schoolTypePrivate[language],
            count: stats.schoolType.privateControl,
            actionPatch: { control: 'PRIVATE_NONPROFIT' },
          },
        ],
        [
          {
            id: 'split-type-small',
            label: SPLIT_BRANCH_LABELS.schoolTypeSmall[language],
            count: stats.schoolType.smallCampus,
            actionPatch: { sizes: ['tiny', 'small'] },
          },
          {
            id: 'split-type-large',
            label: SPLIT_BRANCH_LABELS.schoolTypeLarge[language],
            count: stats.schoolType.largeCampus,
            actionPatch: { sizes: ['medium', 'large'] },
          },
        ],
      ];
      return pickBestPair(pairs, total, requireRatioGate);
    }

    case 'selectivity_outcomes': {
      const pairs: Array<[GuidedSplitBranch, GuidedSplitBranch]> = [
        [
          {
            id: 'split-selectivity-selective',
            label: SPLIT_BRANCH_LABELS.selectivitySelective[language],
            count: stats.selectivityOutcomes.selective,
            actionPatch: { acceptTiers: ['ultra', 'selective'] },
          },
          {
            id: 'split-selectivity-accessible-grad',
            label: SPLIT_BRANCH_LABELS.selectivityAccessibleHighGrad[language],
            count: stats.selectivityOutcomes.accessibleHighGrad,
            actionPatch: { acceptTiers: ['moderate', 'accessible'], gradRateMin: 0.75 },
          },
        ],
        [
          {
            id: 'split-selectivity-selective-alt',
            label: SPLIT_BRANCH_LABELS.selectivitySelective[language],
            count: stats.selectivityOutcomes.selective,
            actionPatch: { acceptTiers: ['ultra', 'selective'] },
          },
          {
            id: 'split-selectivity-accessible',
            label: SPLIT_BRANCH_LABELS.selectivityAccessible[language],
            count: stats.selectivityOutcomes.accessible,
            actionPatch: { acceptTiers: ['moderate', 'accessible'] },
          },
        ],
      ];
      return pickBestPair(pairs, total, requireRatioGate);
    }

    case 'major_cluster': {
      const rawCips = stats.majorCluster?.topCips ?? [];
      const seen = new Set<string>();
      const validCips = rawCips.filter((c) => {
        const code = c.code.trim();
        if (!code || seen.has(code) || c.count <= 0) return false;
        seen.add(code);
        if (!requireRatioGate) return true;
        const ratio = c.count / total;
        return ratio >= MIN_BRANCH_RATIO && ratio <= MAX_BRANCH_RATIO;
      });
      if (validCips.length < 2) return null;

      const ranked = [...validCips].sort((a, b) => {
        const idxA = PREFERRED_MAJOR_CLUSTER_ORDER.indexOf(a.code);
        const idxB = PREFERRED_MAJOR_CLUSTER_ORDER.indexOf(b.code);
        const prefA = idxA === -1 ? 99 : idxA;
        const prefB = idxB === -1 ? 99 : idxB;
        if (prefA !== prefB) return prefA - prefB;
        const balA = 1 - Math.abs(a.count / total - 0.5) * 2;
        const balB = 1 - Math.abs(b.count / total - 0.5) * 2;
        return balB - balA;
      });

      const first = ranked[0];
      const second = ranked[1];
      return [
        {
          id: `split-major-${first.code}`,
          label: formatCipPlainLabel(first.code, language),
          count: first.count,
          actionPatch: { cip: first.code },
        },
        {
          id: `split-major-${second.code}`,
          label: formatCipPlainLabel(second.code, language),
          count: second.count,
          actionPatch: { cip: second.code },
        },
      ];
    }

    case 'financial_aid': {
      const pairs: Array<[GuidedSplitBranch, GuidedSplitBranch]> = [];
      if (effectiveAidPerspective === 'international') {
        pairs.push([
          {
            id: 'split-aid-intl-need',
            label: SPLIT_BRANCH_LABELS.aidIntlNeed[language],
            count: stats.financialAid.intlNeedAid,
            actionPatch: { aidPerspective: 'international', aidPolicies: ['intl_need_aid'] },
          },
          {
            id: 'split-aid-intl-merit',
            label: SPLIT_BRANCH_LABELS.aidIntlMerit[language],
            count: stats.financialAid.intlMeritAid,
            actionPatch: { aidPerspective: 'international', aidPolicies: ['intl_merit_aid'] },
          },
        ]);
        pairs.push([
          {
            id: 'split-aid-intl-any',
            label: SPLIT_BRANCH_LABELS.aidIntlAny[language],
            count: stats.financialAid.intlAnyAid,
            actionPatch: {
              aidPerspective: 'international',
              aidPolicies: ['intl_need_aid', 'intl_merit_aid'],
            },
          },
          {
            id: 'split-aid-merit-general',
            label: SPLIT_BRANCH_LABELS.aidMeritGeneral[language],
            count: stats.financialAid.meritAid,
            actionPatch: { meritAid: true },
          },
        ]);
      } else {
        pairs.push([
          {
            id: 'split-aid-meets-full-need',
            label: SPLIT_BRANCH_LABELS.aidMeetsFullNeed[language],
            count: stats.financialAid.meetsFullNeed,
            actionPatch: { aidPerspective: 'domestic', aidPolicies: ['meets_full_need'] },
          },
          {
            id: 'split-aid-dom-merit',
            label: SPLIT_BRANCH_LABELS.aidDomMerit[language],
            count: stats.financialAid.meritAid,
            actionPatch: { aidPerspective: 'domestic', meritAid: true },
          },
        ]);
        pairs.push([
          {
            id: 'split-aid-dom-need-blind',
            label: SPLIT_BRANCH_LABELS.aidDomNeedBlind[language],
            count: stats.financialAid.domNeedBlind,
            actionPatch: { aidPerspective: 'domestic', aidPolicies: ['dom_need_blind'] },
          },
          {
            id: 'split-aid-dom-merit-alt',
            label: SPLIT_BRANCH_LABELS.aidDomMeritAlt[language],
            count: stats.financialAid.meritAid,
            actionPatch: { aidPerspective: 'domestic', meritAid: true },
          },
        ]);
      }
      return pickBestPair(pairs, total, requireRatioGate);
    }

    case 'ranking_tier': {
      const pairs: Array<[GuidedSplitBranch, GuidedSplitBranch]> = [
        [
          {
            id: 'split-rank-top50',
            label: SPLIT_BRANCH_LABELS.rankTop50[language],
            count: stats.rankingTier.top50,
            actionPatch: { rankMax: 50 },
          },
          {
            id: 'split-rank-pragmatic',
            label: SPLIT_BRANCH_LABELS.rankPragmatic50[language],
            count: stats.rankingTier.pragmaticHighGrad,
            actionPatch: { gradRateMin: 0.75 },
          },
        ],
        [
          {
            id: 'split-rank-top100',
            label: SPLIT_BRANCH_LABELS.rankTop100[language],
            count: stats.rankingTier.top100,
            actionPatch: { rankMax: 100 },
          },
          {
            id: 'split-rank-pragmatic-100',
            label: SPLIT_BRANCH_LABELS.rankPragmatic100[language],
            count: stats.rankingTier.pragmaticHighGrad,
            actionPatch: { gradRateMin: 0.75 },
          },
        ],
        [
          {
            id: 'split-rank-only-ranked',
            label: SPLIT_BRANCH_LABELS.rankOnlyRanked[language],
            count: stats.rankingTier.ranked,
            actionPatch: { onlyRanked: true },
          },
          {
            id: 'split-rank-pragmatic-ranked',
            label: SPLIT_BRANCH_LABELS.rankPragmaticRanked[language],
            count: stats.rankingTier.pragmaticHighGrad,
            actionPatch: { gradRateMin: 0.75 },
          },
        ],
      ];
      return pickBestPair(pairs, total, requireRatioGate);
    }

    case 'region': {
      const pair: [GuidedSplitBranch, GuidedSplitBranch] = [
        {
          id: 'split-region-east-west',
          label: SPLIT_BRANCH_LABELS.regionEastWest[language],
          count: stats.region.eastWest,
          actionPatch: { regions: ['NORTHEAST', 'WEST'] },
        },
        {
          id: 'split-region-midwest-south',
          label: SPLIT_BRANCH_LABELS.regionMidwestSouth[language],
          count: stats.region.midwestSouth,
          actionPatch: { regions: ['MIDWEST', 'SOUTH'] },
        },
      ];
      return pickBestPair([pair], total, requireRatioGate);
    }
  }
}

/**
 * Scores all eligible axes via:
 * `AxisScore(a) = SplitBalance(a) * LocaleBaseWeight(a, language, effectiveAidPerspective) * Decision1ContextBoost(a)`
 * Excludes already-active axes, skipped axes, and axes without a valid 10%–90% 2-branch split.
 */
export function scoreAndSelectNextSplitAxis(input: ScoreSplitAxisInput): SplitAxisSelectionResult {
  const language = input.language ?? 'zh';
  const effectiveAidPerspective = resolveEffectiveAidPerspective(
    input.criteria,
    language,
    input.impliedFamilyContext
  );
  const activeAxes = detectActiveAxes(input.criteria);
  const excluded = new Set<GuidedSplitAxis>([...activeAxes, ...(input.skippedAxes ?? [])]);

  const candidates: ScoredGuidedAxis[] = [];
  if (input.stats.total <= 0) {
    return { selected: null, candidates, activeAxes, effectiveAidPerspective };
  }

  for (const axis of ALL_GUIDED_SPLIT_AXES) {
    if (excluded.has(axis)) continue;
    const branches = buildAxisBranches(axis, input.stats, effectiveAidPerspective, language, true);
    if (!branches) continue;

    const splitBalance = computeSplitBalance(branches[0].count, branches[1].count, input.stats.total);
    if (splitBalance <= 0) continue;

    const localeBaseWeight = computeLocaleBaseWeight(axis, language, effectiveAidPerspective);
    const contextBoost = computeDecision1ContextBoost(axis, input.axisRelevanceScores);
    const score = Number((splitBalance * localeBaseWeight * contextBoost).toFixed(4));

    candidates.push({
      axis,
      score,
      splitBalance,
      localeBaseWeight,
      contextBoost,
      branches,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  return {
    selected: candidates[0] ?? null,
    candidates,
    activeAxes,
    effectiveAidPerspective,
  };
}

export function determineGuidanceStage(params: {
  surface: DiscoveryChatSurface;
  matchCount: number;
  effectiveSplitTurns: number;
  hasValidSplitAxis: boolean;
}): DiscoveryGuidanceStage {
  if (params.matchCount <= 0) return 'zero_match';
  if (params.surface === 'explore' && params.matchCount <= 30) return 'compare';
  if (
    params.surface === 'home' &&
    (params.matchCount <= 50 || params.effectiveSplitTurns >= 3 || !params.hasValidSplitAxis)
  ) {
    return 'converged';
  }
  if (!params.hasValidSplitAxis) {
    return params.surface === 'explore' ? 'compare' : 'converged';
  }
  return 'exploring';
}

function buildSkipPill(axis: GuidedSplitAxis | undefined, language: GuidedChatLanguage): DiscoveryActionPill {
  return {
    id: axis ? `skip-${axis}` : 'skip-current',
    label: GUIDED_ACTION_LABELS.skip[language],
    kind: 'skip',
    ...(axis ? { axis, skipAxis: axis } : {}),
  };
}

function buildExplainPill(axis: GuidedSplitAxis, language: GuidedChatLanguage): DiscoveryActionPill {
  return {
    id: `explain-${axis}`,
    label: EXPLAIN_PILL_LABELS[axis][language],
    kind: 'explain',
    axis,
    explainAxis: axis,
  };
}

function buildProxySplitPills(
  anxiety: QualitativeAnxietyTag,
  stats: GuidedSplitStats,
  language: GuidedChatLanguage,
  fallbackSkipAxis?: GuidedSplitAxis
): DiscoveryActionPill[] {
  const pills: DiscoveryActionPill[] = [];

  const pushIfPositive = (pill: DiscoveryActionPill) => {
    if (typeof pill.count === 'number' && pill.count > 0) {
      pills.push(pill);
    }
  };

  switch (anxiety) {
    case 'nurturing_small_env':
      pushIfPositive({
        id: 'proxy-small-private',
        label: PROXY_PILL_LABELS.smallPrivate[language],
        kind: 'proxy_split',
        axis: 'school_type',
        count: stats.proxies.smallPrivateOrLac,
        actionPatch: { control: 'PRIVATE_NONPROFIT', sizes: ['tiny', 'small'] },
      });
      pushIfPositive({
        id: 'proxy-high-retention',
        label: PROXY_PILL_LABELS.highRetention[language],
        kind: 'proxy_split',
        axis: 'selectivity_outcomes',
        count: stats.proxies.highRetention90,
        actionPatch: { retentionMin: 0.9 },
      });
      break;

    case 'cost_roi':
      pushIfPositive({
        id: 'proxy-grad-budget',
        label: PROXY_PILL_LABELS.gradBudget[language],
        kind: 'proxy_split',
        axis: 'budget',
        count: stats.proxies.highGrad85Budget60k,
        actionPatch: { gradRateMin: 0.85, maxCoa: 60000 },
      });
      pushIfPositive({
        id: 'proxy-generous-aid',
        label: PROXY_PILL_LABELS.generousAid[language],
        kind: 'proxy_split',
        axis: 'financial_aid',
        count: stats.proxies.generousAid,
        actionPatch: { aidPolicies: ['intl_need_aid', 'intl_merit_aid', 'meets_full_need'] },
      });
      break;

    case 'admission_pressure':
      pushIfPositive({
        id: 'proxy-accessible-high-grad',
        label: PROXY_PILL_LABELS.accessibleHighGrad[language],
        kind: 'proxy_split',
        axis: 'selectivity_outcomes',
        count: stats.proxies.accessibleHighGrad,
        actionPatch: { acceptTiers: ['moderate', 'accessible'], gradRateMin: 0.75 },
      });
      pushIfPositive({
        id: 'proxy-selective-tier',
        label: PROXY_PILL_LABELS.selectiveTier[language],
        kind: 'proxy_split',
        axis: 'selectivity_outcomes',
        count: stats.selectivityOutcomes.selective,
        actionPatch: { acceptTiers: ['ultra', 'selective'] },
      });
      break;

    case 'undecided_major':
      pushIfPositive({
        id: 'proxy-national-research',
        label: PROXY_PILL_LABELS.nationalResearch[language],
        kind: 'proxy_split',
        axis: 'school_type',
        count: stats.proxies.nationalResearch,
        actionPatch: { usnCategories: ['NATIONAL'] },
      });
      pushIfPositive({
        id: 'proxy-liberal-arts',
        label: PROXY_PILL_LABELS.liberalArts[language],
        kind: 'proxy_split',
        axis: 'school_type',
        count: stats.proxies.liberalArts,
        actionPatch: { usnCategories: ['LIBERAL_ARTS'] },
      });
      break;

    case 'prestige_vs_fit':
      pushIfPositive({
        id: 'proxy-prestige-top50',
        label: PROXY_PILL_LABELS.prestigeTop50[language],
        kind: 'proxy_split',
        axis: 'ranking_tier',
        count: stats.rankingTier.top50,
        actionPatch: { rankMax: 50 },
      });
      pushIfPositive({
        id: 'proxy-fit-retention',
        label: PROXY_PILL_LABELS.fitRetention[language],
        kind: 'proxy_split',
        axis: 'selectivity_outcomes',
        count: stats.proxies.highRetention90,
        actionPatch: { retentionMin: 0.9 },
      });
      break;

    case 'safety_location':
      pushIfPositive({
        id: 'proxy-region-coastal',
        label: PROXY_PILL_LABELS.regionCoastal[language],
        kind: 'proxy_split',
        axis: 'region',
        count: stats.region.eastWest,
        actionPatch: { regions: ['NORTHEAST', 'WEST'] },
      });
      pushIfPositive({
        id: 'proxy-region-heartland',
        label: PROXY_PILL_LABELS.regionHeartland[language],
        kind: 'proxy_split',
        axis: 'region',
        count: stats.region.midwestSouth,
        actionPatch: { regions: ['MIDWEST', 'SOUTH'] },
      });
      break;
  }

  if (pills.length === 0) return [];
  const skipTarget = fallbackSkipAxis ?? pills[0].axis;
  pills.push(buildSkipPill(skipTarget, language));
  return pills.slice(0, 4);
}

function buildZeroMatchRelaxPills(
  criteria: ExtractedExploreCriteria,
  language: GuidedChatLanguage
): DiscoveryActionPill[] {
  const pills: DiscoveryActionPill[] = [];

  if (criteria.maxCoa != null || criteria.minCoa != null || criteria.maxNetPrice != null || criteria.minNetPrice != null) {
    pills.push({
      id: 'relax-budget',
      label: RELAX_PILL_LABELS.budget[language],
      kind: 'relax',
      axis: 'budget',
      clearFields: ['minCoa', 'maxCoa', 'minNetPrice', 'maxNetPrice'],
    });
  }
  if ((criteria.aidPolicies && criteria.aidPolicies.length > 0) || criteria.meritAid) {
    pills.push({
      id: 'relax-aid',
      label: RELAX_PILL_LABELS.aid[language],
      kind: 'relax',
      axis: 'financial_aid',
      clearFields: ['aidPolicies', 'meritAid', 'minAvgAid'],
    });
  }
  if (criteria.rankMax != null || criteria.onlyRanked) {
    pills.push({
      id: 'relax-rank',
      label: RELAX_PILL_LABELS.rank[language],
      kind: 'relax',
      axis: 'ranking_tier',
      clearFields: ['rankMax', 'onlyRanked'],
    });
  }
  if ((criteria.regions && criteria.regions.length > 0) || (criteria.states && criteria.states.length > 0)) {
    pills.push({
      id: 'relax-region',
      label: RELAX_PILL_LABELS.region[language],
      kind: 'relax',
      axis: 'region',
      clearFields: ['regions', 'states', 'regionNote'],
    });
  }
  if ((criteria.acceptTiers && criteria.acceptTiers.length > 0) || criteria.gradRateMin != null || criteria.retentionMin != null) {
    pills.push({
      id: 'relax-selectivity',
      label: RELAX_PILL_LABELS.selectivity[language],
      kind: 'relax',
      axis: 'selectivity_outcomes',
      clearFields: ['acceptTiers', 'gradRateMin', 'retentionMin', 'satMin', 'satMax', 'actMin', 'actMax'],
    });
  }
  if (criteria.control != null || (criteria.sizes && criteria.sizes.length > 0) || (criteria.usnCategories && criteria.usnCategories.length > 0)) {
    pills.push({
      id: 'relax-school-type',
      label: RELAX_PILL_LABELS.schoolType[language],
      kind: 'relax',
      axis: 'school_type',
      clearFields: ['control', 'sizes', 'usnCategories'],
    });
  }
  if (criteria.cip) {
    pills.push({
      id: 'relax-major',
      label: RELAX_PILL_LABELS.major[language],
      kind: 'relax',
      axis: 'major_cluster',
      clearFields: ['cip'],
    });
  }

  if (pills.length === 0) {
    pills.push({
      id: 'relax-all',
      label: RELAX_PILL_LABELS.all[language],
      kind: 'relax',
      clearFields: ['all'],
    });
  }

  return pills.slice(0, 3);
}

/**
 * Builds up to 4 structured `DiscoveryActionPill` items for the current conversation turn.
 */
export function buildGuidedActionPills(input: BuildGuidedActionPillsInput): DiscoveryActionPill[] {
  const {
    criteria,
    stats,
    matchCount,
    surface,
    language,
    effectiveSplitTurns,
    selectedAxis,
    explainAxis,
    primaryAnxiety,
    hasExplicitFilterMutation = false,
    impliedFamilyContext,
  } = input;

  if (matchCount <= 0) {
    return buildZeroMatchRelaxPills(criteria, language);
  }

  const effectiveAidPerspective = resolveEffectiveAidPerspective(
    criteria,
    language,
    impliedFamilyContext
  );

  if (explainAxis && stats) {
    const branches = buildAxisBranches(explainAxis, stats, effectiveAidPerspective, language, false);
    if (branches) {
      return [
        {
          id: branches[0].id,
          label: branches[0].label,
          kind: 'split',
          axis: explainAxis,
          count: branches[0].count,
          actionPatch: branches[0].actionPatch,
        },
        {
          id: branches[1].id,
          label: branches[1].label,
          kind: 'split',
          axis: explainAxis,
          count: branches[1].count,
          actionPatch: branches[1].actionPatch,
        },
        buildSkipPill(explainAxis, language),
      ];
    }
  }

  if (primaryAnxiety && !hasExplicitFilterMutation && stats) {
    const proxyPills = buildProxySplitPills(
      primaryAnxiety,
      stats,
      language,
      selectedAxis?.axis
    );
    if (proxyPills.length > 0) {
      return proxyPills;
    }
  }

  const stage = determineGuidanceStage({
    surface,
    matchCount,
    effectiveSplitTurns,
    hasValidSplitAxis: Boolean(selectedAxis),
  });

  if (stage === 'compare') {
    const costSort: ExtractedExploreCriteria =
      effectiveAidPerspective === 'domestic'
        ? { sort: 'net_price_asc' }
        : { sort: 'coa_asc' };
    return [
      {
        id: 'compare-top-visible',
        label: GUIDED_ACTION_LABELS.compareTopVisible[language],
        kind: 'action',
      },
      {
        id: 'compare-sort-cost',
        label:
          effectiveAidPerspective === 'domestic'
            ? GUIDED_ACTION_LABELS.compareSortNetPrice[language]
            : GUIDED_ACTION_LABELS.compareSortCoa[language],
        kind: 'action',
        axis: 'budget',
        actionPatch: costSort,
      },
      {
        id: 'compare-sort-grad',
        label: GUIDED_ACTION_LABELS.compareSortGrad[language],
        kind: 'action',
        axis: 'selectivity_outcomes',
        actionPatch: { sort: 'grad_desc' },
      },
      buildExplainPill('financial_aid', language),
    ];
  }

  if (stage === 'converged') {
    const pills: DiscoveryActionPill[] = [];
    if (matchCount > 15 && selectedAxis) {
      const lead = selectedAxis.branches[0];
      if (lead.count > 0) {
        pills.push({
          id: `refine-${lead.id}`,
          label: lead.label,
          kind: 'split',
          axis: selectedAxis.axis,
          count: lead.count,
          actionPatch: lead.actionPatch,
        });
      }
    }
    pills.push({
      id: 'action-view-explore',
      label: formatConvergedExploreLabel(matchCount, language),
      kind: 'action',
      count: matchCount,
      navigateToExplore: true,
    });
    return pills.slice(0, 2);
  }

  if (!selectedAxis) {
    return [
      {
        id: 'action-view-explore-fallback',
        label: formatFallbackExploreLabel(matchCount, language),
        kind: 'action',
        count: matchCount,
        navigateToExplore: true,
      },
    ];
  }

  const pills: DiscoveryActionPill[] = [
    {
      id: selectedAxis.branches[0].id,
      label: selectedAxis.branches[0].label,
      kind: 'split',
      axis: selectedAxis.axis,
      count: selectedAxis.branches[0].count,
      actionPatch: selectedAxis.branches[0].actionPatch,
    },
    {
      id: selectedAxis.branches[1].id,
      label: selectedAxis.branches[1].label,
      kind: 'split',
      axis: selectedAxis.axis,
      count: selectedAxis.branches[1].count,
      actionPatch: selectedAxis.branches[1].actionPatch,
    },
    buildSkipPill(selectedAxis.axis, language),
  ];

  if (CONCEPT_BARRIER_AXES.has(selectedAxis.axis)) {
    pills.push(buildExplainPill(selectedAxis.axis, language));
  }

  return pills.slice(0, 4);
}

/**
 * Deterministic fail-open anxiety detector when `gemini-decision-1` is unavailable.
 * Never mutates `criteria` — only informs proxy pill proposals.
 */
export function inferAnxietyHeuristically(text: string): QualitativeAnxietyTag[] {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return [];

  const matched: QualitativeAnxietyTag[] = [];

  if (
    /(值不值|性价比|性價比|回本|起薪|就业率|就業率|找不到工作|花这么多钱|花這麼多錢|花\s*\d+\s*万.*值|worth\s+the\s+(money|cost|tuition)|roi|return\s+on\s+investment|starting\s+salary|job\s+placement)/i.test(
      normalized
    )
  ) {
    matched.push('cost_roi');
  }

  if (
    /(内向|內向|没人管|沒人管|大班放养|大班放養|不适应大|不適應大|怕大校|教授关注|教授關注|小班关注|小班關注|introvert|get\s+lost\s+in\s+(big|large)|nurturing|close\s+attention|small\s+supportive)/i.test(
      normalized
    )
  ) {
    matched.push('nurturing_small_env');
  }

  if (
    /(还没定专业|還沒定專業|没定专业|沒定專業|专业未定|專業未定|不知道学什么|不知道學什麼|怕转专业|怕轉專業|undecided(\s+major)?|haven't\s+chosen\s+a\s+major|not\s+sure\s+what\s+to\s+major)/i.test(
      normalized
    )
  ) {
    matched.push('undecided_major');
  }

  if (
    /(怕太卷|怕太捲|不想.*卷|不想.*捲|全聚德|成绩中等|成績中等|怕录不上|怕錄不上|盲目冲刺|盲目衝刺|录取压力|錄取壓力|cutthroat|admissions\s+pressure|afraid\s+of\s+rejection|average\s+grades)/i.test(
      normalized
    )
  ) {
    matched.push('admission_pressure');
  }

  if (
    /(面子|名校情结|名校情結|排名.*适合|排名.*適合|名气.*体验|名氣.*體驗|prestige\s+vs\.?\s+fit|name\s+brand\s+vs\.?\s+fit)/i.test(
      normalized
    )
  ) {
    matched.push('prestige_vs_fit');
  }

  if (
    /(治安|安不安全|安全吗|安全嗎|气候|氣候|生活便利|dangerous|campus\s+safety|safe\s+area|safe\s+neighborhood)/i.test(
      normalized
    )
  ) {
    matched.push('safety_location');
  }

  return matched;
}

/**
 * Deterministic fail-open detector for axis indifference / skip intent.
 */
export function inferIndifferenceHeuristically(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  return /(无所谓|無所謂|都可以|先不限|换个角度|換個角度|换别的问|換別的問|跳过|跳過|没要求|沒要求|不挑这个|不挑這個|doesn't\s+matter|don't\s+care|no\s+preference|skip\s+(this|it)|another\s+angle|either\s+is\s+fine)/i.test(
    normalized
  );
}

/**
 * Deterministic fail-open detector for concept-explanation requests on an active split axis.
 */
export function inferConceptExplanationHeuristically(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  return /(这俩区别|這倆區別|区别大吗|區別大嗎|有什么区别|有什麼區別|有啥区别|有啥區別|啥意思|什么意思|什麼意思|是什么意思|是什麼意思|是啥|explain\s+the\s+difference|what's\s+the\s+difference|what\s+does\s+.+\s+mean)/i.test(
    normalized
  );
}
