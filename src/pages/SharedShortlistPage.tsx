/**
 * @intent: Mobile-first, login-free collaborative family shortlist discussion, reaction/comment board, and versioned co-creation page at /share/:token (PRD-403, PRD-314).
 * @hard-gate: Require zero login, enforce zero outbound external URLs, display only verifiable official metrics, and never mutate original snapshots destructively when co-creating a revised link.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BookmarkPlus,
  Calendar,
  Check,
  Compass,
  Copy,
  Database,
  DollarSign,
  Edit3,
  Eye,
  FileText,
  Filter,
  GraduationCap,
  Heart,
  HelpCircle,
  Home,
  Loader2,
  MapPin,
  MessageSquarePlus,
  MessageSquareText,
  Printer,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Table2,
  Users,
  X,
} from 'lucide-react';
import DataSourceBadge from '../components/DataSourceBadge';
import { AdmissionsFitRuler, BudgetComparisonBar } from '../components/InsightVisuals';
import type {
  AdmissionTier,
  BudgetFit,
  CreateSharedShortlistRequest,
  CreateSharedShortlistResponse,
  ExploreProgramItem,
  FamilyReactionEntry,
  FamilyReactionKind,
  SharedShortlistFeedback,
  SharedShortlistHydratedItem,
  SharedShortlistResponse,
  SubmitSharedShortlistFeedbackRequest,
  TieringSensitivity,
} from '../types/explore';
import { getAltchaHeader } from '../utils/altchaClient';
import {
  BUDGET_META,
  deriveItemsAcademicYear,
  formatAcceptanceRate,
  formatCdsSourceLabel,
  formatControlLabel,
  formatOfficialDataSource,
  formatPercent,
  formatRange,
  formatUniversityPrimaryName,
  formatUsd,
  formatUsdCompact,
  getCdsAuthorityTooltip,
  getOfficialDataAuthorityDetails,
  getTierLabel,
  localize,
  localizeZhText,
  TIER_META,
  type ExploreLanguage,
} from '../utils/exploreDisplay';
import { resolveAidPerspective } from '../utils/exploreFacets';
import { importSharedShortlist } from '../utils/shortlistStore';
import { evaluateBudgetFit, evaluateUniversityTier } from '../utils/tieringEngine';

interface SharedShortlistPageProps {
  language?: ExploreLanguage;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'not_found' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: SharedShortlistResponse };

const FAMILY_AUTHOR_KEY = 'collegeflow:family-author-name:v1';
const FAMILY_CLIENT_ID_KEY = 'collegeflow:family-client-id:v1';

const PRESET_FAMILY_ROLES: ReadonlyArray<{ zh: string; en: string }> = [
  { zh: '爸爸', en: 'Dad' },
  { zh: '妈妈', en: 'Mom' },
  { zh: '孩子', en: 'Student' },
  { zh: '升学顾问', en: 'Counselor' },
];

const REACTION_META: ReadonlyArray<{
  kind: FamilyReactionKind;
  zh: string;
  en: string;
  activeClass: string;
}> = [
  {
    kind: 'LIKE',
    zh: '心动',
    en: 'Love',
    activeClass: 'border-rose-300 bg-rose-50 text-rose-800',
  },
  {
    kind: 'QUESTION',
    zh: '存疑',
    en: 'Question',
    activeClass: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  {
    kind: 'OVER_BUDGET',
    zh: '偏贵',
    en: 'Pricey',
    activeClass: 'border-indigo-300 bg-indigo-50 text-indigo-800',
  },
];

const TIER_ORDER: ReadonlyArray<AdmissionTier> = ['REACH', 'TARGET', 'SAFETY', 'UNRATED'];

const TIER_BAR_CLASS: Record<AdmissionTier, string> = {
  REACH: 'bg-rose-500',
  TARGET: 'bg-indigo-600',
  SAFETY: 'bg-emerald-500',
  UNRATED: 'bg-stone-400',
};

const TIER_ACTIVE_RING: Record<AdmissionTier, string> = {
  REACH: 'ring-2 ring-rose-500 ring-offset-1 shadow-sm',
  TARGET: 'ring-2 ring-indigo-600 ring-offset-1 shadow-sm',
  SAFETY: 'ring-2 ring-emerald-500 ring-offset-1 shadow-sm',
  UNRATED: 'ring-2 ring-stone-500 ring-offset-1 shadow-sm',
};

const BUDGET_FILTER_ORDER: ReadonlyArray<BudgetFit> = ['WITHIN', 'STRETCH', 'OVER', 'UNKNOWN'];

const BUDGET_ACTIVE_RING: Record<BudgetFit, string> = {
  WITHIN: 'ring-2 ring-emerald-500 ring-offset-1',
  STRETCH: 'ring-2 ring-amber-500 ring-offset-1',
  OVER: 'ring-2 ring-rose-500 ring-offset-1',
  UNKNOWN: 'ring-2 ring-stone-500 ring-offset-1',
};

const BUDGET_FILTER_LABELS: Record<BudgetFit, { zh: string; en: string }> = {
  WITHIN: { zh: '预算内', en: 'Within budget' },
  STRETCH: { zh: '略超预算', en: 'Stretch' },
  OVER: { zh: '超预算', en: 'Over budget' },
  UNKNOWN: { zh: '缺完整费用', en: 'Incomplete COA' },
};

const EMPTY_TIER_ADVICE: Record<AdmissionTier, { zh: string; en: string }> = {
  TARGET: {
    zh: '建议补充 2–3 所录取把握适中的匹配校，衔接冲刺与保底梯队。',
    en: 'Consider adding 2–3 Target schools with balanced admission odds to bridge Reach and Safety tiers.',
  },
  SAFETY: {
    zh: '建议至少补充 1–2 所录取率更高、费用可控的保底校托底。',
    en: 'Consider adding 1–2 higher-acceptance, budget-friendly Safety schools to anchor your list.',
  },
  REACH: {
    zh: '如希望尝试更高目标，可适当加入 1–2 所冲刺校。',
    en: 'Add 1–2 Reach schools if you want ambitious upside targets.',
  },
  UNRATED: {
    zh: '当前清单中没有待评估院校，所有学校均已完成梯队划分。',
    en: 'All schools in this shortlist already have an assigned tier.',
  },
};

const SENSITIVITY_LABELS: Record<TieringSensitivity, { zh: string; en: string }> = {
  CONSERVATIVE: { zh: '保守', en: 'Conservative' },
  BALANCED: { zh: '均衡', en: 'Balanced' },
  AGGRESSIVE: { zh: '积极', en: 'Aggressive' },
};

const CO_CREATE_TIER_OPTIONS: ReadonlyArray<{
  value: Exclude<AdmissionTier, 'UNRATED'>;
  zh: string;
  en: string;
}> = [
  { value: 'REACH', zh: '冲刺', en: 'Reach' },
  { value: 'TARGET', zh: '匹配', en: 'Target' },
  { value: 'SAFETY', zh: '保底', en: 'Safety' },
];

function getOrCreateClientId(): string {
  if (typeof window === 'undefined') return 'anon-client';
  try {
    const existing = window.localStorage.getItem(FAMILY_CLIENT_ID_KEY);
    if (existing && existing.trim()) return existing.trim();
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `cf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    window.localStorage.setItem(FAMILY_CLIENT_ID_KEY, created);
    return created;
  } catch {
    return 'anon-client';
  }
}

function loadSavedAuthorName(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(FAMILY_AUTHOR_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveAuthorName(name: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FAMILY_AUTHOR_KEY, name);
  } catch {
    // Ignore storage errors
  }
}

function buildExploreSuggestionUrl(
  tier: AdmissionTier | null,
  annualBudgetUsd: number | null | undefined
): string {
  const params = new URLSearchParams();
  if (annualBudgetUsd != null && Number.isFinite(annualBudgetUsd) && annualBudgetUsd > 0) {
    params.set('maxCoa', String(Math.round(annualBudgetUsd)));
  }
  if (tier === 'SAFETY') {
    params.set('sort', 'accept_desc');
  } else if (tier === 'REACH') {
    params.set('onlyRanked', 'true');
  }
  const query = params.toString();
  return query ? `/explore?${query}` : '/explore';
}

async function copyUrlWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to execCommand
    }
  }
  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}

function formatCreatedDate(iso: string, language: ExploreLanguage): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'zh-CN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

function formatShortTime(iso: string, language: ExploreLanguage): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function formatTestRange(item: SharedShortlistHydratedItem): string | null {
  const sat = formatRange(item.admissions.satTotal25, item.admissions.satTotal75);
  const act = formatRange(item.admissions.actComposite25, item.admissions.actComposite75);
  if (sat && act) return `SAT ${sat} / ACT ${act}`;
  if (sat) return `SAT ${sat}`;
  if (act) return `ACT ${act}`;
  return null;
}

function extractTopProgramFamilies(
  programs: ExploreProgramItem[],
  language: ExploreLanguage
): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const prog of programs) {
    const key = prog.cip2 || prog.familyNameEn || prog.displayTitle;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const label =
      language === 'en'
        ? prog.familyNameEn || prog.displayTitle
        : localizeZhText(language, prog.familyNameZh || prog.displayTitle);
    if (label) labels.push(label);
    if (labels.length >= 4) break;
  }
  return labels;
}

export default function SharedShortlistPage({ language = 'zh' }: SharedShortlistPageProps) {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const t = (zh: string, en: string) => localize(language, zh, en);
  const missingLabel = t('暂无官方数据', 'Not reported');
  const aidPerspective = resolveAidPerspective(null, language);

  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [copied, setCopied] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(null);
  const [activeTierFilter, setActiveTierFilter] = useState<AdmissionTier | null>(null);
  const [activeBudgetFilter, setActiveBudgetFilter] = useState<BudgetFit | null>(null);

  const [authorName, setAuthorName] = useState<string>(() => loadSavedAuthorName());
  const [clientId, setClientId] = useState<string>(() => getOrCreateClientId());
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [submittingReactionKey, setSubmittingReactionKey] = useState<string | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [generalCommentDraft, setGeneralCommentDraft] = useState('');
  const [submittingCommentKey, setSubmittingCommentKey] = useState<string | null>(null);

  const persistClientId = useCallback((nextId: string) => {
    const clean = nextId.trim();
    if (!clean) return;
    setClientId(clean);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(FAMILY_CLIENT_ID_KEY, clean);
      }
    } catch {
      // Ignore storage write failures
    }
  }, []);

  const [coCreateMode, setCoCreateMode] = useState(false);
  const [coCreateTitle, setCoCreateTitle] = useState('');
  const [coCreateTiers, setCoCreateTiers] = useState<Record<string, Exclude<AdmissionTier, 'UNRATED'>>>({});
  const [coCreateNotes, setCoCreateNotes] = useState<Record<string, string>>({});
  const [savingRevision, setSavingRevision] = useState(false);
  const [revisionError, setRevisionError] = useState<string | null>(null);

  const copyTimerRef = useRef<number | null>(null);
  const tierSectionsRef = useRef<HTMLDivElement | null>(null);
  const authorInputRef = useRef<HTMLInputElement | null>(null);

  const updateAuthor = (val: string) => {
    const trimmed = val.slice(0, 24);
    setAuthorName(trimmed);
    saveAuthorName(trimmed);
    if (trimmed.trim()) setFeedbackError(null);
  };

  const loadShortlist = useCallback(
    (signal?: AbortSignal) => {
      if (!token || !token.trim()) {
        setState({ status: 'not_found' });
        return;
      }

      setState({ status: 'loading' });
      fetch(`/api/explore/shortlists/${encodeURIComponent(token.trim())}`, {
        signal,
        credentials: 'include',
      })
        .then(async (res) => {
          if (res.status === 404) {
            setState({ status: 'not_found' });
            return;
          }
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          const data = (await res.json()) as SharedShortlistResponse;
          if (data.viewerClientId) {
            persistClientId(data.viewerClientId);
          }
          setState({ status: 'ready', data });
        })
        .catch((err) => {
          if (signal?.aborted) return;
          setState({
            status: 'error',
            message: err instanceof Error ? err.message : 'Failed to load shared shortlist',
          });
        });
    },
    [token]
  );

  useEffect(() => {
    setImportedCount(null);
    setActiveTierFilter(null);
    setActiveBudgetFilter(null);
    setCoCreateMode(false);
    setRevisionError(null);
    const controller = new AbortController();
    loadShortlist(controller.signal);
    return () => controller.abort();
  }, [loadShortlist]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const ensureAuthorReady = (): string | null => {
    const clean = authorName.trim();
    if (!clean) {
      setFeedbackError(
        t('请先在上方点选或输入你的家庭称呼（如 爸爸 / 妈妈 / 孩子）再表态或留言。', 'Please pick or type your family role (e.g., Dad, Mom, Student) above first.')
      );
      authorInputRef.current?.focus();
      return null;
    }
    return clean;
  };

  const handleToggleReaction = async (universityId: string, reaction: FamilyReactionKind) => {
    if (state.status !== 'ready' || !token) return;
    const cleanAuthor = ensureAuthorReady();
    if (!cleanAuthor) return;

    const busyKey = `${universityId}:${reaction}`;
    setSubmittingReactionKey(busyKey);
    setFeedbackError(null);

    const payload: SubmitSharedShortlistFeedbackRequest = {
      action: 'react',
      authorName: cleanAuthor,
      clientId,
      universityId,
      reaction,
    };

    try {
      const altchaHeaders = await getAltchaHeader();
      const res = await fetch(`/api/explore/shortlists/${encodeURIComponent(token)}/feedback`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...altchaHeaders },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        feedback: SharedShortlistFeedback;
        viewerClientId?: string;
      };
      if (json.viewerClientId) {
        persistClientId(json.viewerClientId);
      }
      setState((prev) =>
        prev.status === 'ready'
          ? { ...prev, data: { ...prev.data, feedback: json.feedback } }
          : prev
      );
    } catch {
      setFeedbackError(t('表态提交失败，请稍后重试。', 'Unable to save reaction. Please retry.'));
    } finally {
      setSubmittingReactionKey(null);
    }
  };

  const handlePostComment = async (universityId: string | null) => {
    if (state.status !== 'ready' || !token) return;
    const cleanAuthor = ensureAuthorReady();
    if (!cleanAuthor) return;

    const rawBody = universityId ? commentDrafts[universityId] ?? '' : generalCommentDraft;
    const cleanBody = rawBody.trim();
    if (!cleanBody) return;

    const busyKey = universityId ?? '__general__';
    setSubmittingCommentKey(busyKey);
    setFeedbackError(null);

    const payload: SubmitSharedShortlistFeedbackRequest = {
      action: 'comment',
      authorName: cleanAuthor,
      clientId,
      universityId,
      body: cleanBody,
    };

    try {
      const altchaHeaders = await getAltchaHeader();
      const res = await fetch(`/api/explore/shortlists/${encodeURIComponent(token)}/feedback`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...altchaHeaders },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        feedback: SharedShortlistFeedback;
        viewerClientId?: string;
      };
      if (json.viewerClientId) {
        persistClientId(json.viewerClientId);
      }
      setState((prev) =>
        prev.status === 'ready'
          ? { ...prev, data: { ...prev.data, feedback: json.feedback } }
          : prev
      );
      if (universityId) {
        setCommentDrafts((prev) => ({ ...prev, [universityId]: '' }));
      } else {
        setGeneralCommentDraft('');
      }
    } catch {
      setFeedbackError(t('留言发送失败，请稍后重试。', 'Unable to post comment. Please retry.'));
    } finally {
      setSubmittingCommentKey(null);
    }
  };

  const enterCoCreateMode = () => {
    if (state.status !== 'ready') return;
    const authorSuffix = authorName.trim() ? ` (${authorName.trim()}${t('修订版', ' Revision')})` : t('（家庭共创版）', ' (Co-Created)');
    setCoCreateTitle(`${state.data.title}${authorSuffix}`.slice(0, 80));
    const tiers: Record<string, Exclude<AdmissionTier, 'UNRATED'>> = {};
    const notes: Record<string, string> = {};
    for (const item of state.data.items) {
      if (item.effectiveTier !== 'UNRATED') {
        tiers[item.universityId] = item.effectiveTier;
      }
      notes[item.universityId] = item.note;
    }
    setCoCreateTiers(tiers);
    setCoCreateNotes(notes);
    setRevisionError(null);
    setCoCreateMode(true);
  };

  const handleSaveRevisedShareLink = async () => {
    if (state.status !== 'ready') return;
    setSavingRevision(true);
    setRevisionError(null);

    const payload: CreateSharedShortlistRequest = {
      title: coCreateTitle.trim() || state.data.title,
      familySummary: state.data.familySummary,
      background: state.data.background,
      items: state.data.items.map((item) => ({
        universityId: item.universityId,
        manualTier: coCreateTiers[item.universityId] ?? item.manualTier ?? null,
        note: (coCreateNotes[item.universityId] ?? item.note).trim(),
      })),
    };

    try {
      const altchaHeaders = await getAltchaHeader();
      const res = await fetch('/api/explore/shortlists/share', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...altchaHeaders,
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => null)) as
        | CreateSharedShortlistResponse
        | { message?: string }
        | null;
      if (!res.ok || !body || !('sharePath' in body)) {
        throw new Error(
          (body && 'message' in body && body.message) ||
            t('生成新版分享链接失败', 'Failed to save revised shortlist link')
        );
      }
      setCoCreateMode(false);
      navigate(body.sharePath);
    } catch (err) {
      setRevisionError(
        err instanceof Error ? err.message : t('保存新版链接失败', 'Failed to create revised link')
      );
    } finally {
      setSavingRevision(false);
    }
  };

  const itemsAcademicYear = useMemo(
    () => (state.status === 'ready' ? deriveItemsAcademicYear(state.data.items) : null),
    [state]
  );

  const enrichedItems = useMemo(() => {
    if (state.status !== 'ready') return [];
    const bg = state.data.background ?? {};
    return state.data.items.map((item) => ({
      item,
      tierAssessment: item.tierAssessment ?? evaluateUniversityTier(item, bg),
      budgetAssessment: item.budgetAssessment ?? evaluateBudgetFit(item, bg),
    }));
  }, [state]);

  const filteredEntries = useMemo(
    () =>
      enrichedItems.filter((entry) => {
        if (activeTierFilter !== null && entry.item.effectiveTier !== activeTierFilter) {
          return false;
        }
        if (activeBudgetFilter !== null && entry.budgetAssessment.fit !== activeBudgetFilter) {
          return false;
        }
        return true;
      }),
    [enrichedItems, activeTierFilter, activeBudgetFilter]
  );

  const groupedByTier = useMemo(() => {
    const groups: Record<AdmissionTier, typeof enrichedItems> = {
      REACH: [],
      TARGET: [],
      SAFETY: [],
      UNRATED: [],
    };
    for (const entry of filteredEntries) {
      groups[entry.item.effectiveTier].push(entry);
    }
    return groups;
  }, [filteredEntries]);

  const budgetCounts = useMemo(() => {
    const counts: Record<BudgetFit, number> = {
      WITHIN: 0,
      STRETCH: 0,
      OVER: 0,
      UNKNOWN: 0,
    };
    for (const entry of enrichedItems) {
      counts[entry.budgetAssessment.fit] += 1;
    }
    return counts;
  }, [enrichedItems]);

  const scrollToTierSections = useCallback(() => {
    window.requestAnimationFrame(() => {
      tierSectionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  const handleToggleTierFilter = useCallback(
    (tier: AdmissionTier) => {
      setActiveTierFilter((prev) => {
        const next = prev === tier ? null : tier;
        if (next !== null) scrollToTierSections();
        return next;
      });
    },
    [scrollToTierSections]
  );

  const handleToggleBudgetFilter = useCallback(
    (fit: BudgetFit) => {
      setActiveBudgetFilter((prev) => {
        const next = prev === fit ? null : fit;
        if (next !== null) scrollToTierSections();
        return next;
      });
    },
    [scrollToTierSections]
  );

  const clearFilters = useCallback(() => {
    setActiveTierFilter(null);
    setActiveBudgetFilter(null);
  }, []);

  const handleCopyShareLink = async () => {
    if (typeof window === 'undefined') return;
    const ok = await copyUrlWithFallback(window.location.href);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 2200);
  };

  const handleImport = () => {
    if (state.status !== 'ready') return;
    importSharedShortlist(state.data.items, state.data.background, 'merge');
    setImportedCount(state.data.items.length);
  };

  if (state.status === 'loading') {
    return (
      <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
        <div className="animate-pulse rounded-2xl border border-stone-200 bg-white p-6 shadow-2xs">
          <div className="h-5 w-64 rounded-full bg-stone-200" />
          <div className="mt-4 h-8 w-80 rounded-lg bg-stone-200" />
          <div className="mt-3 h-4 w-full max-w-xl rounded bg-stone-100" />
        </div>
      </div>
    );
  }

  if (state.status === 'not_found') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
        <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center shadow-2xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-stone-500">
            <FileText className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-extrabold text-stone-900">
            {t('找不到该分享清单，链接可能无效', 'Shared shortlist not found')}
          </h1>
          <p className="mt-2 text-sm text-stone-500">
            {t(
              '请检查分享链接是否完整，或直接前往院校工作台创建并分享新的家庭选校讨论单。',
              'The link may be invalid or incomplete. Browse U.S. universities and create a new shortlist anytime.'
            )}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-50"
            >
              <Home className="h-4 w-4" />
              {t('返回对话首页', 'Back to Home')}
            </Link>
            <Link
              to="/explore"
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-indigo-800"
            >
              <Compass className="h-4 w-4" />
              {t('前往院校工作台', 'Explore Universities')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-2xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <AlertCircle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-extrabold text-stone-900">
            {t('暂时无法加载分享清单', 'Unable to load shared shortlist')}
          </h1>
          <p className="mt-2 text-xs text-stone-500">{state.message}</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => loadShortlist()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-stone-800 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
              {t('重新加载', 'Try Again')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { data } = state;
  const { background, tierSummary } = data;
  const feedback: SharedShortlistFeedback = data.feedback ?? {
    reactionsByUniversity: {},
    comments: [],
  };
  const generalComments = feedback.comments.filter((c) => !c.universityId);
  const commentsByUni = new Map<string, typeof feedback.comments>();
  for (const c of feedback.comments) {
    if (!c.universityId) continue;
    const list = commentsByUni.get(c.universityId) ?? [];
    list.push(c);
    commentsByUni.set(c.universityId, list);
  }

  const hasBudget = background?.annualBudgetUsd != null;
  const balanceHints =
    language === 'en'
      ? data.balanceHintsEn
      : data.balanceHintsZh.map((hint) => localizeZhText(language, hint));
  const visibleTiers =
    tierSummary.UNRATED > 0
      ? TIER_ORDER
      : (['REACH', 'TARGET', 'SAFETY'] as ReadonlyArray<AdmissionTier>);
  const totalCount = Math.max(tierSummary.total, data.items.length);
  const sensitivityKey: TieringSensitivity = background?.sensitivity ?? 'BALANCED';
  const hasActiveFilter = activeTierFilter !== null || activeBudgetFilter !== null;
  const activeFilterSummary = [
    activeTierFilter !== null ? getTierLabel(activeTierFilter, language) : null,
    activeBudgetFilter !== null
      ? t(BUDGET_FILTER_LABELS[activeBudgetFilter].zh, BUDGET_FILTER_LABELS[activeBudgetFilter].en)
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const hasAnyBackgroundPill =
    background != null &&
    (background.sat != null ||
      background.act != null ||
      background.annualBudgetUsd != null ||
      background.sensitivity != null);

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6 lg:px-8 print:max-w-none print:space-y-4 print:px-2 print:py-2">
      <header className="rounded-2xl border border-stone-200/90 bg-white p-5 shadow-2xs sm:p-6 print:rounded-xl print:p-4 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 font-semibold text-indigo-800">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{t('家庭免登录协作讨论单', 'No-Login Family Discussion Shortlist')}</span>
            </div>
            <DataSourceBadge
              variant="pill"
              align="left"
              language={language}
              academicYear={itemsAcademicYear}
              suffixText={t('核验', 'Verified')}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5 text-stone-400" />
              {formatCreatedDate(data.createdAt, language)}
            </span>
            <span className="inline-flex items-center gap-1 print:hidden">
              <Eye className="h-3.5 w-3.5 text-stone-400" />
              {t(`已查看 ${data.viewCount} 次`, `${data.viewCount} views`)}
            </span>
          </div>
        </div>

        <h1 className="font-editorial mt-4 text-2xl font-bold tracking-tight text-stone-900 sm:text-3xl print:text-xl">
          {data.title}
        </h1>

        {data.familySummary && (
          <p className="mt-3 rounded-xl border border-stone-200/80 bg-stone-50/80 px-4 py-3 text-sm leading-relaxed text-stone-700">
            {data.familySummary}
          </p>
        )}

        {hasAnyBackgroundPill && background && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-stone-500">
              {t('参考评估背景', 'Reference Profile')}:
            </span>
            {background.sat != null && (
              <span className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 font-mono font-semibold text-stone-800 tabular-nums">
                SAT {background.sat}
              </span>
            )}
            {background.act != null && (
              <span className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 font-mono font-semibold text-stone-800 tabular-nums">
                ACT {background.act}
              </span>
            )}
            {background.annualBudgetUsd != null && (
              <span className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 font-mono font-semibold text-stone-800 tabular-nums">
                {t('年度预算', 'Annual Budget')} {formatUsd(background.annualBudgetUsd)}
              </span>
            )}
            <span className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 font-medium text-stone-700">
              {t('分档口径', 'Tiering')}:{' '}
              {t(SENSITIVITY_LABELS[sensitivityKey].zh, SENSITIVITY_LABELS[sensitivityKey].en)}
            </span>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-4 print:hidden">
          <button
            type="button"
            onClick={handleCopyShareLink}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
              copied
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-stone-200 bg-white text-stone-700 hover:border-stone-300 hover:bg-stone-50'
            }`}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? t('已复制链接', 'Copied') : t('复制分享链接', 'Copy Link')}</span>
          </button>

          <button
            type="button"
            onClick={() => (coCreateMode ? setCoCreateMode(false) : enterCoCreateMode())}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
              coCreateMode
                ? 'border-indigo-400 bg-indigo-50 text-indigo-900'
                : 'border-indigo-200 bg-indigo-50/70 text-indigo-900 hover:bg-indigo-100'
            }`}
          >
            <Edit3 className="h-3.5 w-3.5 text-indigo-600" />
            <span>
              {coCreateMode
                ? t('退出梯队修订模式', 'Cancel Co-Create')
                : t('微调梯队并另存新版链接', 'Co-Create Revised Link')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-50 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            {t('打印 / PDF', 'Print / PDF')}
          </button>

          <button
            type="button"
            onClick={handleImport}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-indigo-800 cursor-pointer"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            {t('导入到我的选校单', 'Import to My Shortlist')}
          </button>

          {importedCount !== null && (
            <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              <span>
                {t(
                  `已导入 ${importedCount} 所院校到本地选校单`,
                  `Imported ${importedCount} schools`
                )}
              </span>
              <Link
                to="/explore"
                className="inline-flex items-center gap-0.5 text-indigo-700 underline underline-offset-2 hover:text-indigo-800"
              >
                {t('去院校工作台', 'Open Explore')}
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          )}
        </div>
      </header>

      {coCreateMode && (
        <section className="rounded-2xl border-2 border-indigo-300 bg-indigo-50/60 p-4 shadow-xs sm:p-5 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-indigo-950 sm:text-sm">
                <Sparkles className="h-4 w-4 text-indigo-600" />
                <span>
                  {t(
                    '家庭梯度共创模式：在下方卡片中直接切换冲刺/匹配/保底或修改备注，完成后生成独立新版分享链接（原链接保持不变）',
                    'Family Co-Creation Mode: Adjust tiers or notes on any card below and publish a new share URL without altering the original.'
                  )}
                </span>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <label className="text-xs font-semibold text-stone-700">
                  {t('新版清单标题：', 'Revised Title:')}
                </label>
                <input
                  type="text"
                  value={coCreateTitle}
                  onChange={(e) => setCoCreateTitle(e.target.value.slice(0, 80))}
                  className="w-full max-w-md rounded-xl border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCoCreateMode(false)}
                className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
              >
                {t('取消', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={savingRevision}
                onClick={() => void handleSaveRevisedShareLink()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-indigo-800 disabled:opacity-50 cursor-pointer"
              >
                {savingRevision && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{t('生成新版分享链接', 'Publish Revised Link')}</span>
              </button>
            </div>
          </div>
          {revisionError && (
            <p className="mt-2 text-xs font-semibold text-rose-700">{revisionError}</p>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-2xs sm:px-5 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-stone-800">
              <Users className="h-4 w-4 text-indigo-600" />
              <span>{t('你的家庭身份（免登录表态/留言）：', 'Your Family Role (No login):')}</span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESET_FAMILY_ROLES.map((role) => {
                const label = t(role.zh, role.en);
                const active = authorName.trim() === label;
                return (
                  <button
                    key={role.en}
                    type="button"
                    onClick={() => updateAuthor(label)}
                    className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'border-indigo-600 bg-indigo-700 text-white'
                        : 'border-stone-200 bg-stone-50 text-stone-700 hover:border-indigo-300 hover:bg-indigo-50/60'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <input
            ref={authorInputRef}
            type="text"
            value={authorName}
            onChange={(e) => updateAuthor(e.target.value)}
            placeholder={t('或输入自定义称呼（如：二姨 / 大表哥）', 'Or enter custom name...')}
            aria-label={t('家庭成员称呼', 'Family member name')}
            className="w-full max-w-[230px] rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-1.5 text-xs text-stone-900 placeholder:text-stone-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
          />
        </div>

        {feedbackError && (
          <div className="mt-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
            {feedbackError}
          </div>
        )}
      </section>

      <section className="break-inside-avoid rounded-2xl border border-stone-200/90 bg-white p-5 shadow-2xs sm:p-6 print:rounded-xl print:p-4 print:shadow-none">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-bold text-stone-900">
            {t('选校组合梯度总览', 'Portfolio Balance Overview')}
          </h2>
          <span className="font-mono text-xs font-semibold text-stone-500 tabular-nums">
            {t(`共 ${totalCount} 所院校`, `${totalCount} institutions total`)}
          </span>
        </div>

        <div
          className={`mt-4 grid grid-cols-2 gap-3 ${
            visibleTiers.length === 4 ? 'sm:grid-cols-4' : 'sm:grid-cols-3'
          }`}
        >
          {visibleTiers.map((tier) => {
            const meta = TIER_META[tier];
            const count = tierSummary[tier];
            const pct = totalCount > 0 ? Math.round((count / totalCount) * 100) : 0;
            const isSelected = activeTierFilter === tier;

            return (
              <button
                key={tier}
                type="button"
                aria-pressed={isSelected}
                onClick={() => handleToggleTierFilter(tier)}
                className={`group flex flex-col justify-between rounded-xl border px-4 py-3 text-left transition-all hover:-translate-y-0.5 hover:shadow-sm focus:outline-none cursor-pointer print:hover:translate-y-0 print:hover:shadow-none ${meta.sectionClass} ${
                  isSelected ? TIER_ACTIVE_RING[tier] : ''
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-stone-700">
                    <span className="inline-flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-full ${meta.dotClass}`} />
                      <span>{getTierLabel(tier, language)}</span>
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2 tabular-nums">
                    <span className="font-mono text-2xl font-extrabold text-stone-900">
                      {count}
                    </span>
                    <span className="text-xs text-stone-500">
                      {t('所', 'schools')} · {pct}%
                    </span>
                  </div>
                </div>
                <div className="mt-2 text-[11px] font-medium text-stone-500 transition-colors group-hover:text-stone-800 print:hidden">
                  {isSelected
                    ? t('已选中 · 再次点击显示全部', 'Selected · click to show all')
                    : count > 0
                      ? t('点击筛选并查看 →', 'Click to filter →')
                      : t('点击查看补充建议 →', 'Click for suggestions →')}
                </div>
              </button>
            );
          })}
        </div>

        {totalCount > 0 && (
          <div
            className="mt-4 flex h-3.5 w-full overflow-hidden rounded-full bg-stone-100"
            aria-label={t('梯队比例分布条', 'Tier distribution bar')}
          >
            {TIER_ORDER.map((tier) => {
              const count = tierSummary[tier];
              if (count <= 0) return null;
              const isSelected = activeTierFilter === tier;
              const isDimmed = activeTierFilter !== null && !isSelected;

              return (
                <button
                  key={tier}
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={t(
                    `按${getTierLabel(tier, language)}筛选（${count} 所）`,
                    `Filter by ${getTierLabel(tier, language)} (${count})`
                  )}
                  onClick={() => handleToggleTierFilter(tier)}
                  style={{ width: `${(count / totalCount) * 100}%` }}
                  className={`${TIER_BAR_CLASS[tier]} h-full transition-all cursor-pointer ${
                    isDimmed ? 'opacity-35 hover:opacity-75' : 'hover:brightness-95'
                  }`}
                  title={`${getTierLabel(tier, language)}: ${count}`}
                />
              );
            })}
          </div>
        )}

        {hasBudget && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs tabular-nums">
            <span className="font-semibold text-stone-500">
              {t('预算匹配统计', 'Budget Fit Summary')}:
            </span>
            {BUDGET_FILTER_ORDER.map((fit) => {
              const count = budgetCounts[fit];
              if (fit === 'UNKNOWN' && count === 0) return null;
              const isSelected = activeBudgetFilter === fit;
              const label = t(BUDGET_FILTER_LABELS[fit].zh, BUDGET_FILTER_LABELS[fit].en);

              return (
                <button
                  key={fit}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleToggleBudgetFilter(fit)}
                  className={`rounded-full border px-2.5 py-0.5 font-semibold transition-all hover:brightness-95 cursor-pointer ${BUDGET_META[fit].badgeClass} ${
                    isSelected ? BUDGET_ACTIVE_RING[fit] : ''
                  }`}
                >
                  {language === 'en' ? `${label}: ${count}` : `${label} ${count} 所`}
                </button>
              );
            })}
          </div>
        )}

        {balanceHints.length > 0 && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs leading-relaxed text-amber-900">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <ul className="space-y-1">
                {balanceHints.map((hint, idx) => (
                  <li key={idx}>{hint}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>

      <div ref={tierSectionsRef} className="scroll-mt-24 space-y-6 print:space-y-4">
        {hasActiveFilter && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-xs print:hidden">
            <div className="flex flex-wrap items-center gap-2 font-semibold text-stone-800">
              <Filter className="h-3.5 w-3.5 text-indigo-600" />
              <span>
                {t(
                  `当前筛选：${activeFilterSummary}（${filteredEntries.length} 所）`,
                  `Filtered by: ${activeFilterSummary} (${filteredEntries.length})`
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-50 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              {t(`显示全部 (${totalCount} 所)`, `Show All (${totalCount})`)}
            </button>
          </div>
        )}

        {hasActiveFilter && filteredEntries.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-6 text-center shadow-2xs sm:p-8">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-stone-100 text-stone-600">
              <Compass className="h-5 w-5" />
            </div>
            {activeTierFilter !== null ? (
              <>
                <h3 className="mt-3.5 text-base font-extrabold text-stone-900">
                  {activeBudgetFilter !== null && tierSummary[activeTierFilter] > 0
                    ? t(
                        `当前没有同时满足「${activeFilterSummary}」的院校`,
                        `No schools match "${activeFilterSummary}"`
                      )
                    : t(
                        `当前选校单暂无「${getTierLabel(activeTierFilter, language)}」院校`,
                        `0 ${getTierLabel(activeTierFilter, language)} schools in this shortlist`
                      )}
                </h3>
                <p className="mx-auto mt-2 max-w-lg text-xs leading-relaxed text-stone-600 sm:text-sm">
                  {t(
                    EMPTY_TIER_ADVICE[activeTierFilter].zh,
                    EMPTY_TIER_ADVICE[activeTierFilter].en
                  )}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5 print:hidden">
                  <Link
                    to={buildExploreSuggestionUrl(activeTierFilter, background?.annualBudgetUsd)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-indigo-800"
                  >
                    <span>
                      {t(
                        `去院校工作台补充${getTierLabel(activeTierFilter, language, true)}院校 →`,
                        `Find ${getTierLabel(activeTierFilter, language, true)} schools in Explore →`
                      )}
                    </span>
                  </Link>
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-4 py-2 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-50 cursor-pointer"
                  >
                    {t(`返回查看全部 (${totalCount} 所)`, `Back to All (${totalCount})`)}
                  </button>
                </div>
              </>
            ) : (
              activeBudgetFilter !== null && (
                <>
                  <h3 className="mt-3.5 text-base font-extrabold text-stone-900">
                    {t(
                      `当前选校单暂无「${t(
                        BUDGET_FILTER_LABELS[activeBudgetFilter].zh,
                        BUDGET_FILTER_LABELS[activeBudgetFilter].en
                      )}」院校`,
                      `0 "${BUDGET_FILTER_LABELS[activeBudgetFilter].en}" schools in this shortlist`
                    )}
                  </h3>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5 print:hidden">
                    <Link
                      to={buildExploreSuggestionUrl(null, background?.annualBudgetUsd)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-indigo-800"
                    >
                      <span>{t('去院校工作台筛选预算内学校 →', 'Find within-budget schools →')}</span>
                    </Link>
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-4 py-2 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-50 cursor-pointer"
                    >
                      {t(`返回查看全部 (${totalCount} 所)`, `Back to All (${totalCount})`)}
                    </button>
                  </div>
                </>
              )
            )}
          </div>
        ) : (
          TIER_ORDER.map((tier) => {
            const entries = groupedByTier[tier];
            if (entries.length === 0) return null;
            const meta = TIER_META[tier];

            return (
              <section key={tier} className="space-y-3">
                <div className="flex items-center gap-2">
                  <span className={`h-3 w-3 rounded-full ${meta.dotClass}`} />
                  <h2 className="text-base font-extrabold text-stone-900">
                    {getTierLabel(tier, language)}
                  </h2>
                  <span className="rounded-full bg-stone-200/80 px-2.5 py-0.5 font-mono text-xs font-semibold text-stone-700 tabular-nums">
                    {entries.length}
                  </span>
                </div>

                <div className="grid gap-4 md:grid-cols-2 print:grid-cols-2 print:gap-3">
                  {entries.map(({ item, tierAssessment, budgetAssessment }) => {
                    const primaryName = formatUniversityPrimaryName(item, language);
                    const locationText = [item.city, item.state].filter(Boolean).join(', ');
                    const testRange = formatTestRange(item);
                    const acceptStr = formatAcceptanceRate(item.admissions.acceptanceRate);
                    const coaStr = formatUsd(item.cost.estimatedOutOfStateCoa);
                    const gradStr = formatPercent(item.outcomes.gradRate6yr);
                    const programFamilies = extractTopProgramFamilies(item.topPrograms ?? [], language);
                    const rawSummary =
                      language === 'en'
                        ? tierAssessment.rawSummaryEn
                        : localizeZhText(language, tierAssessment.rawSummaryZh);
                    const noteText = item.note.trim();

                    const uniReactions: FamilyReactionEntry[] =
                      feedback.reactionsByUniversity[item.universityId] ?? [];
                    const uniComments = commentsByUni.get(item.universityId) ?? [];
                    const commentDraft = commentDrafts[item.universityId] ?? '';

                    return (
                      <article
                        key={item.universityId}
                        className="flex break-inside-avoid flex-col justify-between rounded-2xl border border-stone-200/90 bg-white p-5 shadow-2xs print:rounded-xl print:p-3.5 print:shadow-none"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <Link
                                to={`/university/${item.universityId}`}
                                className="text-base font-extrabold text-stone-900 transition-colors hover:text-indigo-700"
                              >
                                {primaryName}
                              </Link>
                              {language !== 'en' && item.nameZh && (
                                <p className="mt-0.5 truncate text-xs text-stone-500">
                                  {item.nameEn}
                                </p>
                              )}
                              <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-stone-500">
                                {locationText && (
                                  <span className="inline-flex items-center gap-1">
                                    <MapPin className="h-3 w-3 text-stone-400" />
                                    {locationText}
                                  </span>
                                )}
                                <span>{formatControlLabel(item.controlType, language)}</span>
                                {item.rankingUsNews != null && (
                                  <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-stone-800 tabular-nums">
                                    US News #{item.rankingUsNews}
                                  </span>
                                )}
                                {item.provenance.hasCdsData && (
                                  <span
                                    title={getCdsAuthorityTooltip(language)}
                                    className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700"
                                  >
                                    <ShieldCheck className="h-3 w-3" />
                                    {formatCdsSourceLabel(language, null, true)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${meta.badgeClass}`}
                            >
                              {getTierLabel(item.effectiveTier, language)}
                            </span>
                            {hasBudget && (
                              <span
                                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${BUDGET_META[budgetAssessment.fit].badgeClass}`}
                              >
                                {language === 'en'
                                  ? budgetAssessment.labelEn
                                  : localizeZhText(language, budgetAssessment.labelZh)}
                              </span>
                            )}
                          </div>

                          {coCreateMode && (
                            <div className="mt-3 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 space-y-2 print:hidden">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-indigo-900">
                                  {t('调整梯队：', 'Adjust Tier:')}
                                </span>
                                <div className="inline-flex rounded-lg border border-indigo-200 bg-white p-0.5 text-[11px] font-semibold">
                                  {CO_CREATE_TIER_OPTIONS.map((opt) => {
                                    const current =
                                      coCreateTiers[item.universityId] ??
                                      (item.effectiveTier !== 'UNRATED' ? item.effectiveTier : 'TARGET');
                                    return (
                                      <button
                                        key={opt.value}
                                        type="button"
                                        onClick={() =>
                                          setCoCreateTiers((prev) => ({
                                            ...prev,
                                            [item.universityId]: opt.value,
                                          }))
                                        }
                                        className={`rounded-md px-2 py-0.5 transition-colors cursor-pointer ${
                                          current === opt.value
                                            ? 'bg-indigo-700 text-white'
                                            : 'text-stone-600 hover:text-stone-900'
                                        }`}
                                      >
                                        {t(opt.zh, opt.en)}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                              <input
                                type="text"
                                value={coCreateNotes[item.universityId] ?? item.note}
                                onChange={(e) =>
                                  setCoCreateNotes((prev) => ({
                                    ...prev,
                                    [item.universityId]: e.target.value.slice(0, 260),
                                  }))
                                }
                                placeholder={t('修改该校家庭讨论备注...', 'Edit family note for this school...')}
                                className="w-full rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs text-stone-900 focus:border-indigo-500 focus:outline-none"
                              />
                            </div>
                          )}

                          {rawSummary && (
                            <p className="mt-2 text-xs leading-relaxed text-stone-600 tabular-nums">
                              {rawSummary}
                            </p>
                          )}

                          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <MetricTile
                              label={t('官方录取率', 'Accept Rate')}
                              value={acceptStr}
                              missingLabel={missingLabel}
                            />
                            <MetricTile
                              label="SAT / ACT 25–75%"
                              value={testRange}
                              missingLabel={missingLabel}
                            />
                            <MetricTile
                              label={t('预估州外总费用', 'Est. OOS COA')}
                              value={coaStr ? `${coaStr}/${t('年', 'yr')}` : null}
                              missingLabel={missingLabel}
                            />
                            <MetricTile
                              label={t('6年毕业率', '6-Yr Grad Rate')}
                              value={gradStr}
                              missingLabel={missingLabel}
                            />
                          </div>

                          <div className="mt-3 space-y-2 print:hidden">
                            <AdmissionsFitRuler
                              admissions={item.admissions}
                              background={background}
                              language={language}
                              compact
                            />
                            <BudgetComparisonBar
                              cost={item.cost}
                              financialAid={item.financialAid}
                              annualBudgetUsd={background?.annualBudgetUsd}
                              aidPerspective={aidPerspective}
                              language={language}
                            />
                          </div>

                          {programFamilies.length > 0 && (
                            <div className="mt-3 flex flex-wrap items-center gap-1.5">
                              <GraduationCap className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                              {programFamilies.map((family) => (
                                <span
                                  key={family}
                                  className="rounded-md border border-stone-200/80 bg-stone-50 px-2 py-0.5 text-[11px] font-medium text-stone-700"
                                >
                                  {family}
                                </span>
                              ))}
                            </div>
                          )}

                          {noteText && (
                            <div className="mt-3 rounded-xl border border-amber-200/90 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-950">
                              <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800">
                                <MessageSquareText className="h-3.5 w-3.5 text-amber-600" />
                                <span>{t('清单创建者备注', 'Creator Note')}</span>
                              </div>
                              <p className="mt-1 leading-relaxed">{noteText}</p>
                            </div>
                          )}

                          <div className="mt-3.5 rounded-xl border border-stone-200/80 bg-stone-50/70 p-3 space-y-2.5 print:hidden">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {REACTION_META.map((rMeta) => {
                                const matching = uniReactions.filter((r) => r.reaction === rMeta.kind);
                                const isMine =
                                  authorName.trim().length > 0 &&
                                  matching.some(
                                    (r) =>
                                      r.clientId === clientId && r.authorName === authorName.trim()
                                  );
                                const busy =
                                  submittingReactionKey === `${item.universityId}:${rMeta.kind}`;
                                const Icon =
                                  rMeta.kind === 'LIKE'
                                    ? Heart
                                    : rMeta.kind === 'QUESTION'
                                      ? HelpCircle
                                      : DollarSign;

                                return (
                                  <button
                                    key={rMeta.kind}
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleToggleReaction(item.universityId, rMeta.kind)
                                    }
                                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                                      isMine
                                        ? rMeta.activeClass
                                        : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-900'
                                    }`}
                                  >
                                    <Icon className="h-3 w-3" />
                                    <span>{t(rMeta.zh, rMeta.en)}</span>
                                    {matching.length > 0 && (
                                      <span className="font-mono text-[10px] opacity-80">
                                        {matching.length}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>

                            {uniReactions.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 text-[10.5px] text-stone-600">
                                {uniReactions.map((r, idx) => {
                                  const labelMeta = REACTION_META.find((m) => m.kind === r.reaction);
                                  return (
                                    <span
                                      key={`${r.clientId}-${r.authorName}-${idx}`}
                                      className="rounded-md bg-white px-2 py-0.5 border border-stone-200/70"
                                    >
                                      <strong>{r.authorName}</strong>:{' '}
                                      {labelMeta ? t(labelMeta.zh, labelMeta.en) : r.reaction}
                                    </span>
                                  );
                                })}
                              </div>
                            )}

                            {uniComments.length > 0 && (
                              <ul className="space-y-1.5 border-t border-stone-200/70 pt-2 text-xs">
                                {uniComments.map((c) => (
                                  <li
                                    key={c.id}
                                    className="rounded-lg bg-white px-2.5 py-1.5 border border-stone-200/60"
                                  >
                                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-stone-400">
                                      <strong className="text-stone-800">{c.authorName}</strong>
                                      <span>{formatShortTime(c.createdAt, language)}</span>
                                    </div>
                                    <p className="mt-0.5 text-stone-700 leading-relaxed">{c.body}</p>
                                  </li>
                                ))}
                              </ul>
                            )}

                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handlePostComment(item.universityId);
                              }}
                              className="flex items-center gap-1.5"
                            >
                              <input
                                type="text"
                                value={commentDraft}
                                onChange={(e) =>
                                  setCommentDrafts((prev) => ({
                                    ...prev,
                                    [item.universityId]: e.target.value.slice(0, 240),
                                  }))
                                }
                                placeholder={t('对这所学校留一句家庭看法...', 'Add a quick note on this school...')}
                                className="flex-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-900 placeholder:text-stone-400 focus:border-indigo-500 focus:outline-none"
                              />
                              <button
                                type="submit"
                                disabled={
                                  !commentDraft.trim() ||
                                  submittingCommentKey === item.universityId
                                }
                                aria-label={t('发送学校短评', 'Post school comment')}
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-900 text-white transition-colors hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
                              >
                                <Send className="h-3 w-3" />
                              </button>
                            </form>
                          </div>
                        </div>

                        <div className="mt-3.5 flex items-center justify-between border-t border-stone-100 pt-2.5 text-[11px] text-stone-400">
                          <span
                            title={`${getOfficialDataAuthorityDetails(language, item.provenance.academicYear).tooltip}${item.unitId ? ` · UNITID ${item.unitId}` : ''}`}
                            className="inline-flex items-center gap-1"
                          >
                            <Database className="h-3 w-3 shrink-0" />
                            <span>
                              {formatOfficialDataSource(language, item.provenance.academicYear, 'compact')}
                            </span>
                          </span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })
        )}
      </div>

      <section className="rounded-2xl border border-stone-200/90 bg-white p-5 shadow-2xs sm:p-6 print:hidden">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="h-4 w-4 text-indigo-600" />
          <h2 className="text-base font-bold text-stone-900">
            {t('家庭整体讨论区', 'Family Discussion Board')}
          </h2>
          <span className="rounded-full bg-stone-100 px-2 py-0.5 font-mono text-xs font-semibold text-stone-600">
            {generalComments.length}
          </span>
        </div>

        {generalComments.length > 0 && (
          <ul className="mt-3 space-y-2">
            {generalComments.map((c) => (
              <li
                key={c.id}
                className="rounded-xl border border-stone-200/80 bg-stone-50/70 px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-stone-400">
                  <strong className="text-stone-900">{c.authorName}</strong>
                  <span>{formatShortTime(c.createdAt, language)}</span>
                </div>
                <p className="mt-1 leading-relaxed text-stone-700">{c.body}</p>
              </li>
            ))}
          </ul>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handlePostComment(null);
          }}
          className="mt-3 flex flex-col gap-2 sm:flex-row"
        >
          <input
            type="text"
            value={generalCommentDraft}
            onChange={(e) => setGeneralCommentDraft(e.target.value.slice(0, 240))}
            placeholder={t(
              '写下对整份选校单的整体看法（如：保底校很稳，建议再加一所加州公立）...',
              'Share overall family feedback on this shortlist...'
            )}
            className="flex-1 rounded-xl border border-stone-200 bg-stone-50/70 px-3.5 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={!generalCommentDraft.trim() || submittingCommentKey === '__general__'}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-800 disabled:opacity-40 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{t('发表家庭意见', 'Post Comment')}</span>
          </button>
        </form>
      </section>

      {data.items.length > 0 && (
        <section className="rounded-2xl border border-stone-200/90 bg-white shadow-2xs print:rounded-xl print:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 px-5 py-3.5 print:px-3 print:py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Table2 className="h-4 w-4 text-indigo-600" />
              <h2 className="text-sm font-bold text-stone-900">
                {t('家庭会议速览对照表（可打印）', 'Printable Side-by-Side Matrix')}
              </h2>
            </div>
            <span className="text-xs font-medium text-stone-500">
              {formatOfficialDataSource(language, itemsAcademicYear, 'full')}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs print:text-[11px]">
              <thead>
                <tr className="border-b border-stone-200 bg-stone-50/90 text-[11px] font-bold text-stone-600">
                  <th className="px-3.5 py-2.5">{t('院校', 'Institution')}</th>
                  <th className="px-3 py-2.5">{t('梯队', 'Tier')}</th>
                  <th className="px-3 py-2.5">US News</th>
                  <th className="px-3 py-2.5">{t('性质/州', 'Type / State')}</th>
                  <th className="px-3 py-2.5">{t('官方录取率', 'Accept Rate')}</th>
                  <th className="px-3 py-2.5">SAT/ACT 25–75%</th>
                  <th className="px-3 py-2.5">{t('预估州外总费用', 'Est. COA')}</th>
                  <th className="px-3 py-2.5">{t('6年毕业率', '6-Yr Grad')}</th>
                  <th className="px-3.5 py-2.5">{t('家庭备注', 'Family Note')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filteredEntries.map(({ item }) => {
                  const meta = TIER_META[item.effectiveTier];
                  const primaryName = formatUniversityPrimaryName(item, language);
                  const testRange = formatTestRange(item);
                  const coaCompact = formatUsdCompact(item.cost.estimatedOutOfStateCoa);

                  return (
                    <tr
                      key={item.universityId}
                      className="break-inside-avoid hover:bg-stone-50/60"
                    >
                      <td className="px-3.5 py-2.5 font-semibold text-stone-900">
                        <Link
                          to={`/university/${item.universityId}`}
                          className="hover:text-indigo-700"
                        >
                          {primaryName}
                        </Link>
                        {language !== 'en' && item.nameZh && (
                          <div className="text-[11px] font-normal text-stone-500">
                            {item.nameEn}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                        >
                          {getTierLabel(item.effectiveTier, language, true)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-stone-800 tabular-nums whitespace-nowrap">
                        {item.rankingUsNews != null ? `#${item.rankingUsNews}` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-stone-700 whitespace-nowrap">
                        {formatControlLabel(item.controlType, language)}
                        {item.state ? ` · ${item.state}` : ''}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-stone-800 tabular-nums whitespace-nowrap">
                        {formatAcceptanceRate(item.admissions.acceptanceRate) ?? (
                          <span className="font-sans font-normal text-stone-400">
                            {missingLabel}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-stone-700 tabular-nums whitespace-nowrap">
                        {testRange ?? (
                          <span className="font-sans text-stone-400">{missingLabel}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-stone-800 tabular-nums whitespace-nowrap">
                        {coaCompact ? (
                          `${coaCompact}/${t('年', 'yr')}`
                        ) : (
                          <span className="font-sans font-normal text-stone-400">
                            {missingLabel}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-stone-700 tabular-nums whitespace-nowrap">
                        {formatPercent(item.outcomes.gradRate6yr) ?? (
                          <span className="font-sans text-stone-400">{missingLabel}</span>
                        )}
                      </td>
                      <td className="max-w-xs px-3.5 py-2.5 text-stone-700">
                        {item.note.trim() ? (
                          item.note.trim()
                        ) : (
                          <span className="text-stone-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function MetricTile({
  label,
  value,
  missingLabel,
}: {
  label: string;
  value: string | null;
  missingLabel: string;
}) {
  return (
    <div className="rounded-xl border border-stone-100 bg-stone-50/70 px-2.5 py-2">
      <div className="text-[11px] font-medium text-stone-500">{label}</div>
      <div className="mt-1 font-mono text-xs font-bold text-stone-900 tabular-nums">
        {value ?? <span className="font-sans font-normal text-stone-400">{missingLabel}</span>}
      </div>
    </div>
  );
}
