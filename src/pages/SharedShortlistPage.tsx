/**
 * @intent: Public read-only family shortlist discussion and print-handout page at /share/:token (PRD-403).
 * @hard-gate: Require zero login, enforce zero outbound external URLs, and display only verifiable IPEDS/CDS metrics.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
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
  Eye,
  FileText,
  Filter,
  GraduationCap,
  Home,
  MapPin,
  MessageSquareText,
  Printer,
  RefreshCw,
  ShieldCheck,
  Table2,
  X,
} from 'lucide-react';
import DataSourceBadge from '../components/DataSourceBadge';
import type {
  AdmissionTier,
  BudgetFit,
  ExploreProgramItem,
  SharedShortlistHydratedItem,
  SharedShortlistResponse,
  TieringSensitivity,
} from '../types/explore';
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

const TIER_ORDER: ReadonlyArray<AdmissionTier> = ['REACH', 'TARGET', 'SAFETY', 'UNRATED'];

const TIER_BAR_CLASS: Record<AdmissionTier, string> = {
  REACH: 'bg-rose-500',
  TARGET: 'bg-blue-500',
  SAFETY: 'bg-emerald-500',
  UNRATED: 'bg-slate-400',
};

const TIER_ACTIVE_RING: Record<AdmissionTier, string> = {
  REACH: 'ring-2 ring-rose-500 ring-offset-1 shadow-sm',
  TARGET: 'ring-2 ring-blue-500 ring-offset-1 shadow-sm',
  SAFETY: 'ring-2 ring-emerald-500 ring-offset-1 shadow-sm',
  UNRATED: 'ring-2 ring-slate-500 ring-offset-1 shadow-sm',
};

const BUDGET_FILTER_ORDER: ReadonlyArray<BudgetFit> = ['WITHIN', 'STRETCH', 'OVER', 'UNKNOWN'];

const BUDGET_ACTIVE_RING: Record<BudgetFit, string> = {
  WITHIN: 'ring-2 ring-emerald-500 ring-offset-1',
  STRETCH: 'ring-2 ring-amber-500 ring-offset-1',
  OVER: 'ring-2 ring-rose-500 ring-offset-1',
  UNKNOWN: 'ring-2 ring-slate-500 ring-offset-1',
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

const SENSITIVITY_LABELS: Record<TieringSensitivity, { zh: string; en: string }> = {
  CONSERVATIVE: { zh: '保守', en: 'Conservative' },
  BALANCED: { zh: '均衡', en: 'Balanced' },
  AGGRESSIVE: { zh: '积极', en: 'Aggressive' },
};

async function copyUrlWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to execCommand when Clipboard API is restricted.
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
  const t = (zh: string, en: string) => localize(language, zh, en);
  const missingLabel = t('暂无官方数据', 'Not reported');

  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [copied, setCopied] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(null);
  const [activeTierFilter, setActiveTierFilter] = useState<AdmissionTier | null>(null);
  const [activeBudgetFilter, setActiveBudgetFilter] = useState<BudgetFit | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const tierSectionsRef = useRef<HTMLDivElement | null>(null);

  const loadShortlist = useCallback(
    (signal?: AbortSignal) => {
      if (!token || !token.trim()) {
        setState({ status: 'not_found' });
        return;
      }

      setState({ status: 'loading' });
      fetch(`/api/explore/shortlists/${encodeURIComponent(token.trim())}`, { signal })
        .then(async (res) => {
          if (res.status === 404) {
            setState({ status: 'not_found' });
            return;
          }
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          const data = (await res.json()) as SharedShortlistResponse;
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
    const controller = new AbortController();
    loadShortlist(controller.signal);
    return () => controller.abort();
  }, [loadShortlist]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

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
        <div className="animate-pulse rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="h-5 w-64 rounded-full bg-slate-200" />
          <div className="mt-4 h-8 w-80 rounded-lg bg-slate-200" />
          <div className="mt-3 h-4 w-full max-w-xl rounded bg-slate-100" />
          <div className="mt-5 flex gap-2">
            <div className="h-9 w-32 rounded-xl bg-slate-200" />
            <div className="h-9 w-32 rounded-xl bg-slate-200" />
            <div className="h-9 w-44 rounded-xl bg-slate-200" />
          </div>
        </div>
        <div className="animate-pulse rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="grid grid-cols-3 gap-3">
            <div className="h-20 rounded-xl bg-slate-100" />
            <div className="h-20 rounded-xl bg-slate-100" />
            <div className="h-20 rounded-xl bg-slate-100" />
          </div>
          <div className="mt-4 h-3 w-full rounded-full bg-slate-100" />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="h-52 animate-pulse rounded-2xl border border-slate-200 bg-white p-5" />
          <div className="h-52 animate-pulse rounded-2xl border border-slate-200 bg-white p-5" />
        </div>
      </div>
    );
  }

  if (state.status === 'not_found') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
            <FileText className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-extrabold text-slate-900">
            {t('找不到该分享清单，链接可能无效', 'Shared shortlist not found')}
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            {t(
              '请检查分享链接是否完整，或直接前往院校库创建并分享新的家庭选校讨论单。',
              'The link may be invalid or incomplete. You can browse U.S. universities and create a new shortlist anytime.'
            )}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              <Home className="h-4 w-4" />
              {t('返回对话首页', 'Back to Home')}
            </Link>
            <Link
              to="/explore"
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700"
            >
              <Compass className="h-4 w-4" />
              {t('前往院校库探索', 'Explore Universities')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
        <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <AlertCircle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-extrabold text-slate-900">
            {t('暂时无法加载分享清单', 'Unable to load shared shortlist')}
          </h1>
          <p className="mt-2 text-xs text-slate-500">{state.message}</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => loadShortlist()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
              {t('重新加载', 'Try Again')}
            </button>
            <Link
              to="/explore"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              <Compass className="h-4 w-4" />
              {t('浏览院校库', 'Explore Universities')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const { data } = state;
  const { background, tierSummary } = data;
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
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 print:max-w-none print:space-y-4 print:px-2 print:py-2">
      <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 print:rounded-xl print:p-4 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 font-semibold text-blue-700">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{t('家庭讨论只读清单', 'Read-Only Family Discussion Shortlist')}</span>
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
              <Calendar className="h-3.5 w-3.5 text-slate-400" />
              {formatCreatedDate(data.createdAt, language)}
            </span>
            <span className="inline-flex items-center gap-1 print:hidden">
              <Eye className="h-3.5 w-3.5 text-slate-400" />
              {t(`已查看 ${data.viewCount} 次`, `${data.viewCount} views`)}
            </span>
          </div>
        </div>

        <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl print:text-xl">
          {data.title}
        </h1>

        {data.familySummary && (
          <p className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/80 px-4 py-3 text-sm leading-relaxed text-slate-700">
            {data.familySummary}
          </p>
        )}

        {hasAnyBackgroundPill && background && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate-500">
              {t('参考评估背景', 'Reference Profile')}:
            </span>
            {background.sat != null && (
              <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono font-semibold text-slate-800 tabular-nums">
                SAT {background.sat}
              </span>
            )}
            {background.act != null && (
              <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono font-semibold text-slate-800 tabular-nums">
                ACT {background.act}
              </span>
            )}
            {background.annualBudgetUsd != null && (
              <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono font-semibold text-slate-800 tabular-nums">
                {t('年度预算', 'Annual Budget')} {formatUsd(background.annualBudgetUsd)}
              </span>
            )}
            <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700">
              {t('分档口径', 'Tiering')}:{' '}
              {t(SENSITIVITY_LABELS[sensitivityKey].zh, SENSITIVITY_LABELS[sensitivityKey].en)}
            </span>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2.5 border-t border-slate-100 pt-4 print:hidden">
          <button
            type="button"
            onClick={handleCopyShareLink}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
              copied
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
            }`}
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                {t('已复制', 'Copied')}
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                {t('复制分享链接', 'Copy Share Link')}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            {t('打印 / 导出 PDF', 'Print / Export PDF')}
          </button>

          <button
            type="button"
            onClick={handleImport}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 cursor-pointer"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            {t('导入到我的选校单继续调整', 'Import to My Shortlist')}
          </button>

          {importedCount !== null && (
            <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              <span>
                {t(
                  `已导入 ${importedCount} 所院校到本地选校单`,
                  `Imported ${importedCount} schools into your local shortlist`
                )}
              </span>
              <Link
                to="/explore"
                className="inline-flex items-center gap-0.5 text-blue-700 underline underline-offset-2 hover:text-blue-800"
              >
                {t('去院校库继续调整', 'Continue in Explore')}
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          )}
        </div>
      </header>

      <section className="break-inside-avoid rounded-2xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6 print:rounded-xl print:p-4 print:shadow-none">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">
            {t('选校组合梯度总览', 'Portfolio Balance Overview')}
          </h2>
          <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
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
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-700">
                    <span className="inline-flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-full ${meta.dotClass}`} />
                      <span>{getTierLabel(tier, language)}</span>
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2 tabular-nums">
                    <span className="font-mono text-2xl font-extrabold text-slate-900">
                      {count}
                    </span>
                    <span className="text-xs text-slate-500">
                      {t('所', 'schools')} · {pct}%
                    </span>
                  </div>
                </div>
                <div className="mt-2 text-[11px] font-medium text-slate-500 transition-colors group-hover:text-slate-800 print:hidden">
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
            className="mt-4 flex h-3.5 w-full overflow-hidden rounded-full bg-slate-100"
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
            <span className="font-semibold text-slate-500">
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
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs print:hidden">
            <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-800">
              <Filter className="h-3.5 w-3.5 text-blue-600" />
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
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              {t(`显示全部 (${totalCount} 所)`, `Show All (${totalCount})`)}
            </button>
          </div>
        )}

        {hasActiveFilter && filteredEntries.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center shadow-xs sm:p-8">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
              <Compass className="h-5 w-5" />
            </div>
            {activeTierFilter !== null ? (
              <>
                <h3 className="mt-3.5 text-base font-extrabold text-slate-900">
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
                <p className="mx-auto mt-2 max-w-lg text-xs leading-relaxed text-slate-600 sm:text-sm">
                  {t(
                    EMPTY_TIER_ADVICE[activeTierFilter].zh,
                    EMPTY_TIER_ADVICE[activeTierFilter].en
                  )}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5 print:hidden">
                  <Link
                    to={buildExploreSuggestionUrl(activeTierFilter, background?.annualBudgetUsd)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700"
                  >
                    <span>
                      {t(
                        `去院校库补充${getTierLabel(activeTierFilter, language, true)}院校 →`,
                        `Find ${getTierLabel(activeTierFilter, language, true)} schools in Explore →`
                      )}
                    </span>
                  </Link>
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer"
                  >
                    {t(`返回查看全部 (${totalCount} 所)`, `Back to All (${totalCount})`)}
                  </button>
                </div>
              </>
            ) : (
              activeBudgetFilter !== null && (
                <>
                  <h3 className="mt-3.5 text-base font-extrabold text-slate-900">
                    {t(
                      `当前选校单暂无「${t(
                        BUDGET_FILTER_LABELS[activeBudgetFilter].zh,
                        BUDGET_FILTER_LABELS[activeBudgetFilter].en
                      )}」院校`,
                      `0 "${BUDGET_FILTER_LABELS[activeBudgetFilter].en}" schools in this shortlist`
                    )}
                  </h3>
                  <p className="mx-auto mt-2 max-w-lg text-xs leading-relaxed text-slate-600 sm:text-sm">
                    {t(
                      '可以前往院校库按年度预算上限筛选更多美国本科院校，补充进家庭选校清单。',
                      'Browse the university directory with your annual budget cap to find more cost-aligned options.'
                    )}
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5 print:hidden">
                    <Link
                      to={buildExploreSuggestionUrl(null, background?.annualBudgetUsd)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700"
                    >
                      <span>
                        {t(
                          '去院校库筛选预算内学校 →',
                          'Find within-budget schools in Explore →'
                        )}
                      </span>
                    </Link>
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer"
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
                <h2 className="text-base font-extrabold text-slate-900">
                  {getTierLabel(tier, language)}
                </h2>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-xs font-semibold text-slate-600 tabular-nums">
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
                  const lowSelectivityAdvisory =
                    language === 'en'
                      ? tierAssessment.lowSelectivityAdvisoryEn
                      : tierAssessment.lowSelectivityAdvisoryZh
                        ? localizeZhText(language, tierAssessment.lowSelectivityAdvisoryZh)
                        : null;
                  const noteText = item.note.trim();

                  return (
                    <article
                      key={item.universityId}
                      className="flex break-inside-avoid flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs print:rounded-xl print:p-3.5 print:shadow-none"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <Link
                              to={`/university/${item.universityId}`}
                              className="text-base font-extrabold text-slate-900 transition-colors hover:text-blue-700"
                            >
                              {primaryName}
                            </Link>
                            {language !== 'en' && item.nameZh && (
                              <p className="mt-0.5 truncate text-xs text-slate-500">
                                {item.nameEn}
                              </p>
                            )}
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                              {locationText && (
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="h-3 w-3 text-slate-400" />
                                  {locationText}
                                </span>
                              )}
                              <span>{formatControlLabel(item.controlType, language)}</span>
                              {item.rankingUsNews != null && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-800 tabular-nums">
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
                          {item.manualTier !== null && (
                            <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                              {t('手动调整', 'Manual')}
                            </span>
                          )}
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

                        {rawSummary && (
                          <p className="mt-2 text-xs leading-relaxed text-slate-600 tabular-nums">
                            {rawSummary}
                          </p>
                        )}
                        {lowSelectivityAdvisory && (
                          <p className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                            {lowSelectivityAdvisory}
                          </p>
                        )}

                        <div className="mt-3.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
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

                        {programFamilies.length > 0 && (
                          <div className="mt-3 flex flex-wrap items-center gap-1.5">
                            <GraduationCap className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            {programFamilies.map((family) => (
                              <span
                                key={family}
                                className="rounded-md border border-slate-200/80 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700"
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
                              <span>{t('家庭讨论备注', 'Family Discussion Note')}</span>
                            </div>
                            <p className="mt-1 leading-relaxed">{noteText}</p>
                          </div>
                        )}
                      </div>

                      <div className="mt-3.5 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] text-slate-400">
                        <span
                          title={`${getOfficialDataAuthorityDetails(language, item.provenance.academicYear).tooltip}${item.unitId ? ` · UNITID ${item.unitId}` : ''}`}
                          className="inline-flex items-center gap-1"
                        >
                          <Database className="h-3 w-3 shrink-0" />
                          <span>{formatOfficialDataSource(language, item.provenance.academicYear, 'compact')}</span>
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

      {data.items.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-xs print:rounded-xl print:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5 print:px-3 print:py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Table2 className="h-4 w-4 text-blue-600" />
              <h2 className="text-sm font-bold text-slate-900">
                {t('家庭会议速览对照表（可打印）', 'Printable Side-by-Side Matrix')}
              </h2>
              {hasActiveFilter && (
                <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 print:hidden">
                  {activeFilterSummary} ({filteredEntries.length}/{totalCount})
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer print:hidden"
                >
                  {t('显示全部', 'Show All')}
                </button>
              )}
              <span className="text-xs font-medium text-slate-500">
                {formatOfficialDataSource(language, itemsAcademicYear, 'full')}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs print:text-[11px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-bold text-slate-600">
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
              <tbody className="divide-y divide-slate-100">
                {filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-xs text-slate-500">
                      <span>
                        {t(
                          `当前筛选「${activeFilterSummary}」暂无匹配院校。`,
                          `No institutions match "${activeFilterSummary}".`
                        )}
                      </span>{' '}
                      <button
                        type="button"
                        onClick={clearFilters}
                        className="font-semibold text-blue-600 underline underline-offset-2 hover:text-blue-700 cursor-pointer print:hidden"
                      >
                        {t(`显示全部 (${totalCount} 所)`, `Show all (${totalCount})`)}
                      </button>
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map(({ item }) => {
                  const meta = TIER_META[item.effectiveTier];
                  const primaryName = formatUniversityPrimaryName(item, language);
                  const testRange = formatTestRange(item);
                  const coaCompact = formatUsdCompact(item.cost.estimatedOutOfStateCoa);

                  return (
                    <tr
                      key={item.universityId}
                      className="break-inside-avoid hover:bg-slate-50/60"
                    >
                      <td className="px-3.5 py-2.5 font-semibold text-slate-900">
                        <Link
                          to={`/university/${item.universityId}`}
                          className="hover:text-blue-700"
                        >
                          {primaryName}
                        </Link>
                        {language !== 'en' && item.nameZh && (
                          <div className="text-[11px] font-normal text-slate-500">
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
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                        {item.rankingUsNews != null ? `#${item.rankingUsNews}` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {formatControlLabel(item.controlType, language)}
                        {item.state ? ` · ${item.state}` : ''}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                        {formatAcceptanceRate(item.admissions.acceptanceRate) ?? (
                          <span className="font-sans font-normal text-slate-400">
                            {missingLabel}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {testRange ?? (
                          <span className="font-sans text-slate-400">{missingLabel}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                        {coaCompact ? (
                          `${coaCompact}/${t('年', 'yr')}`
                        ) : (
                          <span className="font-sans font-normal text-slate-400">
                            {missingLabel}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {formatPercent(item.outcomes.gradRate6yr) ?? (
                          <span className="font-sans text-slate-400">{missingLabel}</span>
                        )}
                      </td>
                      <td className="max-w-xs px-3.5 py-2.5 text-slate-700">
                        {item.note.trim() ? (
                          item.note.trim()
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
                )}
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
    <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-2.5 py-2">
      <div className="text-[11px] font-medium text-slate-500">{label}</div>
      <div className="mt-1 font-mono text-xs font-bold text-slate-900 tabular-nums">
        {value ?? <span className="font-sans font-normal text-slate-400">{missingLabel}</span>}
      </div>
    </div>
  );
}
