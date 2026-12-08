/**
 * @intent: Conversational zero-barrier landing entry (/) with vague-parent starter topics, invisible guided discovery split pills, structured criteria extraction, and live DB handoff to /explore (PRD-309, PRD-313).
 * @hard-gate: All match counts and split pill counts come strictly from PostgreSQL IPEDS.
 * @rejected: Never render dense data tables, wizard steppers ("Step 1 of 5"), or external outbound university links on /.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Compass,
  Database,
  GraduationCap,
  HelpCircle,
  Loader2,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { fetchExploreFiltersOnce } from '../components/BackgroundBar';
import { triggerOpenAiDraft } from '../components/AiDraftDrawer';
import DataSourceBadge from '../components/DataSourceBadge';
import type {
  DiscoveryActionPill,
  DiscoveryChatMessage,
  DiscoveryChatRequest,
  DiscoveryChatResponse,
  DiscoveryCriteriaDelta,
  DiscoveryGuidanceStage,
  DiscoveryPillActionPayload,
  DiscoveryPreviewResponse,
  DiscoverySampleSchool,
  ExploreFiltersResponse,
  ExploreSortKey,
  ExtractedExploreCriteria,
  GuidedSplitAxis,
  StudentBackground,
} from '../types/explore';
import { getAltchaHeader } from '../utils/altchaClient';
import { getCip2Label } from '../utils/cipDictionary';
import {
  buildExploreQueryFromCriteria,
  buildPillActionPayload,
  clearDiscoveryChat,
  getGuidedAxisForCriterionKey,
  hasActiveCriteria,
  loadDiscoveryChat,
  removeCriterionKey,
  saveDiscoveryChat,
} from '../utils/discoveryChatStore';
import {
  formatAcceptanceRate,
  formatControlLabel,
  formatOfficialDataSource,
  formatUniversityPrimaryName,
  formatUsd,
  getOfficialDataAuthorityDetails,
  localize,
  localizeZhText,
  type ExploreLanguage,
} from '../utils/exploreDisplay';
import {
  ACCEPT_TIER_OPTIONS,
  ALL_AID_POLICY_OPTIONS,
  CAMPUS_SIZE_OPTIONS,
  formatStateLabel,
  US_CENSUS_REGIONS,
  USN_CATEGORY_OPTIONS,
} from '../utils/exploreFacets';
import { SUBJECT_RANKING_SOURCE_META } from '../utils/rankingEngine';
import { updateBackground } from '../utils/shortlistStore';

interface HomeDiscoveryPageProps {
  language: ExploreLanguage;
}

interface StarterTopic {
  id: string;
  zh: string;
  en: string;
}

const STARTER_TOPICS: ReadonlyArray<StarterTopic> = [
  {
    id: 'budget-value',
    zh: '每年预算大概 40 万人民币左右，怎么挑性价比高的美国大学？',
    en: 'Our budget is around $55k–$60k/yr—how do we find high-value US colleges?',
  },
  {
    id: 'campus-fit-style',
    zh: '孩子不太适应大班放养，公立大校和私立小校该怎么选？',
    en: 'My child thrives with closer mentoring rather than huge lectures—large public vs. small private?',
  },
  {
    id: 'undecided-major-inclination',
    zh: '孩子还没定专业，但理科/商科偏强，先从哪类学校看起？',
    en: 'Undecided on a major, leaning STEM or Business—which types of colleges should we explore first?',
  },
  {
    id: 'selectivity-grad-peace',
    zh: '不想盲目冲刺太卷的名校，有哪些录取友好、毕业率高的好学校？',
    en: 'Looking for less cutthroat admissions with strong graduation rates—where should we start?',
  },
  {
    id: 'blank-slate-icebreaker',
    zh: '我第一次看美本选校完全没头绪，你直接问我第一个最关键的问题吧',
    en: 'Completely new to US college planning—ask me the first key question',
  },
];

function createMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatSortChipLabel(sort: ExploreSortKey, language: ExploreLanguage): string {
  switch (sort) {
    case 'usnews_asc':
      return localize(language, '按 U.S. News 排名', 'Sort: U.S. News Rank');
    case 'qs_asc':
      return localize(language, '按 QS 世界排名', 'Sort: QS World Rank');
    case 'the_asc':
      return localize(language, '按 THE 世界排名', 'Sort: THE World Rank');
    case 'wsj_asc':
      return localize(language, '按 WSJ 排名', 'Sort: WSJ Rank');
    case 'niche_asc':
      return localize(language, '按 Niche 排名', 'Sort: Niche Rank');
    case 'niche_grade_asc':
      return localize(language, '按 Niche 评级', 'Sort: Niche Grade');
    case 'major_rank_asc':
      return localize(language, '按专业排名', 'Sort: Subject Rank');
    case 'accept_asc':
      return localize(language, '按录取率由低到高', 'Sort: Acceptance Low–High');
    case 'accept_desc':
      return localize(language, '按录取率由高到低', 'Sort: Acceptance High–Low');
    case 'coa_asc':
      return localize(language, '按费用由低到高', 'Sort: Est. COA Low–High');
    case 'net_price_asc':
      return localize(language, '按平均净费用由低到高', 'Sort: Avg Net Price Low–High');
    case 'avg_intl_award_desc':
      return localize(language, '按国际生平均资助由高到低', 'Sort: Avg Intl Award High–Low');
    case 'avg_grant_desc':
      return localize(language, '按平均助学金由高到低', 'Sort: Avg Grant High–Low');
    case 'avg_merit_award_desc':
      return localize(language, '按 Merit 奖学金由高到低', 'Sort: Avg Merit Aid High–Low');
    case 'pct_need_met_desc':
      return localize(language, '按需求满足比例由高到低', 'Sort: % Need Met High–Low');
    case 'grad_desc':
      return localize(language, '按 6 年毕业率由高到低', 'Sort: 6-Yr Grad Rate');
    case 'enrollment_desc':
      return localize(language, '按本科规模由大到小', 'Sort: Largest Undergrad');
    default:
      return localize(language, '默认推荐', 'Recommended');
  }
}

interface CriteriaChip {
  key: string;
  label: string;
  kind: 'filter' | 'background' | 'focus';
}

function buildCriteriaChips(
  criteria: ExtractedExploreCriteria,
  language: ExploreLanguage
): CriteriaChip[] {
  const chips: CriteriaChip[] = [];

  if (criteria.cip?.trim()) {
    const cipInfo = getCip2Label(criteria.cip.trim());
    const cipName =
      language === 'en' ? cipInfo.nameEn : localizeZhText(language, cipInfo.nameZh);
    chips.push({
      key: 'cip',
      label: `CIP ${cipInfo.code} · ${cipName}`,
      kind: 'filter',
    });
  }

  if (Array.isArray(criteria.regions) && criteria.regions.length > 0) {
    const labels = criteria.regions
      .map((code) => {
        const meta = US_CENSUS_REGIONS.find((r) => r.code === code);
        return meta ? localize(language, meta.labelZh, meta.labelEn) : code;
      })
      .join(' / ');
    chips.push({
      key: 'regions',
      label: `${localize(language, '区域', 'Region')}: ${labels}`,
      kind: 'filter',
    });
  }

  if (Array.isArray(criteria.states) && criteria.states.length > 0) {
    const labels = criteria.states
      .map((st) => localizeZhText(language, formatStateLabel(st, language)))
      .join(', ');
    chips.push({
      key: 'states',
      label: `${localize(language, '地区', 'States')}: ${labels}`,
      kind: 'filter',
    });
  }

  if (criteria.control === 'PUBLIC' || criteria.control === 'PRIVATE_NONPROFIT') {
    chips.push({
      key: 'control',
      label: formatControlLabel(criteria.control, language),
      kind: 'filter',
    });
  }

  if (Array.isArray(criteria.usnCategories) && criteria.usnCategories.length > 0) {
    const labels = criteria.usnCategories
      .map((cat) => {
        const meta = USN_CATEGORY_OPTIONS.find((o) => o.value === cat);
        return meta ? localize(language, meta.labelZh, meta.labelEn) : cat;
      })
      .join(' / ');
    chips.push({
      key: 'usnCategories',
      label: labels,
      kind: 'filter',
    });
  }

  if (typeof criteria.minCoa === 'number' && Number.isFinite(criteria.minCoa) && criteria.minCoa > 0) {
    const formatted = formatUsd(criteria.minCoa) ?? `$${criteria.minCoa}`;
    chips.push({
      key: 'minCoa',
      label: `${localize(language, '费用', 'COA')} ≥ ${formatted}${localize(language, '/年', '/yr')}`,
      kind: 'filter',
    });
  }

  if (typeof criteria.maxCoa === 'number' && Number.isFinite(criteria.maxCoa) && criteria.maxCoa > 0) {
    const formatted = formatUsd(criteria.maxCoa) ?? `$${criteria.maxCoa}`;
    chips.push({
      key: 'maxCoa',
      label: `${localize(language, '费用', 'COA')} ≤ ${formatted}${localize(language, '/年', '/yr')}`,
      kind: 'filter',
    });
  }

  if (Array.isArray(criteria.acceptTiers) && criteria.acceptTiers.length > 0) {
    const labels = criteria.acceptTiers
      .map((tier) => {
        const meta = ACCEPT_TIER_OPTIONS.find((o) => o.value === tier);
        return meta ? localize(language, meta.labelZh, meta.labelEn) : tier;
      })
      .join(' / ');
    chips.push({
      key: 'acceptTiers',
      label: labels,
      kind: 'filter',
    });
  }

  if (criteria.satMin != null) {
    chips.push({
      key: 'satMin',
      label: `SAT ≥ ${criteria.satMin}`,
      kind: 'filter',
    });
  }

  if (criteria.satMax != null) {
    chips.push({
      key: 'satMax',
      label: `SAT ≤ ${criteria.satMax}`,
      kind: 'filter',
    });
  }

  if (criteria.actMin != null) {
    chips.push({
      key: 'actMin',
      label: `ACT ≥ ${criteria.actMin}`,
      kind: 'filter',
    });
  }

  if (criteria.actMax != null) {
    chips.push({
      key: 'actMax',
      label: `ACT ≤ ${criteria.actMax}`,
      kind: 'filter',
    });
  }

  if (Array.isArray(criteria.sizes) && criteria.sizes.length > 0) {
    const labels = criteria.sizes
      .map((sz) => {
        const meta = CAMPUS_SIZE_OPTIONS.find((o) => o.value === sz);
        return meta ? localize(language, meta.labelZh, meta.labelEn) : sz;
      })
      .join(' / ');
    chips.push({
      key: 'sizes',
      label: labels,
      kind: 'filter',
    });
  }

  if (Array.isArray(criteria.nicheGrades) && criteria.nicheGrades.length > 0) {
    chips.push({
      key: 'nicheGrades',
      label: `Niche ${criteria.nicheGrades.join(' / ')}`,
      kind: 'filter',
    });
  }

  if (typeof criteria.gradRateMin === 'number' && Number.isFinite(criteria.gradRateMin) && criteria.gradRateMin > 0) {
    const pct = Math.round((criteria.gradRateMin <= 1 ? criteria.gradRateMin * 100 : criteria.gradRateMin));
    chips.push({
      key: 'gradRateMin',
      label: localize(language, `6 年毕业率 ≥ ${pct}%`, `6-Yr Grad ≥ ${pct}%`),
      kind: 'filter',
    });
  }

  if (typeof criteria.retentionMin === 'number' && Number.isFinite(criteria.retentionMin) && criteria.retentionMin > 0) {
    const pct = Math.round((criteria.retentionMin <= 1 ? criteria.retentionMin * 100 : criteria.retentionMin));
    chips.push({
      key: 'retentionMin',
      label: localize(language, `大一留存率 ≥ ${pct}%`, `Retention ≥ ${pct}%`),
      kind: 'filter',
    });
  }

  if (typeof criteria.rankMax === 'number' && Number.isFinite(criteria.rankMax) && criteria.rankMax > 0) {
    chips.push({
      key: 'rankMax',
      label: localize(language, `榜单 Top ${criteria.rankMax}`, `Top ${criteria.rankMax}`),
      kind: 'filter',
    });
  }

  if (criteria.onlyRanked === true) {
    chips.push({
      key: 'onlyRanked',
      label: localize(language, '仅看有排名院校', 'Ranked Only'),
      kind: 'filter',
    });
  }

  if (Array.isArray(criteria.aidPolicies) && criteria.aidPolicies.length > 0) {
    const labels = criteria.aidPolicies
      .map((pol) => {
        const meta = ALL_AID_POLICY_OPTIONS.find((o) => o.value === pol);
        return meta ? localize(language, meta.labelZh, meta.labelEn) : pol;
      })
      .join(' / ');
    chips.push({
      key: 'aidPolicies',
      label: labels,
      kind: 'filter',
    });
  }

  if (criteria.meritAid === true) {
    chips.push({
      key: 'meritAid',
      label: localize(language, '提供 Merit 奖学金', 'Offers Merit Aid'),
      kind: 'filter',
    });
  }

  if (typeof criteria.minNetPrice === 'number' && Number.isFinite(criteria.minNetPrice) && criteria.minNetPrice > 0) {
    const formatted = formatUsd(criteria.minNetPrice) ?? `$${criteria.minNetPrice}`;
    chips.push({
      key: 'minNetPrice',
      label: `${localize(language, '净费用', 'Net Price')} ≥ ${formatted}`,
      kind: 'filter',
    });
  }

  if (typeof criteria.maxNetPrice === 'number' && Number.isFinite(criteria.maxNetPrice) && criteria.maxNetPrice > 0) {
    const formatted = formatUsd(criteria.maxNetPrice) ?? `$${criteria.maxNetPrice}`;
    chips.push({
      key: 'maxNetPrice',
      label: `${localize(language, '净费用', 'Net Price')} ≤ ${formatted}`,
      kind: 'filter',
    });
  }

  if (typeof criteria.minAvgAid === 'number' && Number.isFinite(criteria.minAvgAid) && criteria.minAvgAid > 0) {
    const formatted = formatUsd(criteria.minAvgAid) ?? `$${criteria.minAvgAid}`;
    const aidLabel =
      criteria.aidPerspective === 'domestic'
        ? localize(language, '平均助学金', 'Avg Grant')
        : localize(language, '平均资助', 'Avg Aid');
    chips.push({
      key: 'minAvgAid',
      label: `${aidLabel} ≥ ${formatted}`,
      kind: 'filter',
    });
  }

  if (criteria.majorRankingSource) {
    const meta = SUBJECT_RANKING_SOURCE_META[criteria.majorRankingSource];
    if (meta) {
      chips.push({
        key: 'majorRankingSource',
        label:
          language === 'en' ? meta.shortLabelEn : localizeZhText(language, meta.shortLabelZh),
        kind: 'filter',
      });
    }
  }

  if (Array.isArray(criteria.princetonTopics) && criteria.princetonTopics.length > 0) {
    chips.push({
      key: 'princetonTopics',
      label: localize(
        language,
        `普林斯顿评论特色榜 (${criteria.princetonTopics.length})`,
        `Princeton Review (${criteria.princetonTopics.length})`
      ),
      kind: 'filter',
    });
  }

  if (criteria.q?.trim()) {
    chips.push({
      key: 'q',
      label: `${localize(language, '校名', 'Keyword')}: ${criteria.q.trim()}`,
      kind: 'filter',
    });
  }

  if (criteria.sort && criteria.sort !== 'default') {
    chips.push({
      key: 'sort',
      label: formatSortChipLabel(criteria.sort, language),
      kind: 'filter',
    });
  }

  if (criteria.sortBy?.trim()) {
    chips.push({
      key: 'sortBy',
      label: localize(language, '多级自定义排序', 'Multi-level Sort'),
      kind: 'filter',
    });
  }

  if (criteria.background?.sat != null) {
    chips.push({
      key: 'sat',
      label: `SAT ${criteria.background.sat}`,
      kind: 'background',
    });
  }

  if (criteria.background?.act != null) {
    chips.push({
      key: 'act',
      label: `ACT ${criteria.background.act}`,
      kind: 'background',
    });
  }

  if (criteria.background?.annualBudgetUsd != null) {
    const formatted = formatUsd(criteria.background.annualBudgetUsd) ?? `$${criteria.background.annualBudgetUsd}`;
    chips.push({
      key: 'annualBudgetUsd',
      label: `${localize(language, '预算', 'Budget')} ${formatted}${localize(language, '/年', '/yr')}`,
      kind: 'background',
    });
  }

  if (Array.isArray(criteria.focusNotes) && criteria.focusNotes.length > 0) {
    for (const note of criteria.focusNotes) {
      const trimmed = note.trim();
      if (!trimmed) continue;
      chips.push({
        key: `focusNote:${trimmed}`,
        label: localizeZhText(language, trimmed),
        kind: 'focus',
      });
    }
  }

  return chips;
}

function formatDeltaMatchSummary(
  delta: DiscoveryCriteriaDelta,
  language: ExploreLanguage
): string {
  const current = delta.currentMatchCount.toLocaleString('en-US');
  if (
    delta.previousMatchCount != null &&
    delta.previousMatchCount !== delta.currentMatchCount
  ) {
    const previous = delta.previousMatchCount.toLocaleString('en-US');
    return localize(
      language,
      `命中：${previous} → ${current} 所`,
      `Matches: ${previous} → ${current}`
    );
  }
  return localize(language, `当前命中：${current} 所`, `Current matches: ${current}`);
}

function hasEmbeddedPillCount(label: string, count: number): boolean {
  const rounded = Math.round(count);
  const raw = String(rounded);
  const formatted = rounded.toLocaleString('en-US').replace(/,/g, ',?');
  const withUnit = new RegExp(
    `(?:^|[\\s·(（~约])(?:约|恢复|~)?\\s*(?:${formatted}|${raw})\\s*(?:所|schools?\\b|matches\\b)`,
    'i'
  );
  if (withUnit.test(label)) return true;
  const trailingCount = new RegExp(`·\\s*~?\\s*(?:${formatted}|${raw})\\s*$`);
  return trailingCount.test(label);
}

export default function HomeDiscoveryPage({ language }: HomeDiscoveryPageProps) {
  const navigate = useNavigate();
  const t = (zh: string, en: string) => localize(language, zh, en);

  const initialState = useMemo(() => loadDiscoveryChat(), []);
  const [messages, setMessages] = useState<DiscoveryChatMessage[]>(initialState.messages);
  const [criteria, setCriteria] = useState<ExtractedExploreCriteria>(initialState.criteria);
  const [matchCount, setMatchCount] = useState<number | null>(initialState.matchCount);
  const [sampleSchools, setSampleSchools] = useState<DiscoverySampleSchool[]>(
    initialState.sampleSchools
  );
  const [skippedAxes, setSkippedAxes] = useState<GuidedSplitAxis[]>(
    initialState.skippedAxes ?? []
  );
  const [activeSplitAxis, setActiveSplitAxis] = useState<GuidedSplitAxis | null>(
    initialState.activeSplitAxis ?? null
  );
  const [effectiveSplitTurns, setEffectiveSplitTurns] = useState<number>(
    initialState.effectiveSplitTurns ?? 0
  );
  const [guidanceStage, setGuidanceStage] = useState<DiscoveryGuidanceStage | null>(
    initialState.guidanceStage ?? null
  );
  const [readyToExplore, setReadyToExplore] = useState<boolean>(
    initialState.guidanceStage === 'converged'
  );

  const [inputValue, setInputValue] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [isCardHighlighted, setIsCardHighlighted] = useState(false);
  const [isCriteriaCollapsed, setIsCriteriaCollapsed] = useState(false);
  const [filters, setFilters] = useState<ExploreFiltersResponse | null>(null);

  const chatAbortRef = useRef<AbortController | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const lastRequestPillActionRef = useRef<DiscoveryPillActionPayload | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let active = true;
    fetchExploreFiltersOnce().then((data) => {
      if (active && data) setFilters(data);
    });
    return () => {
      active = false;
    };
  }, []);

  const catalogAcademicYear = filters?.summary.dataProvenance?.academicYearLabel ?? null;
  const compactSourceLabel = formatOfficialDataSource(language, catalogAcademicYear, 'compact');
  const standardSourceLabel = formatOfficialDataSource(language, catalogAcademicYear, 'standard');
  const authorityDetails = getOfficialDataAuthorityDetails(language, catalogAcademicYear);
  const totalCatalogText =
    filters?.summary.totalUniversities != null
      ? filters.summary.totalUniversities.toLocaleString('en-US')
      : null;

  useEffect(() => {
    if (messages.length === 0 && !hasActiveCriteria(criteria) && skippedAxes.length === 0) {
      clearDiscoveryChat();
      return;
    }
    saveDiscoveryChat({
      messages,
      criteria,
      matchCount,
      sampleSchools,
      skippedAxes,
      activeSplitAxis,
      effectiveSplitTurns,
      guidanceStage,
    });
  }, [
    messages,
    criteria,
    matchCount,
    sampleSchools,
    skippedAxes,
    activeSplitAxis,
    effectiveSplitTurns,
    guidanceStage,
  ]);

  useEffect(() => {
    return () => {
      chatAbortRef.current?.abort();
      previewAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (lastUpdatedAt == null) return;
    setIsCardHighlighted(true);
    const timer = window.setTimeout(() => {
      setIsCardHighlighted(false);
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [lastUpdatedAt]);

  useEffect(() => {
    if (messages.length === 0) return;
    const frameId = window.requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [messages.length, isSending, lastUpdatedAt]);

  const criteriaChips = useMemo(() => buildCriteriaChips(criteria, language), [criteria, language]);
  const hasAssistantReply = useMemo(
    () => messages.some((msg) => msg.role === 'assistant'),
    [messages]
  );
  const showCriteriaDock = hasAssistantReply || hasActiveCriteria(criteria);

  const latestAssistantIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'assistant') return i;
    }
    return -1;
  }, [messages]);

  const requestChatReply = async (
    conversation: DiscoveryChatMessage[],
    currentCriteria: ExtractedExploreCriteria,
    previousMatchCount: number | null,
    pillAction: DiscoveryPillActionPayload | null = null
  ) => {
    chatAbortRef.current?.abort();
    const controller = new AbortController();
    chatAbortRef.current = controller;
    lastRequestPillActionRef.current = pillAction;

    setIsSending(true);
    setChatError(null);

    const payload: DiscoveryChatRequest = {
      messages: conversation.map((msg) => ({
        role: msg.role,
        content: msg.content,
      })),
      currentCriteria,
      previousMatchCount,
      language,
      surface: 'home',
      skippedAxes,
      activeSplitAxis,
      effectiveSplitTurns,
      ...(pillAction ? { pillAction } : {}),
    };

    try {
      const altchaHeaders = await getAltchaHeader(controller.signal);
      if (controller.signal.aborted) return;

      const response = await fetch('/api/explore/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...altchaHeaders,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = (await response.json()) as DiscoveryChatResponse;
      if (controller.signal.aborted) return;

      const assistantMsg: DiscoveryChatMessage = {
        id: createMessageId(),
        role: 'assistant',
        content: data.reply,
        createdAt: new Date().toISOString(),
        suggestedReplies: Array.isArray(data.suggestedReplies) ? data.suggestedReplies : [],
        ...(Array.isArray(data.actionPills) && data.actionPills.length > 0
          ? { actionPills: data.actionPills }
          : {}),
        mode: data.mode,
        model: data.model ?? null,
        criteriaDelta: data.criteriaDelta ?? null,
      };

      const nextMatchCount = typeof data.matchCount === 'number' ? data.matchCount : null;
      const nextGuidanceStage: DiscoveryGuidanceStage =
        data.guidanceStage ??
        (nextMatchCount === 0
          ? 'zero_match'
          : data.readyToExplore
            ? 'converged'
            : 'exploring');

      lastRequestPillActionRef.current = null;
      setMessages((prev) => [...prev, assistantMsg]);
      setCriteria(data.extractedCriteria ?? {});
      setMatchCount(nextMatchCount);
      setSampleSchools(Array.isArray(data.sampleSchools) ? data.sampleSchools : []);
      if (Array.isArray(data.skippedAxes)) {
        setSkippedAxes(data.skippedAxes);
      }
      if (data.activeSplitAxis !== undefined) {
        setActiveSplitAxis(data.activeSplitAxis);
      }
      if (typeof data.effectiveSplitTurns === 'number' && Number.isFinite(data.effectiveSplitTurns)) {
        setEffectiveSplitTurns(data.effectiveSplitTurns);
      }
      setGuidanceStage(nextGuidanceStage);
      setReadyToExplore(Boolean(data.readyToExplore));
      setLastUpdatedAt(Date.now());
    } catch (err) {
      if (controller.signal.aborted) return;
      const message =
        err instanceof Error && err.message
          ? err.message
          : t('请求超时或服务暂不可用', 'Request timed out or service unavailable');
      setChatError(
        t(
          `对话暂时中断（${message}），你可以重试，或直接进入院校数据表筛选。`,
          `Conversation interrupted (${message}). You can retry or jump straight into the schools table.`
        )
      );
    } finally {
      if (!controller.signal.aborted) {
        setIsSending(false);
      }
    }
  };

  const handleSendMessage = (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isSending) return;

    const userMsg: DiscoveryChatMessage = {
      id: createMessageId(),
      role: 'user',
      content: trimmed,
      createdAt: new Date().toISOString(),
    };

    const nextConversation = [...messages, userMsg];
    setMessages(nextConversation);
    setInputValue('');
    void requestChatReply(nextConversation, criteria, matchCount, null);
  };

  const handleActionPillClick = (pill: DiscoveryActionPill) => {
    if (isSending) return;
    if (pill.navigateToExplore) {
      handleHandoffToExplore();
      return;
    }

    const displayLabel = localizeZhText(language, pill.label).trim();
    if (!displayLabel) return;

    const userMsg: DiscoveryChatMessage = {
      id: createMessageId(),
      role: 'user',
      content: displayLabel,
      createdAt: new Date().toISOString(),
    };

    const nextConversation = [...messages, userMsg];
    setMessages(nextConversation);
    setInputValue('');
    void requestChatReply(
      nextConversation,
      criteria,
      matchCount,
      buildPillActionPayload(pill)
    );
  };

  const handleRetryLast = () => {
    if (isSending || messages.length === 0) return;
    if (messages[messages.length - 1].role === 'user') {
      void requestChatReply(
        messages,
        criteria,
        matchCount,
        lastRequestPillActionRef.current
      );
    }
  };

  const handleRemoveCriterion = async (key: string) => {
    const nextCriteria = removeCriterionKey(criteria, key);
    setCriteria(nextCriteria);

    const removedAxis = getGuidedAxisForCriterionKey(key);
    if (removedAxis) {
      setSkippedAxes((prev) => prev.filter((axis) => axis !== removedAxis));
      setActiveSplitAxis(null);
    }

    if (key.startsWith('focusNote:')) {
      return;
    }

    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    setIsPreviewLoading(true);

    try {
      const response = await fetch('/api/explore/chat/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ criteria: nextCriteria }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = (await response.json()) as DiscoveryPreviewResponse;
      if (controller.signal.aborted) return;

      const nextCount = typeof data.matchCount === 'number' ? data.matchCount : null;
      setMatchCount(nextCount);
      setSampleSchools(Array.isArray(data.sampleSchools) ? data.sampleSchools : []);
      if (nextCount === 0) {
        setGuidanceStage('zero_match');
        setReadyToExplore(false);
      } else if (nextCount != null && nextCount > 50 && !hasActiveCriteria(nextCriteria)) {
        setGuidanceStage('exploring');
        setReadyToExplore(false);
      } else if (nextCount != null && nextCount <= 50) {
        setGuidanceStage('converged');
        setReadyToExplore(true);
      }
    } catch {
      // Keep UI responsive if preview refresh fails
    } finally {
      if (!controller.signal.aborted) {
        setIsPreviewLoading(false);
      }
    }
  };

  const handleHandoffToExplore = () => {
    if (criteria.background) {
      const bgPatch: Partial<StudentBackground> = {};
      if (criteria.background.sat != null) {
        bgPatch.sat = criteria.background.sat;
      }
      if (criteria.background.act != null) {
        bgPatch.act = criteria.background.act;
      }
      if (criteria.background.annualBudgetUsd != null) {
        bgPatch.annualBudgetUsd = criteria.background.annualBudgetUsd;
      }
      if (Object.keys(bgPatch).length > 0) {
        updateBackground(bgPatch);
      }
    }

    const queryString = buildExploreQueryFromCriteria(criteria, true);
    navigate(queryString ? `/explore?${queryString}` : '/explore?from=chat');
  };

  const handleNewChat = () => {
    chatAbortRef.current?.abort();
    previewAbortRef.current?.abort();
    lastRequestPillActionRef.current = null;
    clearDiscoveryChat();
    setMessages([]);
    setCriteria({});
    setMatchCount(null);
    setSampleSchools([]);
    setSkippedAxes([]);
    setActiveSplitAxis(null);
    setEffectiveSplitTurns(0);
    setGuidanceStage(null);
    setReadyToExplore(false);
    setInputValue('');
    setChatError(null);
    setIsSending(false);
    setIsPreviewLoading(false);
    setLastUpdatedAt(null);
    setIsCardHighlighted(false);
    setIsCriteriaCollapsed(false);
    window.setTimeout(() => {
      composerRef.current?.focus();
    }, 0);
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      e.preventDefault();
      handleSendMessage(inputValue);
    }
  };

  const canSubmit = Boolean(inputValue.trim()) && !isSending;
  const isConverged =
    (guidanceStage === 'converged' || readyToExplore) &&
    matchCount != null &&
    matchCount > 0;

  if (messages.length === 0) {
    return (
      <div className="mx-auto flex min-h-[calc(100vh-4.5rem)] max-w-3xl flex-col justify-center px-4 py-10 sm:px-6">
        <div className="text-center">
          <DataSourceBadge
            variant="hero"
            align="center"
            language={language}
            academicYear={catalogAcademicYear}
            suffixText={
              totalCatalogText != null
                ? t(
                    `${totalCatalogText} 所美国四年制本科`,
                    `${totalCatalogText} Verified US 4-Yr Colleges`
                  )
                : t('美国四年制本科', 'Verified US 4-Yr Colleges')
            }
          />

          <h1 className="font-editorial mt-5 text-3xl font-bold tracking-tight text-stone-900 sm:text-4xl">
            {t('先聊聊想法，再看真实学校', 'Start with a conversation, then explore verified schools')}
          </h1>

          <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-slate-500 sm:text-base">
            {t(
              '不用先填背景表。说说大概方向、预算或顾虑，聊清楚后一键切入真实选校数据表。',
              'No intake form required. Share your rough direction, budget, or questions, then switch straight into verified school data.'
            )}
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendMessage(inputValue);
          }}
          className="mt-8 rounded-3xl border border-slate-200/90 bg-white p-3 shadow-sm transition-all focus-within:border-blue-500 focus-within:ring-4 focus-within:ring-blue-500/10 sm:p-4"
        >
          <textarea
            ref={composerRef}
            rows={3}
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder={t(
              '例如：每年预算大概 40 万左右、孩子内向怕大班放养，或者直接说“完全没头绪，先问我第一个问题”...',
              'e.g. Budget around $60k/yr, prefers smaller classes, undecided major—or just say "Ask me the first key question"...'
            )}
            aria-label={t('输入你的选校想法或问题', 'Share your college planning thoughts or questions')}
            className="w-full resize-none bg-transparent px-1.5 py-1 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none sm:text-base"
          />

          <div className="mt-2 flex items-center justify-between gap-3 border-t border-slate-100 pt-2.5">
            <span className="text-[11px] font-medium text-slate-400 sm:text-xs">
              {t(
                '免登录 · 开放式问答 · 具体数据全部对接官方库',
                'No login · Open Q&A · All school metrics verified by official data'
              )}
            </span>

            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-600 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 cursor-pointer"
            >
              <span>{t('开始聊', 'Send')}</span>
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
          </div>
        </form>

        <div className="mt-6">
          <div className="mb-2.5 flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-400">
            <Sparkles className="h-3.5 w-3.5 text-blue-500" />
            <span>{t('不知道从哪说起？点一个常见话题直接开始', 'Not sure where to start? Pick a common topic')}</span>
          </div>

          <div className="flex flex-wrap justify-center gap-2">
            {STARTER_TOPICS.map((topic) => {
              const promptText = t(topic.zh, topic.en);
              return (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => handleSendMessage(promptText)}
                  className="rounded-2xl border border-slate-200/90 bg-white px-3.5 py-2 text-left text-xs leading-snug font-medium text-slate-700 shadow-2xs transition-all hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-800 cursor-pointer sm:text-[13px]"
                >
                  {promptText}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-500 sm:text-sm">
          <span>{t('已经知道目标学校？', 'Already know your target schools?')}</span>
          <Link
            to="/explore"
            className="inline-flex items-center gap-1 font-semibold text-blue-600 transition-colors hover:text-blue-800"
          >
            <span>
              {totalCatalogText != null
                ? t(
                    `直接进入院校数据表 (${totalCatalogText} 所)`,
                    `Go straight to Schools Table (${totalCatalogText})`
                  )
                : t('直接进入院校数据表', 'Go straight to Schools Table')}
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-3xl flex-col px-4 sm:px-6">
      <div className="sticky top-16 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/90 py-3 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <span className="inline-flex h-2 w-2 rounded-full bg-blue-600" />
          <span className="text-xs font-bold text-slate-800 sm:text-sm">
            {t('对话找方向', 'Discovery Conversation')}
          </span>
          <span className="hidden text-xs text-slate-300 sm:inline">·</span>
          <div className="hidden sm:inline-flex">
            <DataSourceBadge
              variant="inline"
              align="left"
              language={language}
              academicYear={catalogAcademicYear}
              suffixText={t('实时核对', 'Live Verified')}
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/explore"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
          >
            <Compass className="h-3.5 w-3.5 text-blue-600" />
            <span>{t('直接进数据表', 'Schools Table')}</span>
          </Link>

          <button
            type="button"
            onClick={handleNewChat}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t('开启新对话', 'New Chat')}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-5 pt-6 pb-8">
        {messages.map((msg, index) => {
          if (msg.role === 'user') {
            return (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-slate-900 px-4 py-3 text-sm leading-relaxed text-white shadow-xs whitespace-pre-line">
                  {msg.content}
                </div>
              </div>
            );
          }

          const isLatestAssistant = index === latestAssistantIndex;
          const actionPills = msg.actionPills ?? [];
          const replies = msg.suggestedReplies ?? [];
          const delta = msg.criteriaDelta ?? null;
          const hasDeltaChanges =
            delta != null &&
            (delta.added.length > 0 || delta.updated.length > 0 || delta.removed.length > 0);

          return (
            <div key={msg.id} className="space-y-2.5">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 text-blue-600">
                  <GraduationCap className="h-4 w-4" />
                </div>

                <div className="min-w-0 flex-1 rounded-2xl rounded-tl-sm border border-slate-200/90 bg-white px-4 py-3.5 shadow-xs sm:px-5 sm:py-4">
                  <div className="text-sm leading-7 text-slate-800 whitespace-pre-line">
                    {localizeZhText(language, msg.content)}
                  </div>

                  {delta && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/85 px-3 py-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {delta.added.map((item) => (
                          <span
                            key={`add:${item}`}
                            className="inline-flex items-center rounded-full border border-blue-200/80 bg-blue-50 px-2 py-0.5 font-medium text-blue-700"
                          >
                            + {localizeZhText(language, item)}
                          </span>
                        ))}
                        {delta.updated.map((item) => (
                          <span
                            key={`upd:${item}`}
                            className="inline-flex items-center rounded-full border border-indigo-200/80 bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700"
                          >
                            ↻ {localizeZhText(language, item)}
                          </span>
                        ))}
                        {delta.removed.map((item) => (
                          <span
                            key={`rem:${item}`}
                            className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 font-medium text-slate-600"
                          >
                            − {localizeZhText(language, item)}
                          </span>
                        ))}
                        {!hasDeltaChanges && (
                          <span className="font-medium text-slate-500">
                            {t('本轮沿用当前筛选条件', 'Keeping current filter criteria')}
                          </span>
                        )}
                      </div>

                      <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-slate-700 tabular-nums">
                        <Database className="h-3 w-3 text-blue-600" />
                        <span>{formatDeltaMatchSummary(delta, language)}</span>
                      </span>
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-400">
                    <span>
                      {t(
                        '具体录取率与费用以官方数据库为准',
                        'Exact admission rates & costs come from our official database'
                      )}
                    </span>
                    {msg.mode === 'guided' && (
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium text-slate-500">
                        {t('规则引导模式', 'Guided mode')}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {isLatestAssistant && !isSending && actionPills.length > 0 && (
                <div
                  className="flex flex-wrap items-center gap-2 pl-11"
                  role="group"
                  aria-label={t('可选决策与快捷回复', 'Guided discovery choices')}
                >
                  {actionPills.map((pill) => {
                    const pillLabel = localizeZhText(language, pill.label);
                    const showBadge =
                      pill.count != null &&
                      Number.isFinite(pill.count) &&
                      !hasEmbeddedPillCount(pillLabel, pill.count);
                    const countText =
                      pill.count != null && Number.isFinite(pill.count)
                        ? language === 'en'
                          ? Math.round(pill.count).toLocaleString('en-US')
                          : `${Math.round(pill.count).toLocaleString('en-US')} 所`
                        : null;

                    if (pill.kind === 'skip') {
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => handleActionPillClick(pill)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-slate-300/90 bg-slate-50/75 px-3 py-1.5 text-left text-xs font-medium text-slate-500 transition-colors hover:border-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-1 cursor-pointer"
                        >
                          <span>{pillLabel}</span>
                        </button>
                      );
                    }

                    if (pill.kind === 'explain') {
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => handleActionPillClick(pill)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/90 bg-indigo-50/65 px-3 py-1.5 text-left text-xs font-medium text-indigo-700 transition-colors hover:border-indigo-300 hover:bg-indigo-100/75 hover:text-indigo-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1 cursor-pointer"
                        >
                          <HelpCircle className="h-3.5 w-3.5 shrink-0 text-indigo-500" aria-hidden="true" />
                          <span>{pillLabel}</span>
                        </button>
                      );
                    }

                    if (pill.kind === 'relax') {
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => handleActionPillClick(pill)}
                          className="inline-flex items-center gap-2 rounded-2xl border border-amber-300/90 bg-amber-50/85 px-3.5 py-2 text-left text-xs font-semibold text-amber-900 shadow-2xs transition-colors hover:border-amber-400 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1 cursor-pointer sm:text-[13px]"
                        >
                          <span>{pillLabel}</span>
                          {showBadge && countText && (
                            <span className="shrink-0 rounded-full bg-amber-200/75 px-2 py-0.5 text-[11px] font-semibold text-amber-950 tabular-nums">
                              {countText}
                            </span>
                          )}
                        </button>
                      );
                    }

                    if (pill.kind === 'action' && pill.navigateToExplore) {
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => handleActionPillClick(pill)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-blue-600 bg-blue-600 px-3.5 py-1.5 text-left text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-1 cursor-pointer sm:text-[13px]"
                        >
                          <span>{pillLabel}</span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        </button>
                      );
                    }

                    const isSplitStyle = pill.kind === 'split' || pill.kind === 'proxy_split';
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => handleActionPillClick(pill)}
                        className={`inline-flex items-center gap-2 rounded-2xl border px-3.5 py-2 text-left text-xs shadow-2xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 cursor-pointer sm:text-[13px] ${
                          isSplitStyle
                            ? 'border-blue-200/90 bg-white font-semibold text-slate-800 hover:border-blue-400 hover:bg-blue-50/75 hover:text-blue-900'
                            : 'border-slate-200/90 bg-white font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-800'
                        }`}
                      >
                        <span>{pillLabel}</span>
                        {showBadge && countText && (
                          <span className="shrink-0 rounded-full border border-blue-100 bg-blue-50/90 px-2 py-0.5 text-[11px] font-semibold text-blue-700 tabular-nums">
                            {countText}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {isLatestAssistant && !isSending && actionPills.length === 0 && replies.length > 0 && (
                <div className="flex flex-wrap gap-2 pl-11">
                  {replies.map((reply) => {
                    const localizedReply = localizeZhText(language, reply);
                    return (
                      <button
                        key={reply}
                        type="button"
                        onClick={() => handleSendMessage(localizedReply)}
                        className="rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 cursor-pointer"
                      >
                        {localizedReply}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {isSending && (
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-blue-100 bg-blue-50 text-blue-600">
              <Sparkles className="h-4 w-4 animate-pulse" />
            </div>

            <div className="flex-1 rounded-2xl rounded-tl-sm border border-slate-200/90 bg-white px-5 py-4 shadow-xs">
              <div className="flex items-center gap-2.5 text-sm font-medium text-slate-600">
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                <span>
                  {totalCatalogText != null
                    ? t(
                        `正在整理选校思路并核对 ${totalCatalogText} 所美国本科官方数据...`,
                        `Organizing recommendations and verifying against ${totalCatalogText} US colleges...`
                      )
                    : t(
                        '正在整理选校思路并核对美国本科官方数据...',
                        'Organizing recommendations and verifying against US colleges...'
                      )}
                </span>
              </div>
              <div className="mt-3 space-y-2">
                <div className="h-2.5 w-3/4 animate-pulse rounded-full bg-slate-100" />
                <div className="h-2.5 w-1/2 animate-pulse rounded-full bg-slate-100" />
              </div>
            </div>
          </div>
        )}

        {chatError && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>{chatError}</span>
            </div>
            {messages[messages.length - 1]?.role === 'user' && (
              <button
                type="button"
                onClick={handleRetryLast}
                className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-semibold text-amber-900 transition-colors hover:bg-amber-100 cursor-pointer"
              >
                {t('重试', 'Retry')}
              </button>
            )}
          </div>
        )}

        <div ref={bottomRef} className="h-2 scroll-mb-6" />
      </div>

      <div className="sticky bottom-0 z-20 bg-gradient-to-t from-slate-50 via-slate-50 to-slate-50/90 pt-2 pb-4">
        {showCriteriaDock && (
          <section
            aria-label={t('已从对话提炼的选校条件', 'Extracted explore criteria')}
            className={`mb-3 rounded-2xl border p-3.5 transition-all duration-300 sm:p-4 ${
              isCardHighlighted
                ? 'border-blue-300 bg-blue-50/30 shadow-sm ring-2 ring-blue-400/50'
                : isConverged
                  ? 'border-blue-300/90 bg-gradient-to-b from-white to-blue-50/35 shadow-md'
                  : 'border-slate-200/90 bg-white shadow-sm'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-slate-800">
                <Sparkles className="h-3.5 w-3.5 text-blue-600" />
                <span>{t('已从对话提炼的选校条件', 'Criteria Extracted from Chat')}</span>
                {lastUpdatedAt != null && !isSending && (
                  <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-100/80 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                    {t('本轮已更新', 'Updated')}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  title={authorityDetails.tooltip}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600 tabular-nums"
                >
                  {isPreviewLoading ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin text-blue-600" />
                      <span>{t('核对数据库中...', 'Checking database...')}</span>
                    </>
                  ) : matchCount != null ? (
                    <>
                      <Database className="h-3 w-3 text-blue-600" />
                      <span>
                        {t(
                          `数据库实测命中 ${matchCount.toLocaleString('en-US')} 所 · ${compactSourceLabel}`,
                          `${matchCount.toLocaleString('en-US')} verified matches · ${compactSourceLabel}`
                        )}
                      </span>
                    </>
                  ) : (
                    <span>{compactSourceLabel}</span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setIsCriteriaCollapsed((prev) => !prev)}
                  aria-expanded={!isCriteriaCollapsed}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
                >
                  <span>
                    {isCriteriaCollapsed
                      ? t('展开详情', 'Expand')
                      : t('收起详情', 'Collapse')}
                  </span>
                  {isCriteriaCollapsed ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronUp className="h-3 w-3" />
                  )}
                </button>
              </div>
            </div>

            {!isCriteriaCollapsed && (
              <>
                {criteriaChips.length > 0 ? (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {criteriaChips.map((chip) => (
                      <span
                        key={chip.key}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${
                          chip.kind === 'background'
                            ? 'border-indigo-200 bg-indigo-50/70 text-indigo-800'
                            : chip.kind === 'focus'
                              ? 'border-amber-200 bg-amber-50/80 text-amber-900'
                              : 'border-blue-200 bg-blue-50/70 text-blue-800'
                        }`}
                      >
                        <span>{chip.label}</span>
                        <button
                          type="button"
                          onClick={() => void handleRemoveCriterion(chip.key)}
                          aria-label={t(`移除条件 ${chip.label}`, `Remove ${chip.label}`)}
                          className="rounded-full p-0.5 transition-colors hover:bg-black/10 cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">
                    {t(
                      '继续聊聊专业方向、地区、预算或标化，系统会自动在这里整理筛选条件；你也可以随时直接进入全部院校库。',
                      'Keep sharing your major, location, budget, or test scores to refine filters here—or open the full table anytime.'
                    )}
                  </p>
                )}

                {criteria.nonUsRegionsMentioned && criteria.nonUsRegionsMentioned.length > 0 && (
                  <p className="mt-2.5 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-1.5 text-[11px] leading-relaxed text-amber-800">
                    {totalCatalogText != null
                      ? t(
                          `提示：目前美国本科（${totalCatalogText} 所，${standardSourceLabel}）已上线；你提到的 ${criteria.nonUsRegionsMentioned.join(' / ')} 以及英/港/新/澳/加等地区权威数据正在 Phase 2 接入中。`,
                          `Note: US undergrad (${totalCatalogText} verified colleges, ${standardSourceLabel}) is live now; UK, HK, SG, AU, CA (${criteria.nonUsRegionsMentioned.join(', ')}) are planned for Phase 2.`
                        )
                      : t(
                          `提示：目前美国本科（${standardSourceLabel}）已上线；你提到的 ${criteria.nonUsRegionsMentioned.join(' / ')} 以及英/港/新/澳/加等地区权威数据正在 Phase 2 接入中。`,
                          `Note: US undergrad (${standardSourceLabel}) is live now; UK, HK, SG, AU, CA (${criteria.nonUsRegionsMentioned.join(', ')}) are planned for Phase 2.`
                        )}
                  </p>
                )}

                {sampleSchools.length > 0 && (
                  <div className="mt-3">
                    <div className="mb-1.5 text-[11px] font-medium text-slate-400">
                      {t(`当前条件代表院校（${compactSourceLabel}）`, `Top matching schools (${compactSourceLabel})`)}
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {sampleSchools.slice(0, 3).map((school) => {
                        const acceptText =
                          formatAcceptanceRate(school.acceptanceRate) ?? t('暂无', 'N/A');
                        const formattedCoa = formatUsd(school.estimatedOutOfStateCoa);
                        const coaText = formattedCoa
                          ? `${formattedCoa}${t('/年', '/yr')}`
                          : t('暂无', 'N/A');
                        const metaParts = [
                          school.state ?? null,
                          school.controlType
                            ? formatControlLabel(school.controlType, language)
                            : null,
                        ].filter(Boolean);

                        return (
                          <Link
                            key={school.universityId}
                            to={`/university/${school.universityId}`}
                            className="group flex flex-col justify-between rounded-xl border border-slate-200/90 bg-slate-50/70 px-3 py-2 transition-colors hover:border-blue-300 hover:bg-blue-50/50"
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <span className="truncate text-xs font-semibold text-slate-800 group-hover:text-blue-700">
                                {formatUniversityPrimaryName(school, language)}
                              </span>
                              {school.rankingUsNews != null && (
                                <span className="shrink-0 rounded-md bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 ring-1 ring-slate-200/80 tabular-nums">
                                  #{school.rankingUsNews}
                                </span>
                              )}
                            </div>

                            {metaParts.length > 0 && (
                              <div className="mt-0.5 text-[10px] text-slate-400">
                                {metaParts.join(' · ')}
                              </div>
                            )}

                            <div className="mt-1.5 text-[11px] font-medium text-slate-600 tabular-nums">
                              {t('录取率', 'Accept')} {acceptText} · {t('总费', 'COA')} {coaText}
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              {isCriteriaCollapsed ? (
                <span className="text-xs text-slate-500">
                  {criteriaChips.length > 0
                    ? t(
                        `已提炼 ${criteriaChips.length} 项偏好条件`,
                        `${criteriaChips.length} active preferences`
                      )
                    : t('继续对话自动提炼条件', 'Keep chatting to refine filters')}
                </span>
              ) : isConverged ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-blue-600" aria-hidden="true" />
                  <span>
                    {t(
                      '范围已聚焦，推荐直接进入列表对比真实数据',
                      'Focused shortlist ready — compare verified metrics in the table'
                    )}
                  </span>
                </span>
              ) : (
                <span />
              )}

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                {matchCount != null && matchCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      triggerOpenAiDraft({
                        criteria,
                        aidPerspective: criteria.aidPerspective ?? undefined,
                      })
                    }
                    className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/90 px-3.5 py-2.5 text-xs font-bold text-indigo-900 transition-colors hover:border-indigo-300 hover:bg-indigo-100 cursor-pointer sm:text-sm"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                    <span>{t('生成 AI 选校草案', 'Generate AI Draft')}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleHandoffToExplore}
                  className={`inline-flex flex-1 sm:flex-initial items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold text-white transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 cursor-pointer sm:w-auto sm:text-sm ${
                    isConverged
                      ? 'bg-indigo-700 shadow-md shadow-indigo-700/20 ring-2 ring-indigo-500/35 ring-offset-1 hover:bg-indigo-800'
                      : 'bg-indigo-700 shadow-xs hover:bg-indigo-800'
                  }`}
                >
                  <span>
                    {matchCount != null && matchCount > 0
                      ? t(
                          `查看匹配的 ${matchCount.toLocaleString('en-US')} 所真实学校`,
                          `View ${matchCount.toLocaleString('en-US')} Matching Schools`
                        )
                      : matchCount === 0
                        ? t('放宽条件或查看全部院校数据表', 'Broaden Filters or Browse All Schools')
                        : t('进入真实院校数据表', 'Open Verified Schools Table')}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </section>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendMessage(inputValue);
          }}
          className="flex items-end gap-2 rounded-2xl border border-slate-200/90 bg-white px-3.5 py-2.5 shadow-sm transition-all focus-within:border-blue-500 focus-within:ring-4 focus-within:ring-blue-500/10"
        >
          <textarea
            ref={composerRef}
            rows={1}
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder={t(
              '继续补充想法、预算、专业或地区偏好（Enter 发送，Shift+Enter 换行）...',
              'Add more preferences on major, budget, or location (Enter to send, Shift+Enter for newline)...'
            )}
            aria-label={t('继续输入对话内容', 'Continue conversation')}
            className="max-h-32 min-h-[2.25rem] flex-1 resize-none bg-transparent py-1.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />

          <button
            type="submit"
            disabled={!canSubmit}
            aria-label={t('发送消息', 'Send message')}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white transition-colors hover:bg-blue-600 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 cursor-pointer"
          >
            {isSending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ArrowUp className="h-4 w-4" />
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
