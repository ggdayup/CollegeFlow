/**
 * @intent: Zero-barrier US undergraduate data workbench (/explore) backed by IPEDS with progressive soft tiering and conversational filter sync (PRD-011, PRD-309, PRD-312).
 * @hard-gate: All statistics come from /api/explore/* with verifiable provenance; no external links or login walls.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import '../styles/modern-rendering.css';
import {
  AlertTriangle,
  Award,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Database,
  FilterX,
  Info,
  Loader2,
  MapPin,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import BackgroundBar, { fetchExploreFiltersOnce } from '../components/BackgroundBar';
import { triggerOpenAiDraft } from '../components/AiDraftDrawer';
import DataSourceBadge from '../components/DataSourceBadge';
import ExploreChatAssistant from '../components/ExploreChatAssistant';
import ExploreFilterSidebar from '../components/ExploreFilterSidebar';
import ExploreMultiSortBar from '../components/ExploreMultiSortBar';
import FinancialAidBadges from '../components/FinancialAidBadges';
import {
  AdmissionsFitRuler,
  BudgetComparisonBar,
  RankingDivergenceInlinePill,
} from '../components/InsightVisuals';
import RankingBadge from '../components/RankingBadge';
import SmartNudgeBanner from '../components/SmartNudgeBanner';
import { getCip2Label } from '../utils/cipDictionary';
import { evaluateExploreNudge, type PortfolioNudge } from '../utils/compareInsights';
import { parseExploreCriteriaFromSearchParams } from '../utils/discoveryChatStore';
import {
  ACCEPT_TIER_OPTIONS,
  ALL_AID_POLICY_OPTIONS,
  CAMPUS_SIZE_OPTIONS,
  formatStateLabel,
  parseMultiParam,
  resolveAidPerspective,
  toggleMultiParam,
  US_CENSUS_REGIONS,
  USN_CATEGORY_OPTIONS,
} from '../utils/exploreFacets';
import type {
  AidPerspective,
  ControlType,
  ExploreFiltersResponse,
  ExploreUniversitiesResponse,
  ExploreUniversityItem,
  InstitutionRankingSource,
  OrdinalInstitutionRankingSource,
  RankingSnapshot,
  SubjectRankingSource,
} from '../types/explore';
import {
  detectRankingDivergences,
  getPrincetonTopicLabel,
  RANKING_SOURCE_META,
  SUBJECT_RANKING_SOURCE_META,
} from '../utils/rankingEngine';
import {
  BUDGET_META,
  formatAcceptanceRate,
  formatCdsSourceLabel,
  formatControlLabel,
  formatCount,
  formatOfficialDataSource,
  formatPercent,
  formatRange,
  formatUniversityPrimaryName,
  formatUsd,
  getCdsAuthorityTooltip,
  getOfficialDataAuthorityDetails,
  getTierLabel,
  localize,
  localizeZhText,
  TIER_META,
  type ExploreLanguage,
} from '../utils/exploreDisplay';
import { useExploreWorkspace } from '../utils/shortlistStore';
import { evaluateBudgetFit, evaluateUniversityTier } from '../utils/tieringEngine';

interface ExploreSchoolsPageProps {
  language: ExploreLanguage;
}

const SORT_OPTIONS: ReadonlyArray<{
  value: string;
  labelZh: string;
  labelEn: string;
  rankingSource?: InstitutionRankingSource;
}> = [
  { value: 'default', labelZh: '默认推荐', labelEn: 'Recommended' },
  { value: 'usnews_asc', labelZh: 'U.S. News 排名', labelEn: 'U.S. News Rank', rankingSource: 'US_NEWS' },
  { value: 'qs_asc', labelZh: 'QS 世界排名', labelEn: 'QS World Rank', rankingSource: 'QS' },
  { value: 'the_asc', labelZh: 'THE 世界排名', labelEn: 'THE World Rank', rankingSource: 'THE' },
  { value: 'wsj_asc', labelZh: 'WSJ / College Pulse', labelEn: 'WSJ / College Pulse', rankingSource: 'WSJ' },
  { value: 'niche_asc', labelZh: 'Niche 综合排名', labelEn: 'Niche Rank', rankingSource: 'NICHE' },
  { value: 'niche_grade_asc', labelZh: 'Niche 评级', labelEn: 'Niche Grade', rankingSource: 'NICHE' },
  { value: 'accept_asc', labelZh: '录取率由低到高', labelEn: 'Acceptance: Low to High' },
  { value: 'accept_desc', labelZh: '录取率由高到低', labelEn: 'Acceptance: High to Low' },
  { value: 'coa_asc', labelZh: '预估总费用由低到高', labelEn: 'Est. COA: Low to High' },
  { value: 'net_price_asc', labelZh: '平均净费用由低到高', labelEn: 'Avg Net Price: Low to High' },
  { value: 'avg_intl_award_desc', labelZh: '国际生平均资助由高到低', labelEn: 'Avg Intl Award: High to Low' },
  { value: 'avg_grant_desc', labelZh: '平均助学金由高到低', labelEn: 'Avg Grant Aid: High to Low' },
  { value: 'avg_merit_award_desc', labelZh: 'Merit 平均奖学金由高到低', labelEn: 'Avg Merit Award: High to Low' },
  { value: 'pct_need_met_desc', labelZh: '需求满足比例由高到低', labelEn: '% Need Met: High to Low' },
  { value: 'grad_desc', labelZh: '6年毕业率由高到低', labelEn: '6-Yr Grad Rate: High to Low' },
  { value: 'enrollment_desc', labelZh: '本科规模由大到小', labelEn: 'Undergrad Size: Largest' },
];

const SORT_TO_INSTITUTION_SOURCE: Readonly<Record<string, OrdinalInstitutionRankingSource>> = {
  usnews_asc: 'US_NEWS',
  qs_asc: 'QS',
  the_asc: 'THE',
  wsj_asc: 'WSJ',
  niche_asc: 'NICHE',
  niche_grade_asc: 'NICHE',
};

const INSTITUTION_RANKING_PILLS: ReadonlyArray<{
  source: OrdinalInstitutionRankingSource;
  sortKey: string;
  labelZh: string;
  labelEn: string;
  activeClass: string;
}> = [
  {
    source: 'US_NEWS',
    sortKey: 'usnews_asc',
    labelZh: 'U.S. News',
    labelEn: 'U.S. News',
    activeClass: 'border-amber-300 bg-amber-50 text-amber-900 shadow-2xs',
  },
  {
    source: 'QS',
    sortKey: 'qs_asc',
    labelZh: 'QS 世界排名',
    labelEn: 'QS World',
    activeClass: 'border-blue-300 bg-blue-50 text-blue-900 shadow-2xs',
  },
  {
    source: 'THE',
    sortKey: 'the_asc',
    labelZh: 'THE 世界排名',
    labelEn: 'THE World',
    activeClass: 'border-violet-300 bg-violet-50 text-violet-900 shadow-2xs',
  },
  {
    source: 'WSJ',
    sortKey: 'wsj_asc',
    labelZh: 'WSJ / College Pulse',
    labelEn: 'WSJ / College Pulse',
    activeClass: 'border-emerald-300 bg-emerald-50 text-emerald-900 shadow-2xs',
  },
  {
    source: 'NICHE',
    sortKey: 'niche_asc',
    labelZh: 'Niche 综合榜',
    labelEn: 'Niche',
    activeClass: 'border-teal-300 bg-teal-50 text-teal-900 shadow-2xs',
  },
];

const PHASE2_REGIONS: ReadonlyArray<{ labelZh: string; labelEn: string }> = [
  { labelZh: '英国本科', labelEn: 'UK Undergrad' },
  { labelZh: '香港 / 新加坡', labelEn: 'HK / SG' },
  { labelZh: '澳大利亚 / 加拿大', labelEn: 'AU / CA' },
];

export default function ExploreSchoolsPage({ language }: ExploreSchoolsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { background, shortlist, toggleShortlist, getShortlistItem } = useExploreWorkspace();
  const t = (zh: string, en: string) => localize(language, zh, en);

  const queryParam = searchParams.get('q') ?? '';
  const cipParam = searchParams.get('cip') ?? '';
  const controlParam = searchParams.get('control') ?? '';
  const usnCategoryParam = searchParams.get('usnCategory') ?? '';
  const stateParam = searchParams.get('state') ?? '';
  const regionParam = searchParams.get('region') ?? '';
  const minCoaParam = searchParams.get('minCoa') ?? '';
  const maxCoaParam = searchParams.get('maxCoa') ?? '';
  const acceptTierParam = searchParams.get('acceptTier') ?? '';
  const satMinParam = searchParams.get('satMin') ?? '';
  const satMaxParam = searchParams.get('satMax') ?? '';
  const actMinParam = searchParams.get('actMin') ?? '';
  const actMaxParam = searchParams.get('actMax') ?? '';
  const sizeParam = searchParams.get('size') ?? '';
  const nicheGradeParam = searchParams.get('nicheGrade') ?? '';
  const gradRateMinParam = searchParams.get('gradRateMin') ?? '';
  const retentionMinParam = searchParams.get('retentionMin') ?? '';
  const rankMaxParam = searchParams.get('rankMax') ?? '';
  const onlyRankedParam = searchParams.get('onlyRanked') === 'true';
  const majorRankingSourceParam = (searchParams.get('majorRankingSource') ?? '') as '' | SubjectRankingSource;
  const princetonTopicParam = searchParams.get('princetonTopic') ?? '';
  const aidPerspectiveParam = searchParams.get('aidPerspective') ?? '';
  const effectiveAidPerspective: AidPerspective = resolveAidPerspective(
    aidPerspectiveParam,
    language
  );
  const aidPolicyParam = searchParams.get('aidPolicy') ?? '';
  const meritAidParam = searchParams.get('meritAid') ?? '';
  const minNetPriceParam = searchParams.get('minNetPrice') ?? '';
  const maxNetPriceParam = searchParams.get('maxNetPrice') ?? '';
  const minAvgAidParam = searchParams.get('minAvgAid') ?? '';
  const sortParam = searchParams.get('sort') ?? 'default';
  const sortByParam = searchParams.get('sortBy') ?? '';
  const pageParam = Math.max(1, Number(searchParams.get('page') ?? '1') || 1);
  const fromChatParam = searchParams.get('from') === 'chat';

  const [highlightedFilterKeys, setHighlightedFilterKeys] = useState<Set<string>>(() => new Set());
  const highlightTimerRef = useRef<number | null>(null);
  const [searchDraft, setSearchDraft] = useState(queryParam);
  const [princetonPanelOpen, setPrincetonPanelOpen] = useState(Boolean(princetonTopicParam));
  const [rankingsStripOpen, setRankingsStripOpen] = useState(
    Boolean(majorRankingSourceParam) ||
      Boolean(princetonTopicParam) ||
      (sortParam !== 'default' && sortParam in SORT_TO_INSTITUTION_SOURCE)
  );
  const [dismissedNudges, setDismissedNudges] = useState<Set<string>>(() => new Set());
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<ExploreFiltersResponse | null>(null);
  const [result, setResult] = useState<ExploreUniversitiesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current != null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const handleChatCriteriaApplied = useCallback((changedKeys: string[]) => {
    if (highlightTimerRef.current != null) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    if (changedKeys.length === 0) {
      setHighlightedFilterKeys(new Set());
      return;
    }
    setHighlightedFilterKeys(new Set(changedKeys));
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedFilterKeys(new Set());
      highlightTimerRef.current = null;
    }, 2400);
  }, []);

  const visibleUniversityIds = useMemo(
    () => (result?.items ?? []).slice(0, 6).map((item) => item.universityId),
    [result]
  );

  useEffect(() => {
    setSearchDraft(queryParam);
  }, [queryParam]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const trimmed = searchDraft.trim();
      if (trimmed === queryParam) return;
      const next = new URLSearchParams(searchParams);
      if (trimmed) {
        next.set('q', trimmed);
      } else {
        next.delete('q');
      }
      next.delete('page');
      setSearchParams(next, { replace: true });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchDraft, queryParam, searchParams, setSearchParams]);

  useEffect(() => {
    let active = true;
    fetchExploreFiltersOnce().then((data) => {
      if (active && data) setFilters(data);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    const apiParams = new URLSearchParams();
    apiParams.set('country', 'US');
    apiParams.set('page', String(pageParam));
    apiParams.set('pageSize', '24');
    if (queryParam) apiParams.set('q', queryParam);
    if (cipParam) apiParams.set('cip', cipParam);
    if (controlParam) apiParams.set('control', controlParam);
    if (usnCategoryParam) apiParams.set('usnCategory', usnCategoryParam);
    if (stateParam) apiParams.set('state', stateParam);
    if (regionParam) apiParams.set('region', regionParam);
    if (minCoaParam) apiParams.set('minCoa', minCoaParam);
    if (maxCoaParam) apiParams.set('maxCoa', maxCoaParam);
    if (acceptTierParam) apiParams.set('acceptTier', acceptTierParam);
    if (satMinParam) apiParams.set('satMin', satMinParam);
    if (satMaxParam) apiParams.set('satMax', satMaxParam);
    if (actMinParam) apiParams.set('actMin', actMinParam);
    if (actMaxParam) apiParams.set('actMax', actMaxParam);
    if (sizeParam) apiParams.set('size', sizeParam);
    if (nicheGradeParam) apiParams.set('nicheGrade', nicheGradeParam);
    if (gradRateMinParam) apiParams.set('gradRateMin', gradRateMinParam);
    if (retentionMinParam) apiParams.set('retentionMin', retentionMinParam);
    if (rankMaxParam) apiParams.set('rankMax', rankMaxParam);
    if (onlyRankedParam) apiParams.set('onlyRanked', 'true');
    if (majorRankingSourceParam) apiParams.set('majorRankingSource', majorRankingSourceParam);
    if (princetonTopicParam) apiParams.set('princetonTopic', princetonTopicParam);
    apiParams.set('aidPerspective', effectiveAidPerspective);
    if (aidPolicyParam) apiParams.set('aidPolicy', aidPolicyParam);
    if (meritAidParam) apiParams.set('meritAid', meritAidParam);
    if (minNetPriceParam) apiParams.set('minNetPrice', minNetPriceParam);
    if (maxNetPriceParam) apiParams.set('maxNetPrice', maxNetPriceParam);
    if (minAvgAidParam) apiParams.set('minAvgAid', minAvgAidParam);
    if (sortByParam) apiParams.set('sortBy', sortByParam);
    if (sortParam && sortParam !== 'default') apiParams.set('sort', sortParam);

    fetch(`/api/explore/universities?${apiParams.toString()}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<ExploreUniversitiesResponse>;
      })
      .then((data) => {
        setResult(data);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Load failed');
        setLoading(false);
      });

    return () => controller.abort();
  }, [
    queryParam,
    cipParam,
    controlParam,
    usnCategoryParam,
    stateParam,
    regionParam,
    minCoaParam,
    maxCoaParam,
    acceptTierParam,
    satMinParam,
    satMaxParam,
    actMinParam,
    actMaxParam,
    sizeParam,
    nicheGradeParam,
    gradRateMinParam,
    retentionMinParam,
    rankMaxParam,
    onlyRankedParam,
    majorRankingSourceParam,
    princetonTopicParam,
    effectiveAidPerspective,
    aidPolicyParam,
    meritAidParam,
    minNetPriceParam,
    maxNetPriceParam,
    minAvgAidParam,
    sortParam,
    sortByParam,
    pageParam,
  ]);

  const updateFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    if (key === 'sort') {
      next.delete('sortBy');
    }
    if (key !== 'page') {
      next.delete('page');
    }
    setSearchParams(next);
  };

  const hasAnyFilter = Boolean(
    queryParam ||
      cipParam ||
      controlParam ||
      usnCategoryParam ||
      stateParam ||
      regionParam ||
      minCoaParam ||
      maxCoaParam ||
      acceptTierParam ||
      satMinParam ||
      satMaxParam ||
      actMinParam ||
      actMaxParam ||
      sizeParam ||
      nicheGradeParam ||
      gradRateMinParam ||
      retentionMinParam ||
      rankMaxParam ||
      onlyRankedParam ||
      majorRankingSourceParam ||
      princetonTopicParam ||
      aidPolicyParam ||
      meritAidParam === '1' ||
      minNetPriceParam ||
      maxNetPriceParam ||
      minAvgAidParam ||
      sortByParam ||
      sortParam !== 'default'
  );

  const selectInstitutionRanking = (sortKey: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (sortKey) {
      next.set('sort', sortKey);
    } else {
      next.delete('sort');
    }
    next.delete('sortBy');
    next.delete('majorRankingSource');
    next.delete('princetonTopic');
    next.delete('page');
    setPrincetonPanelOpen(false);
    setSearchParams(next);
  };

  const selectPrincetonTopic = (listKey: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (listKey) {
      next.set('princetonTopic', listKey);
      next.delete('majorRankingSource');
      next.delete('sort');
      next.delete('sortBy');
    } else {
      next.delete('princetonTopic');
    }
    next.delete('page');
    setSearchParams(next);
  };

  const selectSubjectRankingSource = (source: SubjectRankingSource | null) => {
    const next = new URLSearchParams(searchParams);
    if (source) {
      next.set('majorRankingSource', source);
      next.set('sort', 'major_rank_asc');
      next.delete('sortBy');
      next.delete('princetonTopic');
      if (source === 'CSRANKINGS' && !cipParam) {
        next.set('cip', '11');
      }
    } else {
      next.delete('majorRankingSource');
      if (sortParam === 'major_rank_asc') {
        next.delete('sort');
      }
    }
    next.delete('page');
    setPrincetonPanelOpen(false);
    setSearchParams(next);
  };

  const rankingSourceCounts = useMemo(() => {
    const map = new Map<InstitutionRankingSource, number>();
    for (const item of filters?.rankingSources ?? []) {
      map.set(item.source, item.count);
    }
    return map;
  }, [filters]);

  const activeSortInstitutionSource = SORT_TO_INSTITUTION_SOURCE[sortParam] ?? null;
  const activeMethodologyWarning = activeSortInstitutionSource
    ? RANKING_SOURCE_META[activeSortInstitutionSource].methodologyWarning ?? null
    : null;
  const availableMajorSources = filters?.majorRankingSources ?? [];
  const princetonTopics = filters?.princetonTopics ?? [];

  const resetFilters = () => {
    setSearchDraft('');
    setPrincetonPanelOpen(false);
    setMobileFiltersOpen(false);
    setSearchParams(new URLSearchParams());
  };

  const totalCatalogCount = filters?.summary.totalUniversities ?? null;
  const catalogAcademicYear = filters?.summary.dataProvenance?.academicYearLabel ?? null;
  const compactSourceLabel = formatOfficialDataSource(language, catalogAcademicYear, 'compact');
  const pagination = result?.pagination;

  const hasScores = background.sat != null || background.act != null;
  const hasBudget = background.annualBudgetUsd != null;

  const hasCustomCipOption =
    Boolean(cipParam) && !(filters?.cipFamilies ?? []).some((fam) => fam.code === cipParam);
  const customCipLabel = hasCustomCipOption ? getCip2Label(cipParam) : null;
  const hasCustomStateOption =
    Boolean(stateParam) && !(filters?.states ?? []).some((st) => st.code === stateParam);

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ key: string; paramKeys: string[]; label: string; onRemove: () => void }> = [];
    const removeSingle = (k: string) => () => updateFilter(k, null);
    const removeMulti = (k: string, val: string) => () =>
      setSearchParams(toggleMultiParam(searchParams, k, val));

    if (queryParam) {
      chips.push({
        key: `q-${queryParam}`,
        paramKeys: ['q'],
        label: `${t('搜索', 'Search')}: ${queryParam}`,
        onRemove: () => {
          setSearchDraft('');
          updateFilter('q', null);
        },
      });
    }
    if (cipParam) {
      const cipInfo = getCip2Label(cipParam);
      chips.push({
        key: `cip-${cipParam}`,
        paramKeys: ['cip'],
        label: `${t('专业', 'Major')}: ${
          language === 'en' ? cipInfo.nameEn : localizeZhText(language, cipInfo.nameZh)
        }`,
        onRemove: removeSingle('cip'),
      });
    }
    for (const ctrl of parseMultiParam(controlParam)) {
      chips.push({
        key: `control-${ctrl}`,
        paramKeys: ['control'],
        label: formatControlLabel(ctrl === 'PUBLIC' ? 'PUBLIC' : 'PRIVATE_NONPROFIT', language),
        onRemove: removeMulti('control', ctrl),
      });
    }
    for (const cat of parseMultiParam(usnCategoryParam)) {
      const meta = USN_CATEGORY_OPTIONS.find((o) => o.value === cat);
      if (meta) {
        chips.push({
          key: `usnCat-${cat}`,
          paramKeys: ['usnCategory', 'usnCategories'],
          label: t(meta.labelZh, meta.labelEn),
          onRemove: removeMulti('usnCategory', cat),
        });
      }
    }
    if (minCoaParam && maxCoaParam) {
      chips.push({
        key: `coa-${minCoaParam}-${maxCoaParam}`,
        paramKeys: ['minCoa', 'maxCoa'],
        label: t(
          `费用 $${Number(minCoaParam).toLocaleString('en-US')} – $${Number(maxCoaParam).toLocaleString('en-US')} / 年`,
          `COA $${Number(minCoaParam).toLocaleString('en-US')} – $${Number(maxCoaParam).toLocaleString('en-US')} / yr`
        ),
        onRemove: () => {
          const next = new URLSearchParams(searchParams);
          next.delete('minCoa');
          next.delete('maxCoa');
          next.delete('page');
          setSearchParams(next);
        },
      });
    } else if (minCoaParam) {
      chips.push({
        key: `minCoa-${minCoaParam}`,
        paramKeys: ['minCoa'],
        label: `${t('费用', 'COA')} ≥ $${Number(minCoaParam).toLocaleString('en-US')}`,
        onRemove: removeSingle('minCoa'),
      });
    } else if (maxCoaParam) {
      chips.push({
        key: `maxCoa-${maxCoaParam}`,
        paramKeys: ['maxCoa'],
        label: `${t('费用', 'COA')} ≤ $${Number(maxCoaParam).toLocaleString('en-US')}`,
        onRemove: removeSingle('maxCoa'),
      });
    }
    for (const tier of parseMultiParam(acceptTierParam)) {
      const meta = ACCEPT_TIER_OPTIONS.find((o) => o.value === tier);
      if (meta) {
        chips.push({
          key: `accept-${tier}`,
          paramKeys: ['acceptTier', 'acceptTiers'],
          label: t(meta.labelZh, meta.labelEn),
          onRemove: removeMulti('acceptTier', tier),
        });
      }
    }
    if (satMinParam || satMaxParam) {
      chips.push({
        key: `sat-${satMinParam}-${satMaxParam}`,
        paramKeys: ['satMin', 'satMax'],
        label: `SAT ${satMinParam || '400'}–${satMaxParam || '1600'}`,
        onRemove: () => {
          const next = new URLSearchParams(searchParams);
          next.delete('satMin');
          next.delete('satMax');
          next.delete('page');
          setSearchParams(next);
        },
      });
    }
    if (actMinParam || actMaxParam) {
      chips.push({
        key: `act-${actMinParam}-${actMaxParam}`,
        paramKeys: ['actMin', 'actMax'],
        label: `ACT ${actMinParam || '1'}–${actMaxParam || '36'}`,
        onRemove: () => {
          const next = new URLSearchParams(searchParams);
          next.delete('actMin');
          next.delete('actMax');
          next.delete('page');
          setSearchParams(next);
        },
      });
    }
    for (const sz of parseMultiParam(sizeParam)) {
      const meta = CAMPUS_SIZE_OPTIONS.find((o) => o.value === sz);
      if (meta) {
        chips.push({
          key: `size-${sz}`,
          paramKeys: ['size', 'sizes'],
          label: t(meta.labelZh, meta.labelEn),
          onRemove: removeMulti('size', sz),
        });
      }
    }
    for (const reg of parseMultiParam(regionParam)) {
      const meta = US_CENSUS_REGIONS.find((r) => r.code === reg);
      if (meta) {
        chips.push({
          key: `region-${reg}`,
          paramKeys: ['region', 'regions'],
          label: t(meta.labelZh, meta.labelEn),
          onRemove: removeMulti('region', reg),
        });
      }
    }
    for (const st of parseMultiParam(stateParam)) {
      chips.push({
        key: `state-${st}`,
        paramKeys: ['state', 'states'],
        label: localizeZhText(language, formatStateLabel(st, language)),
        onRemove: removeMulti('state', st),
      });
    }
    if (rankMaxParam) {
      chips.push({
        key: `rankMax-${rankMaxParam}`,
        paramKeys: ['rankMax'],
        label: t(`榜单 Top ${rankMaxParam}`, `Top ${rankMaxParam}`),
        onRemove: removeSingle('rankMax'),
      });
    }
    for (const grade of parseMultiParam(nicheGradeParam)) {
      chips.push({
        key: `niche-${grade}`,
        paramKeys: ['nicheGrade', 'nicheGrades'],
        label: `Niche ${grade}`,
        onRemove: removeMulti('nicheGrade', grade),
      });
    }
    if (gradRateMinParam) {
      const pct = Math.round(Number(gradRateMinParam) * 100);
      chips.push({
        key: `grad-${gradRateMinParam}`,
        paramKeys: ['gradRateMin'],
        label: t(`6 年毕业率 ≥ ${pct}%`, `6-Yr Grad ≥ ${pct}%`),
        onRemove: removeSingle('gradRateMin'),
      });
    }
    if (retentionMinParam) {
      const pct = Math.round(Number(retentionMinParam) * 100);
      chips.push({
        key: `ret-${retentionMinParam}`,
        paramKeys: ['retentionMin'],
        label: t(`大一留存率 ≥ ${pct}%`, `Retention ≥ ${pct}%`),
        onRemove: removeSingle('retentionMin'),
      });
    }
    if (onlyRankedParam) {
      chips.push({
        key: 'onlyRanked',
        paramKeys: ['onlyRanked'],
        label: t('仅看有排名院校', 'Ranked Only'),
        onRemove: removeSingle('onlyRanked'),
      });
    }
    for (const tp of parseMultiParam(princetonTopicParam)) {
      const topicObj = princetonTopics.find((item) => item.listKey === tp);
      const label =
        language === 'en'
          ? topicObj?.listLabelEn ?? tp
          : localizeZhText(
              language,
              getPrincetonTopicLabel(tp, topicObj?.listLabelEn ?? tp, language)
            );
      chips.push({
        key: `pr-${tp}`,
        paramKeys: ['princetonTopic', 'princetonTopics'],
        label: `${t('普林斯顿评论', 'PR')}: ${label}`,
        onRemove: removeMulti('princetonTopic', tp),
      });
    }
    if (majorRankingSourceParam) {
      const meta = SUBJECT_RANKING_SOURCE_META[majorRankingSourceParam];
      chips.push({
        key: `majorSrc-${majorRankingSourceParam}`,
        paramKeys: ['majorRankingSource'],
        label:
          language === 'en'
            ? meta.shortLabelEn
            : localizeZhText(language, meta.shortLabelZh),
        onRemove: () => selectSubjectRankingSource(null),
      });
    }
    for (const pol of parseMultiParam(aidPolicyParam)) {
      const meta = ALL_AID_POLICY_OPTIONS.find((o) => o.value === pol);
      if (meta) {
        chips.push({
          key: `aidPolicy-${pol}`,
          paramKeys: ['aidPolicy', 'aidPolicies', 'aidPerspective'],
          label: t(meta.labelZh, meta.labelEn),
          onRemove: removeMulti('aidPolicy', pol),
        });
      }
    }
    if (meritAidParam === '1') {
      chips.push({
        key: 'meritAid-1',
        paramKeys: ['meritAid'],
        label: t('提供 Merit 奖学金', 'Offers Merit Scholarships'),
        onRemove: removeSingle('meritAid'),
      });
    }
    if (minNetPriceParam && maxNetPriceParam) {
      chips.push({
        key: `netPrice-${minNetPriceParam}-${maxNetPriceParam}`,
        paramKeys: ['minNetPrice', 'maxNetPrice'],
        label: t(
          `净费用 $${Number(minNetPriceParam).toLocaleString('en-US')} – $${Number(maxNetPriceParam).toLocaleString('en-US')}`,
          `Net Price $${Number(minNetPriceParam).toLocaleString('en-US')} – $${Number(maxNetPriceParam).toLocaleString('en-US')}`
        ),
        onRemove: () => {
          const next = new URLSearchParams(searchParams);
          next.delete('minNetPrice');
          next.delete('maxNetPrice');
          next.delete('page');
          setSearchParams(next);
        },
      });
    } else if (minNetPriceParam) {
      chips.push({
        key: `minNetPrice-${minNetPriceParam}`,
        paramKeys: ['minNetPrice'],
        label: `${t('净费用', 'Net Price')} ≥ $${Number(minNetPriceParam).toLocaleString('en-US')}`,
        onRemove: removeSingle('minNetPrice'),
      });
    } else if (maxNetPriceParam) {
      chips.push({
        key: `maxNetPrice-${maxNetPriceParam}`,
        paramKeys: ['maxNetPrice'],
        label: `${t('净费用', 'Net Price')} ≤ $${Number(maxNetPriceParam).toLocaleString('en-US')}`,
        onRemove: removeSingle('maxNetPrice'),
      });
    }
    if (minAvgAidParam) {
      const aidLabel =
        effectiveAidPerspective === 'international'
          ? t('国际生均助', 'Avg Intl Aid')
          : t('均助学金', 'Avg Grant');
      chips.push({
        key: `minAvgAid-${minAvgAidParam}`,
        paramKeys: ['minAvgAid', 'aidPerspective'],
        label: `${aidLabel} ≥ $${Number(minAvgAidParam).toLocaleString('en-US')}`,
        onRemove: removeSingle('minAvgAid'),
      });
    }
    return chips;
  }, [
    queryParam,
    cipParam,
    controlParam,
    usnCategoryParam,
    minCoaParam,
    maxCoaParam,
    acceptTierParam,
    satMinParam,
    satMaxParam,
    actMinParam,
    actMaxParam,
    sizeParam,
    regionParam,
    stateParam,
    rankMaxParam,
    nicheGradeParam,
    gradRateMinParam,
    retentionMinParam,
    onlyRankedParam,
    princetonTopicParam,
    majorRankingSourceParam,
    aidPolicyParam,
    meritAidParam,
    minNetPriceParam,
    maxNetPriceParam,
    minAvgAidParam,
    effectiveAidPerspective,
    princetonTopics,
    language,
    searchParams,
  ]);

  const activeNudge = useMemo(() => {
    const candidate = evaluateExploreNudge({
      matchTotal: result?.pagination.total ?? null,
      activeFilterCount: activeFilterChips.length,
      shortlist,
      background,
    });
    if (!candidate || dismissedNudges.has(candidate.id)) return null;
    return candidate;
  }, [result?.pagination.total, activeFilterChips.length, shortlist, background, dismissedNudges]);

  const openCurrentContextDraft = useCallback(
    (focusTier: 'REACH' | 'TARGET' | 'SAFETY' | null = null) => {
      const parsed = parseExploreCriteriaFromSearchParams(searchParams);
      triggerOpenAiDraft({
        criteria: parsed,
        focusTier,
        aidPerspective: effectiveAidPerspective,
      });
    },
    [searchParams, effectiveAidPerspective]
  );

  const handleNudgeAction = useCallback(
    (actionKind: PortfolioNudge['actionKind']) => {
      if (actionKind === 'RESET_FILTERS') {
        resetFilters();
      } else if (actionKind === 'OPEN_DRAFT_SAFETY') {
        openCurrentContextDraft('SAFETY');
      } else {
        openCurrentContextDraft(null);
      }
    },
    [resetFilters, openCurrentContextDraft]
  );

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-5 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 rounded-xl border border-indigo-200/80 bg-indigo-900 px-3.5 py-1.5 text-xs font-bold text-white shadow-2xs">
            <span>
              {totalCatalogCount != null
                ? t(
                    `美国本科 · ${totalCatalogCount.toLocaleString('en-US')} 所`,
                    `US Undergrad · ${totalCatalogCount.toLocaleString('en-US')} Schools`
                  )
                : t('美国本科', 'US Undergrad')}
            </span>
            <span className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide">
              {t(
                catalogAcademicYear ? `教育部数据 ${catalogAcademicYear}` : '教育部官方数据',
                catalogAcademicYear ? `Dept. of Ed. ${catalogAcademicYear}` : 'Dept. of Ed.'
              )}
            </span>
          </div>

          <span
            title={PHASE2_REGIONS.map((r) => t(r.labelZh, r.labelEn)).join(' · ')}
            className="hidden items-center gap-1 rounded-xl border border-dashed border-stone-200 bg-white/70 px-2.5 py-1.5 text-[11px] font-medium text-stone-400 select-none sm:inline-flex"
          >
            {t('英/港/新/澳/加 · Phase 2 筹备中', 'UK/HK/SG/AU/CA · Phase 2')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
          <DataSourceBadge
            variant="inline"
            align="right"
            language={language}
            academicYear={catalogAcademicYear}
            suffixText={t('全美四年制官方年度申报', 'U.S. 4-yr official annual filings')}
          />
          <button
            type="button"
            onClick={() => openCurrentContextDraft(null)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white shadow-2xs transition-colors hover:bg-indigo-800 cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{t('一键生成 AI 选校草案', 'Generate AI Draft')}</span>
          </button>
        </div>
      </div>

      <ExploreChatAssistant
        language={language}
        searchParams={searchParams}
        setSearchParams={setSearchParams}
        visibleUniversityIds={visibleUniversityIds}
        matchTotal={result?.pagination.total ?? null}
        loadingResults={loading}
        activeFilterCount={activeFilterChips.length}
        fromChat={fromChatParam}
        onCriteriaApplied={handleChatCriteriaApplied}
      />

      <BackgroundBar
        language={language}
        coaOptions={filters?.coaOptions}
        coaRange={filters?.summary.coaRange}
      />

      <section className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              placeholder={t(
                '搜索中英文校名或缩写（Harvard / UMich / MIT / 密歇根）',
                'Search name, city, or alias (Harvard / UMich / MIT)'
              )}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-8 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/15"
            />
            {searchDraft && (
              <button
                type="button"
                onClick={() => setSearchDraft('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-600 cursor-pointer"
                aria-label={t('清空搜索词', 'Clear search')}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="md:col-span-3">
            <select
              aria-label={t('本科专业大类', 'Bachelor Major Family')}
              value={cipParam}
              onChange={(e) => updateFilter('cip', e.target.value || null)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
            >
              <option value="">{t('全部本科专业大类 (CIP)', 'All Major Families (CIP)')}</option>
              {customCipLabel && (
                <option value={cipParam}>
                  {customCipLabel.code} ·{' '}
                  {language === 'en'
                    ? customCipLabel.nameEn
                    : localizeZhText(language, customCipLabel.nameZh)}
                </option>
              )}
              {(filters?.cipFamilies ?? []).map((fam) => (
                <option key={fam.code} value={fam.code}>
                  {fam.code} · {language === 'en' ? fam.nameEn : localizeZhText(language, fam.nameZh)} ({fam.universityCount})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              aria-label={t('所在州', 'State')}
              value={stateParam}
              onChange={(e) => updateFilter('state', e.target.value || null)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
            >
              <option value="">{t('全部州 / 地区', 'All States')}</option>
              {hasCustomStateOption && (
                <option value={stateParam}>
                  {stateParam.includes(',')
                    ? t(
                        `已选多州 (${parseMultiParam(stateParam)
                          .map((st) => localizeZhText(language, formatStateLabel(st, language)))
                          .join(', ')})`,
                        `Multiple States (${parseMultiParam(stateParam)
                          .map((st) => formatStateLabel(st, 'en'))
                          .join(', ')})`
                      )
                    : localizeZhText(language, formatStateLabel(stateParam, language))}
                </option>
              )}
              {(filters?.states ?? []).map((st) => (
                <option key={st.code} value={st.code}>
                  {localizeZhText(language, formatStateLabel(st.code, language))} ({st.count})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              aria-label={t('排序方式', 'Sort by')}
              value={sortParam}
              onChange={(e) => updateFilter('sort', e.target.value === 'default' ? null : e.target.value)}
              className={`w-full rounded-xl border px-3 py-2 text-sm text-slate-800 transition-all focus:border-blue-500 focus:bg-white focus:outline-none ${
                highlightedFilterKeys.has('sort')
                  ? 'cf-chip-highlight border-blue-500 bg-blue-50/70 ring-2 ring-blue-400/70'
                  : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              {majorRankingSourceParam && (
                <option value="major_rank_asc">
                  {t('排序：', 'Sort: ')}
                  {language === 'en'
                    ? `${SUBJECT_RANKING_SOURCE_META[majorRankingSourceParam].shortLabelEn} Rank`
                    : `${localizeZhText(language, SUBJECT_RANKING_SOURCE_META[majorRankingSourceParam].shortLabelZh)}排名`}
                </option>
              )}
              {SORT_OPTIONS.map((opt) => {
                const count = opt.rankingSource ? rankingSourceCounts.get(opt.rankingSource) : undefined;
                const countSuffix = count != null && count > 0 ? ` (${count})` : '';
                return (
                  <option key={opt.value} value={opt.value}>
                    {t('排序：', 'Sort: ')}
                    {t(opt.labelZh, opt.labelEn)}
                    {countSuffix}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-2.5 text-xs">
          <button
            type="button"
            onClick={() => setRankingsStripOpen((prev) => !prev)}
            aria-expanded={rankingsStripOpen}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50/80 px-3 py-1.5 text-xs font-semibold text-stone-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-800 cursor-pointer"
          >
            <Award className="h-3.5 w-3.5 text-indigo-600" />
            <span>
              {t(
                `多源综合 / 学科榜单快捷切换 (${INSTITUTION_RANKING_PILLS.length + 1 + availableMajorSources.length})`,
                `Rankings & Subject Lists (${INSTITUTION_RANKING_PILLS.length + 1 + availableMajorSources.length})`
              )}
            </span>
            {rankingsStripOpen ? (
              <ChevronUp className="h-3.5 w-3.5 text-stone-400" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
            )}
          </button>

          <div className="text-xs font-medium text-stone-600 tabular-nums">
            {pagination
              ? t(
                  `共找到 ${pagination.total.toLocaleString('en-US')} 所院校 · 第 ${pagination.page} / ${pagination.totalPages} 页`,
                  `${pagination.total.toLocaleString('en-US')} schools · Page ${pagination.page} of ${pagination.totalPages}`
                )
              : loading
                ? t('正在加载院校数据...', 'Loading institutions...')
                : null}
          </div>
        </div>

        {rankingsStripOpen && (
        <div className="mt-3 space-y-2.5 border-t border-stone-100 pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-slate-500">
              {t('综合 / 特色榜 (6)：', 'Institution & Experience Rankings (6):')}
            </span>

            {INSTITUTION_RANKING_PILLS.map((pill) => {
              const count = rankingSourceCounts.get(pill.source);
              const isNiche = pill.source === 'NICHE';
              const active =
                !majorRankingSourceParam &&
                !princetonTopicParam &&
                (isNiche
                  ? sortParam === 'niche_asc' || sortParam === 'niche_grade_asc'
                  : sortParam === pill.sortKey);

              return (
                <div key={pill.source} className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => selectInstitutionRanking(active ? null : pill.sortKey)}
                    aria-pressed={active}
                    className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 font-semibold transition-colors cursor-pointer ${
                      active
                        ? pill.activeClass
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <span>{t(pill.labelZh, pill.labelEn)}</span>
                    {count != null && count > 0 && (
                      <span className="font-mono text-[11px] font-normal opacity-75 tabular-nums">
                        ({count})
                      </span>
                    )}
                  </button>

                  {isNiche && active && (
                    <div className="inline-flex rounded-lg border border-teal-200 bg-teal-50/70 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => selectInstitutionRanking('niche_asc')}
                        className={`rounded-md px-2 py-0.5 font-semibold transition-colors cursor-pointer ${
                          sortParam === 'niche_asc'
                            ? 'bg-white text-teal-900 shadow-2xs'
                            : 'text-teal-700 hover:text-teal-900'
                        }`}
                      >
                        {t('按排名 #', 'By Rank')}
                      </button>
                      <button
                        type="button"
                        onClick={() => selectInstitutionRanking('niche_grade_asc')}
                        className={`rounded-md px-2 py-0.5 font-semibold transition-colors cursor-pointer ${
                          sortParam === 'niche_grade_asc'
                            ? 'bg-white text-teal-900 shadow-2xs'
                            : 'text-teal-700 hover:text-teal-900'
                        }`}
                      >
                        {t('按评级 A+', 'By Grade')}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            {(() => {
              const prCount = rankingSourceCounts.get('PRINCETON_REVIEW');
              const prActive = Boolean(princetonTopicParam) || princetonPanelOpen;
              return (
                <button
                  type="button"
                  onClick={() => setPrincetonPanelOpen((prev) => !prev)}
                  aria-expanded={prActive}
                  aria-pressed={Boolean(princetonTopicParam)}
                  className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 font-semibold transition-colors cursor-pointer ${
                    prActive
                      ? 'border-rose-300 bg-rose-50 text-rose-900 shadow-2xs'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <span>{t('普林斯顿评论特色榜', 'Princeton Review')}</span>
                  {prCount != null && prCount > 0 && (
                    <span className="font-mono text-[11px] font-normal opacity-75 tabular-nums">
                      ({prCount})
                    </span>
                  )}
                </button>
              );
            })()}
          </div>

          {(princetonPanelOpen || Boolean(princetonTopicParam)) && princetonTopics.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-rose-200/80 bg-rose-50/40 px-3 py-2">
              <span className="text-[11px] font-semibold text-rose-800">
                {t('选择特色榜单主题：', 'Select topical list:')}
              </span>
              {princetonTopics.map((topic) => {
                const active = princetonTopicParam === topic.listKey;
                return (
                  <button
                    key={topic.listKey}
                    type="button"
                    onClick={() => selectPrincetonTopic(active ? null : topic.listKey)}
                    aria-pressed={active}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'border-rose-400 bg-rose-600 text-white shadow-2xs'
                        : 'border-rose-200 bg-white text-rose-900 hover:border-rose-300 hover:bg-rose-50'
                    }`}
                  >
                    <span>
                      {language === 'en'
                        ? topic.listLabelEn
                        : localizeZhText(
                            language,
                            getPrincetonTopicLabel(topic.listKey, topic.listLabelEn, language)
                          )}
                    </span>
                    <span className="font-mono text-[10px] opacity-80 tabular-nums">
                      ({topic.count})
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {availableMajorSources.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-slate-500">
                {t(
                  `专业 / 学科榜 (${availableMajorSources.length})：`,
                  `Subject Rankings (${availableMajorSources.length}):`
                )}
              </span>
              {availableMajorSources.map((src) => {
                const meta = SUBJECT_RANKING_SOURCE_META[src.source];
                const active = majorRankingSourceParam === src.source;
                return (
                  <button
                    key={src.source}
                    type="button"
                    onClick={() => selectSubjectRankingSource(active ? null : src.source)}
                    aria-pressed={active}
                    className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'border-indigo-300 bg-indigo-50 text-indigo-800 shadow-2xs'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <span>
                      {language === 'en'
                        ? meta.shortLabelEn
                        : localizeZhText(language, meta.shortLabelZh)}
                    </span>
                    <span className="font-mono text-[11px] font-normal opacity-75 tabular-nums">
                      ({src.count})
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        )}

        {activeMethodologyWarning && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              {language === 'en'
                ? activeMethodologyWarning.textEn
                : localizeZhText(language, activeMethodologyWarning.textZh)}
            </span>
          </div>
        )}

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileFiltersOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-2xs transition-colors hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-700 cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>
              {activeFilterChips.length > 0
                ? t(`筛选条件 (${activeFilterChips.length})`, `Filters (${activeFilterChips.length})`)
                : t('筛选条件', 'Filters')}
            </span>
          </button>

          {hasAnyFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-50 cursor-pointer"
            >
              <FilterX className="h-3.5 w-3.5" />
              {t('清除全部筛选', 'Clear all filters')}
            </button>
          )}
        </div>
      </section>

      {mobileFiltersOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setMobileFiltersOpen(false)}
          />
          <div className="relative z-10 flex h-full w-full max-w-sm flex-col overflow-y-auto bg-slate-50 p-4 shadow-2xl">
            <ExploreFilterSidebar
              language={language}
              searchParams={searchParams}
              setSearchParams={setSearchParams}
              facets={result?.facets}
              filters={filters}
              activeFilterCount={activeFilterChips.length}
              onResetAll={resetFilters}
              onCloseDrawer={() => setMobileFiltersOpen(false)}
            />
            <div className="sticky bottom-0 mt-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-md">
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="w-full rounded-xl bg-blue-600 py-2.5 text-xs font-bold text-white transition-colors hover:bg-blue-700 cursor-pointer"
              >
                {pagination
                  ? t(
                      `查看 ${pagination.total.toLocaleString('en-US')} 所匹配院校`,
                      `Show ${pagination.total.toLocaleString('en-US')} matching schools`
                    )
                  : t('查看结果', 'Show results')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[296px_minmax(0,1fr)]">
        <aside className="hidden lg:block lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
          <ExploreFilterSidebar
            language={language}
            searchParams={searchParams}
            setSearchParams={setSearchParams}
            facets={result?.facets}
            filters={filters}
            activeFilterCount={activeFilterChips.length}
            onResetAll={resetFilters}
          />
        </aside>

        <div className="min-w-0 space-y-4">
          {activeFilterChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-2xs">
              <span className="mr-1 text-[11px] font-semibold text-slate-500">
                {t('已选条件：', 'Active filters:')}
              </span>
              {activeFilterChips.map((chip) => {
                const isHighlighted = chip.paramKeys.some((k) => highlightedFilterKeys.has(k));
                return (
                  <span
                    key={chip.key}
                    data-highlighted={isHighlighted ? 'true' : undefined}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-all ${
                      isHighlighted
                        ? 'cf-chip-highlight border-blue-500 bg-blue-100 text-blue-900 ring-2 ring-blue-400/70 shadow-xs'
                        : 'border-blue-200 bg-blue-50 text-blue-800'
                    }`}
                  >
                    <span>{chip.label}</span>
                    <button
                      type="button"
                      onClick={chip.onRemove}
                      aria-label={`${t('移除', 'Remove')} ${chip.label}`}
                      className="rounded p-0.5 text-blue-600 transition-colors hover:bg-blue-200/70 hover:text-blue-900 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
              <button
                type="button"
                onClick={resetFilters}
                className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
              >
                <FilterX className="h-3.5 w-3.5" />
                {t('清除全部', 'Clear all')}
              </button>
            </div>
          )}

          <ExploreMultiSortBar
            language={language}
            searchParams={searchParams}
            setSearchParams={setSearchParams}
          />

          <SmartNudgeBanner
            nudge={activeNudge}
            language={language}
            onDismiss={(id) =>
              setDismissedNudges((prev) => {
                const next = new Set(prev);
                next.add(id);
                return next;
              })
            }
            onTriggerAction={handleNudgeAction}
          />

          {error && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800">
              {t(
                '无法加载院校目录，请确认后端服务已启动后重试。',
                'Unable to load university catalog. Check that the API server is running and try again.'
              )}{' '}
              <span className="font-mono text-xs text-rose-600">({error})</span>
            </div>
          )}

          {loading && !result ? (
            <div className="flex items-center justify-center py-20">
              <div className="flex items-center gap-3 text-sm text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
                <span>{t(`正在查询${compactSourceLabel}...`, `Loading ${compactSourceLabel}...`)}</span>
              </div>
            </div>
          ) : result && result.items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
              <p className="text-base font-bold text-slate-800">
                {t('没有找到符合当前条件的美国本科院校', 'No U.S. institutions match these filters')}
              </p>
              <p className="mt-1 text-sm text-slate-500">
                {t(
                  '可以尝试移除部分已选筛选标签、放宽费用上限或切换地区/专业条件。',
                  'Try removing one or more active filter chips, widening the COA cap, or adjusting region/major filters.'
                )}
              </p>
              {hasAnyFilter && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                >
                  <FilterX className="h-3.5 w-3.5" />
                  {t('重置全部筛选', 'Reset filters')}
                </button>
              )}
            </div>
          ) : (
            <div className={`grid grid-cols-1 gap-4 md:grid-cols-2 ${loading ? 'opacity-65 transition-opacity' : ''}`}>
              {(result?.items ?? []).map((uni, index) => {
                const shortlistedItem = getShortlistItem(uni.universityId);
                return (
                  <UniversityExploreCard
                    key={uni.universityId}
                    uni={uni}
                    deferRender={index >= 6}
                    language={language}
                    aidPerspective={effectiveAidPerspective}
                    activeRankingSource={activeSortInstitutionSource}
                    activeMajorSource={majorRankingSourceParam || null}
                    hasScores={hasScores}
                    hasBudget={hasBudget}
                    background={background}
                    shortlisted={Boolean(shortlistedItem)}
                    manualTier={shortlistedItem?.manualTier ?? null}
                    onToggleShortlist={() => toggleShortlist(uni)}
                  />
                );
              })}
            </div>
          )}

          {pagination && pagination.totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
              <span className="text-xs text-slate-500 tabular-nums">
                {t(
                  `第 ${pagination.page} / ${pagination.totalPages} 页 · 共 ${pagination.total.toLocaleString('en-US')} 所`,
                  `Page ${pagination.page} of ${pagination.totalPages} · ${pagination.total.toLocaleString('en-US')} total`
                )}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1}
                  onClick={() => {
                    updateFilter('page', String(pagination.page - 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                  {t('上一页', 'Previous')}
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => {
                    updateFilter('page', String(pagination.page + 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                >
                  {t('下一页', 'Next')}
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface UniversityExploreCardProps {
  uni: ExploreUniversityItem;
  deferRender?: boolean;
  language: ExploreLanguage;
  aidPerspective: AidPerspective;
  activeRankingSource: OrdinalInstitutionRankingSource | null;
  activeMajorSource: SubjectRankingSource | null;
  hasScores: boolean;
  hasBudget: boolean;
  background: ReturnType<typeof useExploreWorkspace>['background'];
  shortlisted: boolean;
  manualTier: 'REACH' | 'TARGET' | 'SAFETY' | null;
  onToggleShortlist: () => void;
}

function UniversityExploreCard({
  uni,
  deferRender = false,
  language,
  aidPerspective,
  activeRankingSource,
  activeMajorSource,
  hasScores,
  hasBudget,
  background,
  shortlisted,
  manualTier,
  onToggleShortlist,
}: UniversityExploreCardProps) {
  const [showProvenance, setShowProvenance] = useState(false);
  const [showReason, setShowReason] = useState(false);
  const [showAllBadges, setShowAllBadges] = useState(false);

  const t = (zh: string, en: string) => localize(language, zh, en);

  const tierAssessment = useMemo(() => evaluateUniversityTier(uni, background), [uni, background]);
  const budgetAssessment = useMemo(() => evaluateBudgetFit(uni, background), [uni, background]);
  const divergences = useMemo(
    () =>
      detectRankingDivergences({
        overallSnapshots: uni.rankingsSummary
          ? Object.values(uni.rankingsSummary).filter((s): s is RankingSnapshot => Boolean(s))
          : [],
        majorRankings: uni.matchedMajorRanking ? [uni.matchedMajorRanking] : [],
      }),
    [uni.rankingsSummary, uni.matchedMajorRanking]
  );

  const effectiveTier = manualTier ?? tierAssessment.tier;
  const showTierBadge = manualTier !== null || (hasScores && tierAssessment.tier !== 'UNRATED');
  const showTierGapBadge = hasScores && effectiveTier === 'UNRATED' && tierAssessment.dataGap === 'NO_ADMISSIONS_DATA';

  const primaryName = formatUniversityPrimaryName(uni, language);
  const acceptStr = formatAcceptanceRate(uni.admissions.acceptanceRate);
  const satStr = formatRange(uni.admissions.satTotal25, uni.admissions.satTotal75);
  const actStr = formatRange(uni.admissions.actComposite25, uni.admissions.actComposite75);
  const coaStr = formatUsd(uni.cost.estimatedOutOfStateCoa);
  const gradStr = formatPercent(uni.outcomes.gradRate6yr);

  const testLabel = satStr ? 'SAT 25–75%' : actStr ? 'ACT 25–75%' : 'SAT / ACT';
  const testValue = satStr ?? actStr;
  const missingLabel = t('暂无官方数据', 'Not reported');

  const cardSourceLabel = formatOfficialDataSource(language, uni.provenance.academicYear, 'compact');
  const cardAuthority = getOfficialDataAuthorityDetails(language, uni.provenance.academicYear);
  const locationText = [uni.city, uni.state].filter(Boolean).join(', ');
  const advisory =
    language === 'en'
      ? tierAssessment.lowSelectivityAdvisoryEn
      : tierAssessment.lowSelectivityAdvisoryZh
        ? localizeZhText(language, tierAssessment.lowSelectivityAdvisoryZh)
        : null;
  const rawSummary =
    language === 'en'
      ? tierAssessment.rawSummaryEn
      : localizeZhText(language, tierAssessment.rawSummaryZh);
  const reasons =
    language === 'en'
      ? tierAssessment.reasonsEn
      : tierAssessment.reasonsZh.map((r) => localizeZhText(language, r));
  const budgetLabel =
    language === 'en' ? budgetAssessment.labelEn : localizeZhText(language, budgetAssessment.labelZh);

  return (
    <article
      className={`flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs transition-all hover:border-slate-300 hover:shadow-md${
        deferRender ? ' cf-deferred-card' : ''
      }`}
      style={
        deferRender
          ? ({ '--cf-intrinsic-height': '280px' } as CSSProperties)
          : undefined
      }
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <Link
              to={`/university/${uni.universityId}`}
              className="block text-base font-bold leading-snug text-slate-900 transition-colors hover:text-blue-700"
            >
              {primaryName}
            </Link>
            {language !== 'en' && uni.nameZh && (
              <p className="mt-0.5 truncate text-xs text-slate-500">{uni.nameEn}</p>
            )}
          </div>

          {activeMajorSource ? (
            <RankingBadge
              source={activeMajorSource}
              snapshot={uni.matchedMajorRanking ?? null}
              year={uni.matchedMajorRanking?.year}
              category={uni.matchedMajorRanking?.category}
              sourceSubjectName={uni.matchedMajorRanking?.sourceSubjectName}
              degreeScope={uni.matchedMajorRanking?.degreeScope}
              verificationId={uni.matchedMajorRanking?.verificationId}
              language={language}
              prominent
              align="right"
            />
          ) : activeRankingSource ? (
            <RankingBadge
              source={activeRankingSource}
              snapshot={
                uni.rankingsSummary?.[activeRankingSource] ??
                (activeRankingSource === 'US_NEWS' && uni.rankingUsNews != null
                  ? { rankInteger: uni.rankingUsNews }
                  : activeRankingSource === 'QS' && uni.rankingQs != null
                    ? { rankInteger: uni.rankingQs }
                    : activeRankingSource === 'THE' && uni.rankingThe != null
                      ? { rankInteger: uni.rankingThe }
                      : activeRankingSource === 'WSJ' && uni.rankingWsj != null
                        ? { rankInteger: uni.rankingWsj }
                        : activeRankingSource === 'NICHE' && (uni.rankingNiche != null || uni.nicheGrade)
                          ? { rankInteger: uni.rankingNiche, letterGrade: uni.nicheGrade }
                          : null)
              }
              year={uni.rankingsSummary?.[activeRankingSource]?.year}
              category={uni.rankingsSummary?.[activeRankingSource]?.category}
              verificationId={uni.rankingsSummary?.[activeRankingSource]?.verificationId}
              language={language}
              prominent
              align="right"
            />
          ) : uni.rankingUsNews != null ? (
            <RankingBadge
              source="US_NEWS"
              snapshot={uni.rankingsSummary?.US_NEWS ?? { rankInteger: uni.rankingUsNews }}
              year={uni.rankingsSummary?.US_NEWS?.year}
              category={uni.rankingsSummary?.US_NEWS?.category}
              verificationId={uni.rankingsSummary?.US_NEWS?.verificationId}
              language={language}
              prominent
              align="right"
            />
          ) : null}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
          {activeRankingSource !== 'US_NEWS' &&
            activeMajorSource &&
            uni.rankingUsNews != null && (
              <RankingBadge
                source="US_NEWS"
                snapshot={uni.rankingsSummary?.US_NEWS ?? { rankInteger: uni.rankingUsNews }}
                year={uni.rankingsSummary?.US_NEWS?.year}
                verificationId={uni.rankingsSummary?.US_NEWS?.verificationId}
                language={language}
              />
            )}
          {activeRankingSource !== 'QS' && uni.rankingQs != null && (
            <RankingBadge
              source="QS"
              snapshot={uni.rankingsSummary?.QS ?? { rankInteger: uni.rankingQs }}
              year={uni.rankingsSummary?.QS?.year}
              verificationId={uni.rankingsSummary?.QS?.verificationId}
              language={language}
            />
          )}
          {showAllBadges && activeRankingSource !== 'THE' && uni.rankingThe != null && (
            <RankingBadge
              source="THE"
              snapshot={uni.rankingsSummary?.THE ?? { rankInteger: uni.rankingThe }}
              year={uni.rankingsSummary?.THE?.year}
              verificationId={uni.rankingsSummary?.THE?.verificationId}
              language={language}
            />
          )}
          {showAllBadges && activeRankingSource !== 'WSJ' && uni.rankingWsj != null && (
            <RankingBadge
              source="WSJ"
              snapshot={uni.rankingsSummary?.WSJ ?? { rankInteger: uni.rankingWsj }}
              year={uni.rankingsSummary?.WSJ?.year}
              verificationId={uni.rankingsSummary?.WSJ?.verificationId}
              language={language}
            />
          )}
          {showAllBadges && activeRankingSource !== 'NICHE' && (uni.rankingNiche != null || uni.nicheGrade) && (
            <RankingBadge
              source="NICHE"
              snapshot={
                uni.rankingsSummary?.NICHE ?? {
                  rankInteger: uni.rankingNiche,
                  letterGrade: uni.nicheGrade,
                }
              }
              year={uni.rankingsSummary?.NICHE?.year}
              verificationId={uni.rankingsSummary?.NICHE?.verificationId}
              language={language}
            />
          )}
          {((activeRankingSource !== 'THE' && uni.rankingThe != null) ||
            (activeRankingSource !== 'WSJ' && uni.rankingWsj != null) ||
            (activeRankingSource !== 'NICHE' && (uni.rankingNiche != null || Boolean(uni.nicheGrade)))) && (
            <button
              type="button"
              onClick={() => setShowAllBadges((prev) => !prev)}
              className="rounded-md border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10px] font-semibold text-stone-500 transition-colors hover:border-stone-300 hover:text-stone-800 cursor-pointer"
            >
              {showAllBadges ? t('收起榜单', 'Less') : t('+ 更多榜单', '+ More ranks')}
            </button>
          )}
          {!activeMajorSource && uni.matchedMajorRanking && (
            <RankingBadge
              source={uni.matchedMajorRanking.source}
              snapshot={uni.matchedMajorRanking}
              year={uni.matchedMajorRanking.year}
              sourceSubjectName={uni.matchedMajorRanking.sourceSubjectName}
              degreeScope={uni.matchedMajorRanking.degreeScope}
              verificationId={uni.matchedMajorRanking.verificationId}
              language={language}
              showScopeTag
            />
          )}
          {uni.princetonReviewBadges && uni.princetonReviewBadges.length > 0 && (
            <RankingBadge
              source="PRINCETON_REVIEW"
              snapshot={{ rankInteger: uni.princetonReviewBadges[0].rank }}
              year={uni.princetonReviewBadges[0].year}
              category={
                language === 'en'
                  ? uni.princetonReviewBadges[0].listLabelEn
                  : localizeZhText(
                      language,
                      getPrincetonTopicLabel(
                        uni.princetonReviewBadges[0].listKey,
                        uni.princetonReviewBadges[0].listLabelEn,
                        language
                      )
                    )
              }
              verificationId={uni.princetonReviewBadges[0].verificationId}
              language={language}
            />
          )}
          {locationText && (
            <span className="inline-flex items-center gap-1 text-slate-500">
              <MapPin className="h-3 w-3 text-slate-400" />
              {locationText}
            </span>
          )}
          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
            {formatControlLabel(uni.controlType, language)}
          </span>
          {uni.provenance.hasCdsData && (
            <span
              title={getCdsAuthorityTooltip(language, '2024–25')}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700"
            >
              <ShieldCheck className="h-3 w-3" />
              {formatCdsSourceLabel(language, '2024–25', true)}
            </span>
          )}
        </div>

        <FinancialAidBadges
          financialAid={uni.financialAid}
          perspective={aidPerspective}
          language={language}
        />

        {(showTierBadge || showTierGapBadge || hasBudget) && (
          <div className="mt-3 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {showTierBadge && (
                <button
                  type="button"
                  onClick={() => setShowReason((prev) => !prev)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-bold transition-opacity hover:opacity-85 cursor-pointer ${TIER_META[effectiveTier].badgeClass}`}
                >
                  <span>{getTierLabel(effectiveTier, language)}</span>
                  {manualTier !== null && (
                    <span className="text-[10px] font-semibold opacity-75">
                      ({t('手动', 'Manual')})
                    </span>
                  )}
                  <Info className="h-3 w-3 opacity-70" />
                </button>
              )}

              {showTierGapBadge && (
                <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                  {t('缺录取数据 · 暂不分档', 'No admissions data')}
                </span>
              )}

              {hasBudget && (
                <span
                  className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-xs font-semibold ${BUDGET_META[budgetAssessment.fit].badgeClass}`}
                >
                  {budgetLabel}
                </span>
              )}
            </div>

            {hasScores && (
              <div className="rounded-xl bg-slate-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-600">
                <div className="flex items-start justify-between gap-2">
                  <span className="tabular-nums">{rawSummary}</span>
                  {reasons.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowReason((prev) => !prev)}
                      className="shrink-0 font-semibold text-blue-600 hover:underline cursor-pointer"
                    >
                      {showReason ? t('收起', 'Hide') : t('依据', 'Why')}
                    </button>
                  )}
                </div>
                {tierAssessment.dataGap === 'NO_TEST_PERCENTILES' && (
                  <p className="mt-1 text-amber-700">
                    {t(
                      `该校在${cardSourceLabel}中未提供标化分位，分档仅参考官方录取率。`,
                      `Test percentiles were not reported in ${cardSourceLabel}; tier relies on acceptance rate only.`
                    )}
                  </p>
                )}
                {advisory && (
                  <p className="mt-1 flex items-start gap-1 text-amber-800">
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
                    <span>{advisory}</span>
                  </p>
                )}
                {showReason && reasons.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 border-t border-slate-200/80 pt-1.5 text-[11px] text-slate-500">
                    {reasons.map((line, idx) => (
                      <li key={idx}>• {line}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        <dl className="mt-3.5 grid grid-cols-3 gap-2 border-t border-stone-100 pt-3">
          <div className="rounded-xl bg-stone-50/90 px-2.5 py-2">
            <dt className="text-[10.5px] font-medium text-stone-500">{t('官方录取率', 'Accept Rate')}</dt>
            <dd className="mt-0.5 font-mono text-sm font-bold text-stone-900 tabular-nums">
              {acceptStr ?? <span className="font-sans text-xs font-normal text-stone-400">{missingLabel}</span>}
            </dd>
          </div>
          <div className="rounded-xl bg-stone-50/90 px-2.5 py-2">
            <dt className="text-[10.5px] font-medium text-stone-500">{t('州外总费用', 'Est. COA')}</dt>
            <dd className="mt-0.5 font-mono text-sm font-bold text-stone-900 tabular-nums">
              {coaStr ? `${coaStr}/${t('年', 'yr')}` : <span className="font-sans text-xs font-normal text-stone-400">{missingLabel}</span>}
            </dd>
          </div>
          <div className="rounded-xl bg-stone-50/90 px-2.5 py-2">
            <dt className="text-[10.5px] font-medium text-stone-500">{t('6年毕业率', '6-Yr Grad')}</dt>
            <dd className="mt-0.5 font-mono text-sm font-bold text-stone-900 tabular-nums">
              {gradStr ?? <span className="font-sans text-xs font-normal text-stone-400">{missingLabel}</span>}
            </dd>
          </div>
        </dl>

        <div className="mt-3 space-y-2.5">
          <AdmissionsFitRuler
            admissions={uni.admissions}
            background={background}
            language={language}
            compact
          />
          <BudgetComparisonBar
            cost={uni.cost}
            financialAid={uni.financialAid}
            annualBudgetUsd={background.annualBudgetUsd}
            aidPerspective={aidPerspective}
            language={language}
          />
          {!testValue && (
            <div className="text-[11px] text-stone-400">
              {testLabel}: {missingLabel}
            </div>
          )}
          <RankingDivergenceInlinePill divergences={divergences} language={language} />
        </div>
      </div>

      <div className="mt-4 border-t border-slate-100 pt-3">
        <div className="mb-3 flex items-center justify-between text-[11px] text-slate-400">
          <button
            type="button"
            onClick={() => setShowProvenance((prev) => !prev)}
            aria-expanded={showProvenance}
            title={cardAuthority.tooltip}
            className="inline-flex items-center gap-1 transition-colors hover:text-slate-600 cursor-pointer"
          >
            <Database className="h-3 w-3 shrink-0" />
            <span>{cardSourceLabel}</span>
          </button>
          {uni.academics.bachelorMajorCount > 0 && (
            <span className="tabular-nums">
              {t(`${formatCount(uni.academics.bachelorMajorCount)} 个本科专业`, `${formatCount(uni.academics.bachelorMajorCount)} majors`)}
            </span>
          )}
        </div>

        {showProvenance && (
          <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-[10px] leading-relaxed text-slate-600">
            <div className="font-semibold text-slate-700">
              {t('Source: 美国教育部 NCES (IPEDS)', 'Source: U.S. Dept. of Ed. NCES (IPEDS)')}
            </div>
            <div className="mt-0.5 font-mono">
              {uni.unitId ? `UNITID: ${uni.unitId} · ` : ''}Release: {uni.provenance.releaseKey}
            </div>
            {Object.entries(uni.provenance.verificationIds).slice(0, 4).map(([k, v]) => (
              <div key={k} className="truncate font-mono">
                {k}: {v}
              </div>
            ))}
            {uni.financialAid?.aidDataSources?.ipedsSfa && (
              <div className="truncate font-mono">
                aidSfa: {uni.financialAid.aidDataSources.ipedsSfa}
              </div>
            )}
            {uni.financialAid?.aidDataSources?.cdsH && (
              <div className="truncate font-mono">
                aidCds: {uni.financialAid.aidDataSources.cdsH}
              </div>
            )}
            {uni.financialAid?.aidDataSources?.policyAuditId && (
              <div className="truncate font-mono">
                policyAudit: {uni.financialAid.aidDataSources.policyAuditId}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-2">
          <Link
            to={`/university/${uni.universityId}`}
            className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-xs font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
          >
            {t('查看详情', 'View Details')}
          </Link>
          <button
            type="button"
            onClick={onToggleShortlist}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
              shortlisted
                ? 'border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            {shortlisted ? (
              <>
                <BookmarkCheck className="h-3.5 w-3.5" />
                <span>{t('已在选校单', 'Shortlisted')}</span>
              </>
            ) : (
              <>
                <Bookmark className="h-3.5 w-3.5" />
                <span>{t('+ 加入选校单', '+ Shortlist')}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
}
