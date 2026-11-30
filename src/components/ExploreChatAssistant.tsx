/**
 * @intent: Compact plain-language filter bar and collapsible non-modal right-side chat drawer on /explore with adaptive guided discovery continuation (PRD-312, PRD-313).
 * @hard-gate: URLSearchParams is the single source of truth; syncs bidirectionally via discoveryChatStore (including skippedAxes, activeSplitAxis, effectiveSplitTurns, and structured actionPills) without fabricating metrics or linking externally; preserves shared local chat continuity with /.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  ArrowUp,
  Check,
  Database,
  ExternalLink,
  GraduationCap,
  HelpCircle,
  Loader2,
  MessageSquare,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import type {
  DiscoveryActionPill,
  DiscoveryChatMessage,
  DiscoveryChatRequest,
  DiscoveryChatResponse,
  DiscoveryCriteriaDelta,
  DiscoveryGuidanceStage,
  DiscoveryPillActionPayload,
  DiscoverySampleSchool,
  ExploreSortKey,
  ExtractedExploreCriteria,
  GuidedSplitAxis,
  StudentBackground,
} from '../types/explore';
import { getAltchaHeader } from '../utils/altchaClient';
import { getCip2Label } from '../utils/cipDictionary';
import {
  applyCriteriaToSearchParams,
  buildPillActionPayload,
  clearDiscoveryChat,
  EXPLORE_CRITERIA_URL_KEYS,
  getGuidedAxisForCriterionKey,
  loadDiscoveryChat,
  parseExploreCriteriaFromSearchParams,
  removeCriterionKey,
  saveDiscoveryChat,
  subscribeDiscoveryChat,
} from '../utils/discoveryChatStore';
import {
  formatControlLabel,
  formatUsd,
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
import { useExploreWorkspace } from '../utils/shortlistStore';

export interface ExploreChatAssistantProps {
  language: ExploreLanguage;
  searchParams: URLSearchParams;
  setSearchParams: (next: URLSearchParams, options?: { replace?: boolean }) => void;
  visibleUniversityIds: string[];
  matchTotal: number | null;
  loadingResults: boolean;
  activeFilterCount: number;
  fromChat?: boolean;
  onCriteriaApplied?: (changedKeys: string[]) => void;
}

interface PromptPill {
  id: string;
  zh: string;
  en: string;
}

const STARTER_PROMPTS: ReadonlyArray<PromptPill> = [
  {
    id: 'budget-intl-aid',
    zh: '学费5万内+国际生给奖学金',
    en: 'Under $50k + international aid',
  },
  {
    id: 'accessible-grad-cs',
    zh: '不太难进、毕业率高的CS学校',
    en: 'Accessible CS schools with high grad rate',
  },
  {
    id: 'term-need-blind-merit',
    zh: 'Need-blind 和 Merit Aid 有什么区别？',
    en: 'Need-blind vs. Merit Aid?',
  },
  {
    id: 'small-lac',
    zh: '小而精的文理学院',
    en: 'Small liberal arts colleges',
  },
];

const RELAX_PROMPTS: ReadonlyArray<PromptPill> = [
  {
    id: 'relax-budget',
    zh: '放宽预算上限',
    en: 'Relax budget limit',
  },
  {
    id: 'relax-location',
    zh: '去掉地区限制',
    en: 'Remove location filter',
  },
  {
    id: 'relax-ranking',
    zh: '不限排名全部看看',
    en: 'Remove ranking limit',
  },
];

interface SyncedFilterChip {
  key: string;
  label: string;
}

interface StatusAnnouncement {
  text: string;
  undoMessageId?: string | null;
}

function createMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function extractNonUrlCriteria(criteria: ExtractedExploreCriteria): ExtractedExploreCriteria {
  const next: ExtractedExploreCriteria = {};
  if (criteria.background) {
    next.background = { ...criteria.background };
  }
  if (criteria.regionNote) {
    next.regionNote = criteria.regionNote;
  }
  if (criteria.nonUsRegionsMentioned && criteria.nonUsRegionsMentioned.length > 0) {
    next.nonUsRegionsMentioned = [...criteria.nonUsRegionsMentioned];
  }
  if (criteria.focusNotes && criteria.focusNotes.length > 0) {
    next.focusNotes = [...criteria.focusNotes];
  }
  return next;
}

function formatSortLabel(sort: ExploreSortKey, language: ExploreLanguage): string {
  switch (sort) {
    case 'usnews_asc':
      return localize(language, 'U.S. News 排名', 'U.S. News Rank');
    case 'qs_asc':
      return localize(language, 'QS 世界排名', 'QS World Rank');
    case 'the_asc':
      return localize(language, 'THE 世界排名', 'THE World Rank');
    case 'wsj_asc':
      return localize(language, 'WSJ 排名', 'WSJ Rank');
    case 'niche_asc':
      return localize(language, 'Niche 综合排名', 'Niche Rank');
    case 'niche_grade_asc':
      return localize(language, 'Niche 评级', 'Niche Grade');
    case 'major_rank_asc':
      return localize(language, '专业排名', 'Major Rank');
    case 'accept_asc':
      return localize(language, '录取率低→高', 'Acceptance Low–High');
    case 'accept_desc':
      return localize(language, '录取率高→低', 'Acceptance High–Low');
    case 'coa_asc':
      return localize(language, '费用低→高', 'COA Low–High');
    case 'net_price_asc':
      return localize(language, '净费用低→高', 'Net Price Low–High');
    case 'avg_intl_award_desc':
      return localize(language, '国际生资助高→低', 'Intl Award High–Low');
    case 'avg_grant_desc':
      return localize(language, '助学金高→低', 'Grant Aid High–Low');
    case 'avg_merit_award_desc':
      return localize(language, 'Merit 奖学金高→低', 'Merit Aid High–Low');
    case 'pct_need_met_desc':
      return localize(language, '需求满足率高→低', '% Need Met High–Low');
    case 'grad_desc':
      return localize(language, '毕业率高→低', 'Grad Rate High–Low');
    case 'enrollment_desc':
      return localize(language, '规模大→小', 'Largest Undergrad');
    default:
      return localize(language, '默认推荐', 'Recommended');
  }
}

function buildSyncedFilterChips(
  criteria: ExtractedExploreCriteria,
  language: ExploreLanguage
): SyncedFilterChip[] {
  const t = (zh: string, en: string) => localize(language, zh, en);
  const chips: SyncedFilterChip[] = [];

  if (criteria.q) {
    chips.push({ key: 'q', label: `${t('搜索', 'Search')}: ${criteria.q}` });
  }
  if (criteria.cip) {
    const cipInfo = getCip2Label(criteria.cip);
    const name = language === 'en' ? cipInfo.nameEn : localizeZhText(language, cipInfo.nameZh);
    chips.push({ key: 'cip', label: `${t('专业', 'Major')}: ${name}` });
  }
  if (criteria.regions && criteria.regions.length > 0) {
    const labels = criteria.regions
      .map((code) => {
        const found = US_CENSUS_REGIONS.find((r) => r.code === code);
        return found ? t(found.labelZh, found.labelEn) : code;
      })
      .join(' / ');
    chips.push({ key: 'region', label: labels });
  }
  if (criteria.states && criteria.states.length > 0) {
    const labels = criteria.states
      .slice(0, 3)
      .map((st) => localizeZhText(language, formatStateLabel(st, language)))
      .join(', ');
    const suffix = criteria.states.length > 3 ? ` +${criteria.states.length - 3}` : '';
    chips.push({ key: 'state', label: `${labels}${suffix}` });
  }
  if (criteria.control) {
    chips.push({ key: 'control', label: formatControlLabel(criteria.control, language) });
  }
  if (criteria.usnCategories && criteria.usnCategories.length > 0) {
    const labels = criteria.usnCategories
      .map((cat) => {
        const found = USN_CATEGORY_OPTIONS.find((o) => o.value === cat);
        return found ? t(found.labelZh, found.labelEn) : cat;
      })
      .join(' / ');
    chips.push({ key: 'usnCategory', label: labels });
  }
  if (criteria.minCoa != null) {
    chips.push({
      key: 'minCoa',
      label: `${t('费用', 'COA')} ≥ ${formatUsd(criteria.minCoa) ?? `$${criteria.minCoa}`}`,
    });
  }
  if (criteria.maxCoa != null) {
    chips.push({
      key: 'maxCoa',
      label: `${t('费用', 'COA')} ≤ ${formatUsd(criteria.maxCoa) ?? `$${criteria.maxCoa}`}`,
    });
  }
  if (criteria.acceptTiers && criteria.acceptTiers.length > 0) {
    const labels = criteria.acceptTiers
      .map((tier) => {
        const found = ACCEPT_TIER_OPTIONS.find((o) => o.value === tier);
        return found ? t(found.labelZh, found.labelEn) : tier;
      })
      .join(' / ');
    chips.push({ key: 'acceptTier', label: labels });
  }
  if (criteria.satMin != null || criteria.satMax != null) {
    chips.push({
      key: 'satRange',
      label: `SAT ${criteria.satMin ?? '400'}–${criteria.satMax ?? '1600'}`,
    });
  }
  if (criteria.actMin != null || criteria.actMax != null) {
    chips.push({
      key: 'actRange',
      label: `ACT ${criteria.actMin ?? '1'}–${criteria.actMax ?? '36'}`,
    });
  }
  if (criteria.sizes && criteria.sizes.length > 0) {
    const labels = criteria.sizes
      .map((sz) => {
        const found = CAMPUS_SIZE_OPTIONS.find((o) => o.value === sz);
        return found ? t(found.labelZh, found.labelEn) : sz;
      })
      .join(' / ');
    chips.push({ key: 'size', label: labels });
  }
  if (criteria.rankMax != null) {
    chips.push({ key: 'rankMax', label: t(`榜单 Top ${criteria.rankMax}`, `Top ${criteria.rankMax}`) });
  }
  if (criteria.onlyRanked) {
    chips.push({ key: 'onlyRanked', label: t('仅看有排名', 'Ranked Only') });
  }
  if (criteria.nicheGrades && criteria.nicheGrades.length > 0) {
    chips.push({ key: 'nicheGrade', label: `Niche ${criteria.nicheGrades.join('/')}` });
  }
  if (criteria.gradRateMin != null) {
    chips.push({
      key: 'gradRateMin',
      label: t(
        `毕业率 ≥ ${Math.round(criteria.gradRateMin * 100)}%`,
        `Grad ≥ ${Math.round(criteria.gradRateMin * 100)}%`
      ),
    });
  }
  if (criteria.retentionMin != null) {
    chips.push({
      key: 'retentionMin',
      label: t(
        `留存率 ≥ ${Math.round(criteria.retentionMin * 100)}%`,
        `Retention ≥ ${Math.round(criteria.retentionMin * 100)}%`
      ),
    });
  }
  if (criteria.aidPolicies && criteria.aidPolicies.length > 0) {
    const labels = criteria.aidPolicies
      .map((pol) => {
        const found = ALL_AID_POLICY_OPTIONS.find((o) => o.value === pol);
        return found ? t(found.labelZh, found.labelEn) : pol;
      })
      .join(' / ');
    chips.push({ key: 'aidPolicy', label: labels });
  }
  if (criteria.meritAid) {
    chips.push({ key: 'meritAid', label: t('Merit 奖学金', 'Merit Aid') });
  }
  if (criteria.minNetPrice != null) {
    chips.push({
      key: 'minNetPrice',
      label: `${t('净费用', 'Net Price')} ≥ ${formatUsd(criteria.minNetPrice) ?? `$${criteria.minNetPrice}`}`,
    });
  }
  if (criteria.maxNetPrice != null) {
    chips.push({
      key: 'maxNetPrice',
      label: `${t('净费用', 'Net Price')} ≤ ${formatUsd(criteria.maxNetPrice) ?? `$${criteria.maxNetPrice}`}`,
    });
  }
  if (criteria.minAvgAid != null) {
    chips.push({
      key: 'minAvgAid',
      label: `${t('均资助', 'Avg Aid')} ≥ ${formatUsd(criteria.minAvgAid) ?? `$${criteria.minAvgAid}`}`,
    });
  }
  if (criteria.majorRankingSource) {
    const meta = SUBJECT_RANKING_SOURCE_META[criteria.majorRankingSource];
    chips.push({
      key: 'majorRankingSource',
      label: language === 'en' ? meta.shortLabelEn : localizeZhText(language, meta.shortLabelZh),
    });
  }
  if (criteria.princetonTopics && criteria.princetonTopics.length > 0) {
    chips.push({
      key: 'princetonTopic',
      label: t(
        `普林斯顿评论 (${criteria.princetonTopics.length})`,
        `Princeton Review (${criteria.princetonTopics.length})`
      ),
    });
  }
  if (criteria.sort && criteria.sort !== 'default') {
    chips.push({ key: 'sort', label: `${t('排序', 'Sort')}: ${formatSortLabel(criteria.sort, language)}` });
  }
  if (criteria.sortBy) {
    chips.push({ key: 'sortBy', label: t('多级自定义排序', 'Multi-sort') });
  }

  return chips;
}

function diffExploreUrlKeys(before: URLSearchParams, after: URLSearchParams): string[] {
  const changed: string[] = [];
  for (const key of EXPLORE_CRITERIA_URL_KEYS) {
    if ((before.get(key) ?? '') !== (after.get(key) ?? '')) {
      changed.push(key);
    }
  }
  return changed;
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
  return localize(language, `当前命中：${current} 所`, `Matches: ${current}`);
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

export default function ExploreChatAssistant({
  language,
  searchParams,
  setSearchParams,
  visibleUniversityIds,
  matchTotal,
  loadingResults,
  activeFilterCount,
  fromChat = false,
  onCriteriaApplied,
}: ExploreChatAssistantProps) {
  const t = useCallback((zh: string, en: string) => localize(language, zh, en), [language]);
  const topInputId = useId();
  const drawerInputId = useId();
  const drawerId = useId();

  const { background: workspaceBg, updateBackground } = useExploreWorkspace();

  const initialStore = useMemo(() => loadDiscoveryChat(), []);
  const [messages, setMessages] = useState<DiscoveryChatMessage[]>(initialStore.messages);
  const [nonUrlCriteria, setNonUrlCriteria] = useState<ExtractedExploreCriteria>(() =>
    extractNonUrlCriteria(initialStore.criteria)
  );
  const [sampleSchools, setSampleSchools] = useState<DiscoverySampleSchool[]>(
    initialStore.sampleSchools
  );
  const [skippedAxes, setSkippedAxes] = useState<GuidedSplitAxis[]>(
    initialStore.skippedAxes ?? []
  );
  const [activeSplitAxis, setActiveSplitAxis] = useState<GuidedSplitAxis | null>(
    initialStore.activeSplitAxis ?? null
  );
  const [effectiveSplitTurns, setEffectiveSplitTurns] = useState<number>(
    initialStore.effectiveSplitTurns ?? 0
  );
  const [guidanceStage, setGuidanceStage] = useState<DiscoveryGuidanceStage | null>(
    initialStore.guidanceStage ?? null
  );

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [topDraft, setTopDraft] = useState('');
  const [drawerDraft, setDrawerDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [fromChatDismissed, setFromChatDismissed] = useState(false);
  const [statusNotice, setStatusNotice] = useState<StatusAnnouncement | null>(null);
  const [undoQueryByMessageId, setUndoQueryByMessageId] = useState<Record<string, string>>({});
  const [undoneMessageIds, setUndoneMessageIds] = useState<Set<string>>(() => new Set());

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const drawerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const lastRequestPillActionRef = useRef<DiscoveryPillActionPayload | null>(null);
  const searchParamsRef = useRef<URLSearchParams>(searchParams);
  const isSelfStorageWriteRef = useRef(false);

  useEffect(() => {
    searchParamsRef.current = searchParams;
  }, [searchParams]);

  useEffect(() => {
    if (fromChat) {
      setFromChatDismissed(false);
    }
  }, [fromChat]);

  const liveCriteria = useMemo(
    () => parseExploreCriteriaFromSearchParams(searchParams, nonUrlCriteria),
    [searchParams, nonUrlCriteria]
  );

  const syncedFilterChips = useMemo(
    () => buildSyncedFilterChips(liveCriteria, language),
    [liveCriteria, language]
  );

  // Keep shared discoveryChatStore synced across `/` and `/explore` tabs/components
  useEffect(() => {
    return subscribeDiscoveryChat((nextState) => {
      if (isSelfStorageWriteRef.current) return;
      setMessages(nextState.messages);
      setNonUrlCriteria(extractNonUrlCriteria(nextState.criteria));
      setSampleSchools(nextState.sampleSchools);
      setSkippedAxes(nextState.skippedAxes ?? []);
      setActiveSplitAxis(nextState.activeSplitAxis ?? null);
      setEffectiveSplitTurns(nextState.effectiveSplitTurns ?? 0);
      setGuidanceStage(nextState.guidanceStage ?? null);
    });
  }, []);

  // Persist URL-driven criteria adjustments alongside active conversation history
  const persistChatSnapshot = useCallback(
    (
      nextMessages: DiscoveryChatMessage[],
      nextCriteria: ExtractedExploreCriteria,
      nextMatchCount: number | null,
      nextSamples: DiscoverySampleSchool[],
      guidedState: {
        skippedAxes: GuidedSplitAxis[];
        activeSplitAxis: GuidedSplitAxis | null;
        effectiveSplitTurns: number;
        guidanceStage: DiscoveryGuidanceStage | null;
      }
    ) => {
      isSelfStorageWriteRef.current = true;
      try {
        saveDiscoveryChat({
          messages: nextMessages,
          criteria: nextCriteria,
          matchCount: nextMatchCount,
          sampleSchools: nextSamples,
          skippedAxes: guidedState.skippedAxes,
          activeSplitAxis: guidedState.activeSplitAxis,
          effectiveSplitTurns: guidedState.effectiveSplitTurns,
          guidanceStage: guidedState.guidanceStage,
        });
      } finally {
        window.setTimeout(() => {
          isSelfStorageWriteRef.current = false;
        }, 0);
      }
    },
    []
  );

  useEffect(() => {
    if (messages.length === 0) return;
    persistChatSnapshot(messages, liveCriteria, matchTotal, sampleSchools, {
      skippedAxes,
      activeSplitAxis,
      effectiveSplitTurns,
      guidanceStage,
    });
  }, [
    messages,
    liveCriteria,
    matchTotal,
    sampleSchools,
    skippedAxes,
    activeSplitAxis,
    effectiveSplitTurns,
    guidanceStage,
    persistChatSnapshot,
  ]);

  // Sync native <dialog popover="manual"> open/close state cleanly without modal backdrop
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const supportsPopover =
      typeof dialog.showPopover === 'function' && typeof dialog.hidePopover === 'function';

    if (isDrawerOpen) {
      if (supportsPopover) {
        try {
          if (!dialog.matches(':popover-open')) {
            dialog.showPopover();
          }
        } catch {
          if (!dialog.open) dialog.show();
        }
      } else if (!dialog.open) {
        dialog.show();
      }
    } else if (supportsPopover) {
      try {
        if (dialog.matches(':popover-open')) {
          dialog.hidePopover();
        }
      } catch {
        if (dialog.open) dialog.close();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isDrawerOpen]);

  // Escape key closes the non-modal drawer cleanly
  useEffect(() => {
    if (!isDrawerOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDrawerOpen]);

  // Abort in-flight chat request on unmount
  useEffect(() => {
    return () => {
      chatAbortRef.current?.abort();
    };
  }, []);

  // Auto-scroll message feed when opening drawer or adding messages
  useEffect(() => {
    if (!isDrawerOpen) return;
    const frameId = window.requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [isDrawerOpen, messages.length, isSending]);

  const latestAssistantIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'assistant') return i;
    }
    return -1;
  }, [messages]);

  const latestUndoableMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const id = messages[i].id;
      if (undoQueryByMessageId[id] !== undefined && !undoneMessageIds.has(id)) {
        return id;
      }
    }
    return null;
  }, [messages, undoQueryByMessageId, undoneMessageIds]);

  const syncExtractedBackground = useCallback(
    (
      nextBg: ExtractedExploreCriteria['background'],
      prevBg: ExtractedExploreCriteria['background']
    ) => {
      if (!nextBg) return;
      const patch: Partial<StudentBackground> = {};
      if (
        nextBg.sat != null &&
        (workspaceBg.sat == null || nextBg.sat !== prevBg?.sat)
      ) {
        patch.sat = nextBg.sat;
      }
      if (
        nextBg.act != null &&
        (workspaceBg.act == null || nextBg.act !== prevBg?.act)
      ) {
        patch.act = nextBg.act;
      }
      if (
        nextBg.annualBudgetUsd != null &&
        (workspaceBg.annualBudgetUsd == null ||
          nextBg.annualBudgetUsd !== prevBg?.annualBudgetUsd)
      ) {
        patch.annualBudgetUsd = nextBg.annualBudgetUsd;
      }
      if (Object.keys(patch).length > 0) {
        updateBackground(patch);
      }
    },
    [workspaceBg, updateBackground]
  );

  const requestChatReply = useCallback(
    async (
      conversation: DiscoveryChatMessage[],
      criteriaSnapshot: ExtractedExploreCriteria,
      preTurnParams: URLSearchParams,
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
        currentCriteria: criteriaSnapshot,
        previousMatchCount,
        language,
        surface: 'explore',
        visibleUniversityIds: visibleUniversityIds.slice(0, 6),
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

        const assistantId = createMessageId();
        const assistantMsg: DiscoveryChatMessage = {
          id: assistantId,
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

        const extracted = data.extractedCriteria ?? {};
        const nextSamples = Array.isArray(data.sampleSchools) ? data.sampleSchools : [];
        const nextMatchCount = typeof data.matchCount === 'number' ? data.matchCount : null;
        const nextMessages = [...conversation, assistantMsg];
        const nextSkippedAxes = Array.isArray(data.skippedAxes) ? data.skippedAxes : skippedAxes;
        const nextActiveSplitAxis =
          data.activeSplitAxis !== undefined ? data.activeSplitAxis : activeSplitAxis;
        const nextEffectiveSplitTurns =
          typeof data.effectiveSplitTurns === 'number' && Number.isFinite(data.effectiveSplitTurns)
            ? data.effectiveSplitTurns
            : effectiveSplitTurns;
        const nextGuidanceStage: DiscoveryGuidanceStage | null =
          data.guidanceStage ??
          (nextMatchCount === 0
            ? 'zero_match'
            : nextMatchCount != null && nextMatchCount <= 30
              ? 'compare'
              : 'exploring');

        const nextParams = applyCriteriaToSearchParams(preTurnParams, extracted, {
          preserveFrom: false,
        });
        const urlChangedKeys = diffExploreUrlKeys(preTurnParams, nextParams);
        const deltaChangedKeys = Array.isArray(data.criteriaDelta?.changedKeys)
          ? data.criteriaDelta.changedKeys
          : [];
        const combinedChangedKeys = Array.from(new Set([...deltaChangedKeys, ...urlChangedKeys]));
        const hasFilterMutation = urlChangedKeys.length > 0;

        lastRequestPillActionRef.current = null;
        setMessages(nextMessages);
        setNonUrlCriteria(extractNonUrlCriteria(extracted));
        setSampleSchools(nextSamples);
        setSkippedAxes(nextSkippedAxes);
        setActiveSplitAxis(nextActiveSplitAxis);
        setEffectiveSplitTurns(nextEffectiveSplitTurns);
        setGuidanceStage(nextGuidanceStage);

        syncExtractedBackground(extracted.background, criteriaSnapshot.background);

        const nextGuidedState = {
          skippedAxes: nextSkippedAxes,
          activeSplitAxis: nextActiveSplitAxis,
          effectiveSplitTurns: nextEffectiveSplitTurns,
          guidanceStage: nextGuidanceStage,
        };

        if (hasFilterMutation) {
          const preTurnQueryString = preTurnParams.toString();
          setUndoQueryByMessageId((prev) => ({
            ...prev,
            [assistantId]: preTurnQueryString,
          }));
          setSearchParams(nextParams);
          onCriteriaApplied?.(combinedChangedKeys);

          const countText =
            nextMatchCount != null
              ? t(
                  `已同步 ${combinedChangedKeys.length} 项筛选条件，当前匹配 ${nextMatchCount.toLocaleString('en-US')} 所院校`,
                  `Synced ${combinedChangedKeys.length} filter change(s) · ${nextMatchCount.toLocaleString('en-US')} matching schools`
                )
              : t(
                  `已同步 ${combinedChangedKeys.length} 项筛选条件`,
                  `Synced ${combinedChangedKeys.length} filter change(s)`
                );
          setStatusNotice({ text: countText, undoMessageId: assistantId });
          persistChatSnapshot(nextMessages, extracted, nextMatchCount, nextSamples, nextGuidedState);
        } else {
          const unchangedText =
            pillAction?.kind === 'skip'
              ? t(
                  '已跳过该维度，正在换一个更有区分度的角度',
                  'Skipped that angle — trying another dimension'
                )
              : pillAction?.kind === 'explain'
                ? t(
                    '已用大白话说明区别，当前筛选条件保持不变',
                    'Explained the difference — current filters unchanged'
                  )
                : t(
                    '已回答你的问题，当前筛选条件保持不变',
                    'Answered your question — current filters unchanged'
                  );
          setStatusNotice({
            text: unchangedText,
            undoMessageId: null,
          });
          persistChatSnapshot(
            nextMessages,
            parseExploreCriteriaFromSearchParams(
              searchParamsRef.current,
              extractNonUrlCriteria(extracted)
            ),
            matchTotal,
            nextSamples,
            nextGuidedState
          );
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const detail =
          err instanceof Error && err.message
            ? err.message
            : t('请求超时或服务暂不可用', 'Request timed out or service unavailable');
        setChatError(
          t(
            `助手暂时未能响应（${detail}），你可以重试或继续使用左侧筛选器。`,
            `Assistant could not respond (${detail}). You can retry or keep using the left filters.`
          )
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsSending(false);
        }
      }
    },
    [
      language,
      visibleUniversityIds,
      skippedAxes,
      activeSplitAxis,
      effectiveSplitTurns,
      syncExtractedBackground,
      setSearchParams,
      onCriteriaApplied,
      t,
      persistChatSnapshot,
      matchTotal,
    ]
  );

  const handleSend = useCallback(
    (rawText: string, clearSource: 'top' | 'drawer' | 'pill' = 'pill') => {
      const trimmed = rawText.trim();
      if (!trimmed || isSending) return;

      const userMsg: DiscoveryChatMessage = {
        id: createMessageId(),
        role: 'user',
        content: trimmed,
        createdAt: new Date().toISOString(),
      };

      const preTurnParams = new URLSearchParams(searchParamsRef.current);
      const criteriaSnapshot = parseExploreCriteriaFromSearchParams(preTurnParams, nonUrlCriteria);
      const nextConversation = [...messages, userMsg];

      setMessages(nextConversation);
      if (clearSource === 'top') setTopDraft('');
      if (clearSource === 'drawer') setDrawerDraft('');
      setIsDrawerOpen(true);

      void requestChatReply(nextConversation, criteriaSnapshot, preTurnParams, matchTotal, null);
    },
    [isSending, nonUrlCriteria, messages, requestChatReply, matchTotal]
  );

  const handleActionPillClick = useCallback(
    (pill: DiscoveryActionPill) => {
      if (isSending) return;

      const hasStructuredDirective = Boolean(
        pill.actionPatch ||
          (pill.clearFields && pill.clearFields.length > 0) ||
          pill.skipAxis ||
          pill.explainAxis
      );

      if (pill.navigateToExplore && !hasStructuredDirective) {
        setIsDrawerOpen(false);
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

      const preTurnParams = new URLSearchParams(searchParamsRef.current);
      const criteriaSnapshot = parseExploreCriteriaFromSearchParams(preTurnParams, nonUrlCriteria);
      const nextConversation = [...messages, userMsg];

      setMessages(nextConversation);
      setIsDrawerOpen(true);

      void requestChatReply(
        nextConversation,
        criteriaSnapshot,
        preTurnParams,
        matchTotal,
        buildPillActionPayload(pill)
      );
    },
    [isSending, language, nonUrlCriteria, messages, requestChatReply, matchTotal]
  );

  const handleRetryLast = useCallback(() => {
    if (isSending || messages.length === 0) return;
    if (messages[messages.length - 1]?.role !== 'user') return;
    const preTurnParams = new URLSearchParams(searchParamsRef.current);
    const criteriaSnapshot = parseExploreCriteriaFromSearchParams(preTurnParams, nonUrlCriteria);
    void requestChatReply(
      messages,
      criteriaSnapshot,
      preTurnParams,
      matchTotal,
      lastRequestPillActionRef.current
    );
  }, [isSending, messages, nonUrlCriteria, requestChatReply, matchTotal]);

  const handleUndoMessage = useCallback(
    (messageId: string) => {
      const prevQuery = undoQueryByMessageId[messageId];
      if (prevQuery === undefined) return;
      const restored = new URLSearchParams(prevQuery);
      setSearchParams(restored);
      setActiveSplitAxis(null);
      setUndoneMessageIds((prev) => {
        const next = new Set(prev);
        next.add(messageId);
        return next;
      });
      onCriteriaApplied?.([]);
      setStatusNotice({
        text: t('已撤销本次筛选改动，恢复到上一轮条件', 'Reverted the last filter change'),
        undoMessageId: null,
      });
    },
    [undoQueryByMessageId, setSearchParams, onCriteriaApplied, t]
  );

  const handleRemoveSyncedChip = useCallback(
    (key: string) => {
      let nextCriteria: ExtractedExploreCriteria;
      if (key === 'satRange') {
        nextCriteria = removeCriterionKey(removeCriterionKey(liveCriteria, 'satMin'), 'satMax');
      } else if (key === 'actRange') {
        nextCriteria = removeCriterionKey(removeCriterionKey(liveCriteria, 'actMin'), 'actMax');
      } else {
        nextCriteria = removeCriterionKey(liveCriteria, key);
      }
      const removedAxis = getGuidedAxisForCriterionKey(key);
      if (removedAxis) {
        setSkippedAxes((prev) => prev.filter((axis) => axis !== removedAxis));
        setActiveSplitAxis(null);
      }
      const nextParams = applyCriteriaToSearchParams(searchParamsRef.current, nextCriteria, {
        preserveFrom: false,
      });
      setSearchParams(nextParams);
    },
    [liveCriteria, setSearchParams]
  );

  const handleNewChat = useCallback(() => {
    chatAbortRef.current?.abort();
    lastRequestPillActionRef.current = null;
    isSelfStorageWriteRef.current = true;
    try {
      clearDiscoveryChat();
    } finally {
      window.setTimeout(() => {
        isSelfStorageWriteRef.current = false;
      }, 0);
    }
    setMessages([]);
    setNonUrlCriteria({});
    setSampleSchools([]);
    setSkippedAxes([]);
    setActiveSplitAxis(null);
    setEffectiveSplitTurns(0);
    setGuidanceStage(null);
    setChatError(null);
    setIsSending(false);
    setStatusNotice(null);
    setUndoQueryByMessageId({});
    setUndoneMessageIds(new Set());
    window.setTimeout(() => {
      drawerTextareaRef.current?.focus();
    }, 0);
  }, []);

  const handleDrawerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      e.preventDefault();
      handleSend(drawerDraft, 'drawer');
    }
  };

  const isZeroMatch = matchTotal === 0 && !loadingResults;
  const activePromptPills = isZeroMatch ? RELAX_PROMPTS : STARTER_PROMPTS;
  const hasHistory = messages.length > 0;

  return (
    <>
      <section
        aria-label={t('大白话选校与问答助手', 'Plain-language filter and Q&A assistant')}
        className="rounded-2xl border border-blue-200/80 bg-gradient-to-r from-blue-50/75 via-white to-indigo-50/50 p-3.5 shadow-xs"
      >
        {fromChat && !fromChatDismissed && (
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200/80 bg-blue-50/90 px-3 py-1.5 text-xs text-blue-900">
            <div className="flex flex-wrap items-center gap-2">
              <MessageSquare className="h-3.5 w-3.5 shrink-0 text-blue-600" />
              <span className="font-medium">
                {t(
                  '已自动带入刚才对话整理的选校条件与历史记录',
                  'Filters and conversation history from your discovery chat are synced here'
                )}
              </span>
              <button
                type="button"
                onClick={() => setIsDrawerOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-0.5 text-[11px] font-bold text-white transition-colors hover:bg-blue-700 cursor-pointer"
              >
                <span>{t('在右侧继续聊', 'Continue in drawer')}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setFromChatDismissed(true)}
              aria-label={t('关闭提示', 'Dismiss notice')}
              className="rounded-md p-0.5 text-blue-600 transition-colors hover:bg-blue-100 hover:text-blue-900 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend(topDraft, 'top');
            }}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 shadow-2xs transition-all focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/15"
          >
            <Sparkles className="h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
            <label htmlFor={topInputId} className="sr-only">
              {t(
                '用大白话描述选校条件或询问美本申请术语',
                'Describe your school preferences or ask about US admissions terms'
              )}
            </label>
            <input
              id={topInputId}
              type="text"
              value={topDraft}
              onChange={(e) => setTopDraft(e.target.value)}
              placeholder={
                isZeroMatch
                  ? t(
                      '当前 0 所匹配，可直接说“放宽预算”或“去掉地区限制”...',
                      '0 schools match — type “relax budget” or “remove region”...'
                    )
                  : t(
                      '大白话改筛选或问术语：例如“学费5万内+国际生给奖学金、不太难进的CS学校”',
                      'Filter in plain English or ask a term: e.g. “under $50k, intl aid, accessible CS”'
                    )
              }
              className="min-w-0 flex-1 bg-transparent py-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!topDraft.trim() || isSending}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-600 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 cursor-pointer"
            >
              {isSending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ArrowUp className="h-3.5 w-3.5" />
              )}
              <span>{t('筛选 / 问答', 'Ask')}</span>
            </button>
          </form>

          <button
            type="button"
            onClick={() => setIsDrawerOpen((prev) => !prev)}
            aria-expanded={isDrawerOpen}
            aria-controls={drawerId}
            className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer ${
              isDrawerOpen
                ? 'border-blue-600 bg-blue-600 text-white shadow-xs hover:bg-blue-700'
                : 'border-blue-200 bg-white text-blue-800 shadow-2xs hover:border-blue-300 hover:bg-blue-50'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5 shrink-0" />
            <span>
              {hasHistory
                ? t(`继续对话 (${messages.length})`, `Continue Chat (${messages.length})`)
                : t('AI 选校助手', 'AI Assistant')}
            </span>
            {hasHistory && !isDrawerOpen && (
              <span className="inline-flex h-2 w-2 rounded-full bg-blue-500" aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500">
              {isZeroMatch
                ? t('一键放宽：', 'Quick relax:')
                : t('试试这样说：', 'Try asking:')}
            </span>
            {activePromptPills.map((pill) => {
              const promptText = t(pill.zh, pill.en);
              return (
                <button
                  key={pill.id}
                  type="button"
                  disabled={isSending}
                  onClick={() => handleSend(promptText, 'pill')}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-50 cursor-pointer ${
                    isZeroMatch
                      ? 'border-amber-300 bg-amber-50 text-amber-900 hover:border-amber-400 hover:bg-amber-100'
                      : 'border-slate-200/90 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-800'
                  }`}
                >
                  {promptText}
                </button>
              );
            })}
          </div>

          <div
            aria-live="polite"
            className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-blue-800"
          >
            {statusNotice && <span>{statusNotice.text}</span>}
            {latestUndoableMessageId && (
              <button
                type="button"
                onClick={() => handleUndoMessage(latestUndoableMessageId)}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-50 cursor-pointer"
              >
                <Undo2 className="h-3 w-3" />
                <span>{t('撤销', 'Undo')}</span>
              </button>
            )}
          </div>
        </div>
      </section>

      <dialog
        ref={dialogRef}
        id={drawerId}
        popover="manual"
        aria-label={t('AI 选校对话抽屉', 'AI College Discovery Assistant Drawer')}
        className="cf-explore-chat-drawer w-full sm:w-[400px] lg:w-[420px] border-l border-slate-200/90 bg-white shadow-2xl"
      >
        <div className="flex h-full min-h-0 flex-col bg-white text-slate-900">
          {/* Header */}
          <header className="shrink-0 border-b border-slate-200/80 bg-slate-50/90 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-2xs">
                  <Sparkles className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-bold text-slate-900">
                    {t('AI 选校助手', 'AI College Assistant')}
                  </h2>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 font-semibold text-blue-800 tabular-nums">
                      <Database className="h-2.5 w-2.5 text-blue-600" />
                      {loadingResults ? (
                        <span>{t('统计中...', 'Updating...')}</span>
                      ) : matchTotal != null ? (
                        <span>
                          {t(
                            `${matchTotal.toLocaleString('en-US')} 所匹配`,
                            `${matchTotal.toLocaleString('en-US')} matched`
                          )}
                        </span>
                      ) : (
                        <span>{t('实时联动', 'Live sync')}</span>
                      )}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-600 tabular-nums">
                      <SlidersHorizontal className="h-2.5 w-2.5 text-slate-400" />
                      <span>
                        {t(`${activeFilterCount} 项筛选`, `${activeFilterCount} filters`)}
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {hasHistory && (
                  <button
                    type="button"
                    onClick={handleNewChat}
                    title={t('开启新对话', 'Start new conversation')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{t('新对话', 'New')}</span>
                  </button>
                )}
                <Link
                  to="/"
                  title={t('切换到全屏对话页', 'Open full-screen chat')}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span className="sr-only sm:not-sr-only">{t('全屏', 'Full')}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setIsDrawerOpen(false)}
                  aria-label={t('收起助手抽屉', 'Close assistant drawer')}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>{t('收起', 'Close')}</span>
                </button>
              </div>
            </div>
          </header>

          {/* Live Synced Filter Strip (derives directly from current URL) */}
          <div className="shrink-0 border-b border-slate-200/80 bg-white px-4 py-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-600">
                {t('已同步的当前列表条件（与左侧实时双向联动）', 'Live synced filters (2-way with sidebar)')}
              </span>
            </div>
            {syncedFilterChips.length > 0 ? (
              <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto pr-0.5">
                {syncedFilterChips.map((chip) => (
                  <span
                    key={chip.key}
                    className="inline-flex items-center gap-1 rounded-full border border-blue-200/90 bg-blue-50/80 px-2 py-0.5 text-[11px] font-medium text-blue-800"
                  >
                    <span>{chip.label}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveSyncedChip(chip.key)}
                      aria-label={`${t('移除', 'Remove')} ${chip.label}`}
                      className="rounded-full p-0.5 text-blue-600 transition-colors hover:bg-blue-200/70 hover:text-blue-900 cursor-pointer"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">
                {t(
                  '当前未限定筛选条件，可直接在下方用大白话提出需求，或在左侧手动勾选。',
                  'No active filters yet. Describe what you want below or toggle checkboxes on the left.'
                )}
              </p>
            )}
          </div>

          {/* Messages Feed */}
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-slate-50/60 px-4 py-4">
            {messages.length === 0 ? (
              <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs">
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-blue-100 bg-blue-50 text-blue-600">
                    <GraduationCap className="h-4 w-4" />
                  </div>
                  <div className="space-y-1 text-xs leading-relaxed text-slate-700">
                    <p className="font-bold text-slate-900">
                      {t('边看真实学校列表，边用大白话调条件', 'Refine filters in plain English while browsing')}
                    </p>
                    <p className="text-slate-600">
                      {t(
                        '你可以直接说预算、国际生奖学金、录取难度、校园大小、专业方向或排序偏好，左侧筛选器与学校列表会同步更新；也可以随时询问 COA、Need-blind、Merit Aid 等申请术语，或对比当前页面学校。',
                        'Ask to filter by budget, international aid, selectivity, size, major, or sort order—the left sidebar and list stay in sync. You can also ask about terms like COA, Need-Blind, or Merit Aid without altering your filters.'
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {activePromptPills.map((pill) => {
                    const promptText = t(pill.zh, pill.en);
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        disabled={isSending}
                        onClick={() => handleSend(promptText, 'pill')}
                        className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800 cursor-pointer"
                      >
                        {promptText}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              messages.map((msg, index) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-slate-900 px-3.5 py-2.5 text-xs leading-relaxed text-white shadow-2xs whitespace-pre-line">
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
                  (delta.added.length > 0 ||
                    delta.updated.length > 0 ||
                    delta.removed.length > 0);
                const canUndo = undoQueryByMessageId[msg.id] !== undefined;
                const isUndone = undoneMessageIds.has(msg.id);

                return (
                  <div key={msg.id} className="space-y-2">
                    <div className="flex items-start gap-2.5">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-blue-100 bg-blue-50 text-blue-600">
                        <GraduationCap className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0 flex-1 rounded-2xl rounded-tl-sm border border-slate-200/90 bg-white px-3.5 py-3 shadow-2xs">
                        <div className="text-xs leading-6 text-slate-800 whitespace-pre-line">
                          {localizeZhText(language, msg.content)}
                        </div>

                        {delta && (
                          <div className="mt-2.5 space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/90 p-2.5 text-[11px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {delta.added.map((item) => (
                                <span
                                  key={`add:${item}`}
                                  className="inline-flex items-center rounded-full border border-blue-200/90 bg-blue-50 px-2 py-0.5 font-medium text-blue-700"
                                >
                                  + {localizeZhText(language, item)}
                                </span>
                              ))}
                              {delta.updated.map((item) => (
                                <span
                                  key={`upd:${item}`}
                                  className="inline-flex items-center rounded-full border border-indigo-200/90 bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700"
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
                                  {t('本轮未改动筛选条件', 'No filter changes')}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-1.5">
                              <span className="inline-flex items-center gap-1 font-semibold text-slate-700 tabular-nums">
                                <Database className="h-3 w-3 text-blue-600" />
                                <span>{formatDeltaMatchSummary(delta, language)}</span>
                              </span>

                              {canUndo && (
                                <button
                                  type="button"
                                  disabled={isUndone}
                                  onClick={() => handleUndoMessage(msg.id)}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                                    isUndone
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 cursor-default'
                                      : 'border-blue-200 bg-white text-blue-700 hover:bg-blue-50 cursor-pointer'
                                  }`}
                                >
                                  {isUndone ? (
                                    <>
                                      <Check className="h-3 w-3" />
                                      <span>{t('已撤销', 'Reverted')}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Undo2 className="h-3 w-3" />
                                      <span>{t('撤销本次改动', 'Undo changes')}</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-100 pt-2 text-[10px] text-slate-400">
                          <span>
                            {t(
                              '数据核自美国教育部官方高校库与高校年报',
                              'Verified against U.S. Dept. of Ed. & official college reports'
                            )}
                          </span>
                          {msg.mode === 'guided' && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-500">
                              {t('规则引导模式', 'Guided mode')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {isLatestAssistant && !isSending && actionPills.length > 0 && (
                      <div
                        className="flex flex-wrap items-center gap-1.5 pl-9"
                        role="group"
                        aria-label={t('可选决策与快捷操作', 'Guided assistant actions')}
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
                                className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300/90 bg-slate-50/80 px-2.5 py-1 text-left text-[11px] font-medium text-slate-500 transition-colors hover:border-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-1 cursor-pointer"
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
                                className="inline-flex items-center gap-1 rounded-full border border-indigo-200/90 bg-indigo-50/70 px-2.5 py-1 text-left text-[11px] font-medium text-indigo-700 transition-colors hover:border-indigo-300 hover:bg-indigo-100/80 hover:text-indigo-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1 cursor-pointer"
                              >
                                <HelpCircle className="h-3 w-3 shrink-0 text-indigo-500" aria-hidden="true" />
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
                                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300/90 bg-amber-50/90 px-2.5 py-1.5 text-left text-[11px] font-semibold text-amber-900 transition-colors hover:border-amber-400 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1 cursor-pointer"
                              >
                                <span>{pillLabel}</span>
                                {showBadge && countText && (
                                  <span className="shrink-0 rounded-full bg-amber-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-amber-950 tabular-nums">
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
                                className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50/80 px-2.5 py-1 text-left text-[11px] font-semibold text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 cursor-pointer"
                              >
                                <span>{pillLabel}</span>
                                <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                              </button>
                            );
                          }

                          const isSplitStyle = pill.kind === 'split' || pill.kind === 'proxy_split';
                          return (
                            <button
                              key={pill.id}
                              type="button"
                              onClick={() => handleActionPillClick(pill)}
                              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-left text-[11px] shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 cursor-pointer ${
                                isSplitStyle
                                  ? 'border-blue-200/90 bg-white font-semibold text-slate-800 hover:border-blue-400 hover:bg-blue-50/75 hover:text-blue-900'
                                  : 'border-slate-200/90 bg-white font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800'
                              }`}
                            >
                              <span>{pillLabel}</span>
                              {showBadge && countText && (
                                <span className="shrink-0 rounded-full border border-blue-100 bg-blue-50/90 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 tabular-nums">
                                  {countText}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {isLatestAssistant && !isSending && actionPills.length === 0 && replies.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pl-9">
                        {replies.map((reply) => {
                          const localizedReply = localizeZhText(language, reply);
                          return (
                            <button
                              key={reply}
                              type="button"
                              onClick={() => handleSend(localizedReply, 'pill')}
                              className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-left text-[11px] font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 cursor-pointer"
                            >
                              {localizedReply}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {isSending && (
              <div className="flex items-start gap-2.5">
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-blue-100 bg-blue-50 text-blue-600">
                  <Sparkles className="h-3.5 w-3.5 animate-pulse" />
                </div>
                <div className="flex-1 rounded-2xl rounded-tl-sm border border-slate-200/90 bg-white px-3.5 py-3 shadow-2xs">
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
                    <span>
                      {t('正在解析条件并核对官方院校数据...', 'Updating filters & checking official school data...')}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {chatError && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>{chatError}</span>
                </div>
                {messages[messages.length - 1]?.role === 'user' && (
                  <button
                    type="button"
                    onClick={handleRetryLast}
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100 cursor-pointer"
                  >
                    {t('重试', 'Retry')}
                  </button>
                )}
              </div>
            )}

            <div ref={messagesEndRef} className="h-1" />
          </div>

          {/* Bottom Composer */}
          <div className="shrink-0 border-t border-slate-200/80 bg-white p-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend(drawerDraft, 'drawer');
              }}
              className="flex items-end gap-2 rounded-xl border border-slate-200/90 bg-slate-50/70 px-3 py-2 transition-all focus-within:border-blue-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-blue-500/15"
            >
              <label htmlFor={drawerInputId} className="sr-only">
                {t('继续用大白话微调筛选或提问', 'Continue refining filters or asking questions')}
              </label>
              <textarea
                ref={drawerTextareaRef}
                id={drawerInputId}
                rows={2}
                value={drawerDraft}
                onChange={(e) => setDrawerDraft(e.target.value)}
                onKeyDown={handleDrawerKeyDown}
                placeholder={t(
                  '继续补充或调整条件、询问术语或对比上方学校（Enter 发送，Shift+Enter 换行）...',
                  'Refine filters, ask about terms, or compare visible schools (Enter to send)...'
                )}
                className="max-h-28 min-h-[2.5rem] flex-1 resize-none bg-transparent text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!drawerDraft.trim() || isSending}
                aria-label={t('发送消息', 'Send message')}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white transition-colors hover:bg-blue-600 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 cursor-pointer"
              >
                {isSending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowUp className="h-3.5 w-3.5" />
                )}
              </button>
            </form>
            <p className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400">
              <span>{t('左侧筛选栏与学校列表可同时操作 · Esc 收起', 'Sidebar & list stay interactive · Esc to close')}</span>
            </p>
          </div>
        </div>
      </dialog>
    </>
  );
}
