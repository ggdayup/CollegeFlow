/**
 * @intent: Open-access side-by-side US undergrad comparison matrix with print/PDF layout and family shortlist sharing (PRD-011, PRD-403).
 * @hard-gate: Hydrate all displayed statistics strictly from /api/explore/compare with verifiable IPEDS provenance.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import '../styles/modern-table.css';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  Database,
  Globe,
  Home,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import BackgroundBar from '../components/BackgroundBar';
import { triggerOpenAiDraft } from '../components/AiDraftDrawer';
import DataSourceBadge from '../components/DataSourceBadge';
import { formatAidPercent } from '../components/FinancialAidBadges';
import {
  AdmissionsFitRuler,
  BudgetComparisonBar,
  CompareWinnerBadge,
} from '../components/InsightVisuals';
import RankingBadge from '../components/RankingBadge';
import RankingDivergenceCallout from '../components/RankingDivergenceCallout';
import ShareShortlistModal from '../components/ShareShortlistModal';
import type {
  AidPerspective,
  ExploreCompareItem,
  ExploreCompareResponse,
  ExploreUniversitiesResponse,
  ExploreUniversityItem,
  SharedShortlistInputItem,
} from '../types/explore';
import { formatProgramDisplayName } from '../utils/cipDictionary';
import { computeCompareWinners } from '../utils/compareInsights';
import { resolveAidPerspective } from '../utils/exploreFacets';
import {
  BUDGET_META,
  deriveItemsAcademicYear,
  formatAcceptanceRate,
  formatCdsSourceLabel,
  formatControlLabel,
  formatCount,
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
import { useExploreWorkspace } from '../utils/shortlistStore';
import { getPrincetonTopicLabel } from '../utils/rankingEngine';
import { evaluateBudgetFit, evaluateUniversityTier } from '../utils/tieringEngine';

interface ComparisonPageProps {
  language?: ExploreLanguage;
}

const MAX_COMPARE_SCHOOLS = 12;

const TARGET_CIP_OPTIONS: ReadonlyArray<{ code: string; labelZh: string; labelEn: string }> = [
  { code: '', labelZh: '不限目标专业', labelEn: 'All Subjects' },
  { code: '11', labelZh: '计算机科学 (CIP 11)', labelEn: 'Computer Science (CIP 11)' },
  { code: '14', labelZh: '工程学 (CIP 14)', labelEn: 'Engineering (CIP 14)' },
  { code: '52', labelZh: '商科与管理 (CIP 52)', labelEn: 'Business (CIP 52)' },
  { code: '27', labelZh: '数学与统计 (CIP 27)', labelEn: 'Math & Statistics (CIP 27)' },
  { code: '26', labelZh: '生物科学 (CIP 26)', labelEn: 'Biological Sciences (CIP 26)' },
  { code: '45', labelZh: '社会科学 (CIP 45)', labelEn: 'Social Sciences (CIP 45)' },
];

function parseIdsParam(raw: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= MAX_COMPARE_SCHOOLS) break;
  }
  return result;
}

export default function ComparisonPage({ language = 'zh' }: ComparisonPageProps) {
  const tableCaptionId = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const { background, shortlist, toggleShortlist, getShortlistItem } = useExploreWorkspace();
  const t = (zh: string, en: string) => localize(language, zh, en);
  const missingLabel = t('暂无官方数据', 'Not reported');

  const urlIds = useMemo(() => parseIdsParam(searchParams.get('ids')), [searchParams]);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    if (urlIds.length > 0) return urlIds;
    return shortlist.slice(0, MAX_COMPARE_SCHOOLS).map((s) => s.universityId);
  });

  const initializedFromUrlRef = useRef(urlIds.length > 0);

  useEffect(() => {
    if (urlIds.length > 0) {
      initializedFromUrlRef.current = true;
      setSelectedIds((prev) => {
        if (prev.length === urlIds.length && prev.every((id, idx) => id === urlIds[idx])) {
          return prev;
        }
        return urlIds;
      });
    } else if (!initializedFromUrlRef.current && selectedIds.length === 0 && shortlist.length > 0) {
      setSelectedIds(shortlist.slice(0, MAX_COMPARE_SCHOOLS).map((s) => s.universityId));
    }
  }, [urlIds, shortlist, selectedIds.length]);

  const updateSelectedIds = (nextIds: string[]) => {
    const deduped = Array.from(new Set(nextIds)).slice(0, MAX_COMPARE_SCHOOLS);
    initializedFromUrlRef.current = true;
    setSelectedIds(deduped);
    const nextParams = new URLSearchParams(searchParams);
    if (deduped.length > 0) {
      nextParams.set('ids', deduped.join(','));
    } else {
      nextParams.delete('ids');
    }
    setSearchParams(nextParams, { replace: true });
  };

  const [items, setItems] = useState<ExploreCompareItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ExploreUniversityItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const initialCip = searchParams.get('intendedCip') ?? background.intendedCip ?? '';
  const [intendedCip, setIntendedCip] = useState<string>(initialCip);

  const aidPerspective: AidPerspective = resolveAidPerspective(
    searchParams.get('aidPerspective'),
    language
  );
  const setAidPerspective = (nextPerspective: AidPerspective) => {
    const next = new URLSearchParams(searchParams);
    next.set('aidPerspective', nextPerspective);
    setSearchParams(next, { replace: true });
  };

  const selectedIdsKey = selectedIds.join(',');

  useEffect(() => {
    if (selectedIds.length === 0) {
      setItems([]);
      setLoading(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch('/api/explore/compare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        universityIds: selectedIds,
        ...(intendedCip ? { intendedCip } : {}),
      }),
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<ExploreCompareResponse>;
      })
      .then((data) => {
        setItems(data.items ?? []);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Compare failed');
        setLoading(false);
      });

    return () => controller.abort();
  }, [selectedIdsKey, intendedCip]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(() => {
      fetch(`/api/explore/universities?q=${encodeURIComponent(trimmed)}&pageSize=8`, {
        signal: controller.signal,
      })
        .then((res) => {
          if (!res.ok) throw new Error('Search failed');
          return res.json() as Promise<ExploreUniversitiesResponse>;
        })
        .then((data) => {
          setSearchResults(data.items ?? []);
          setSearching(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setSearchResults([]);
            setSearching(false);
          }
        });
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const addUniversity = (uni: ExploreUniversityItem) => {
    if (selectedIds.includes(uni.universityId) || selectedIds.length >= MAX_COMPARE_SCHOOLS) return;
    updateSelectedIds([...selectedIds, uni.universityId]);
    setSearchQuery('');
    setSearchResults([]);
  };

  const removeUniversity = (universityId: string) => {
    updateSelectedIds(selectedIds.filter((id) => id !== universityId));
  };

  const loadFromShortlist = () => {
    updateSelectedIds(shortlist.slice(0, MAX_COMPARE_SCHOOLS).map((s) => s.universityId));
  };

  const hasScores = background.sat != null || background.act != null;
  const hasBudget = background.annualBudgetUsd != null;

  const hasAnyNotes = useMemo(
    () => items.some((item) => Boolean(getShortlistItem(item.universityId)?.note.trim())),
    [items, getShortlistItem]
  );

  const shortlistDiffers = useMemo(() => {
    if (shortlist.length === 0) return false;
    const shortlistIds = shortlist.slice(0, MAX_COMPARE_SCHOOLS).map((s) => s.universityId);
    if (shortlistIds.length !== selectedIds.length) return true;
    return shortlistIds.some((id, idx) => id !== selectedIds[idx]);
  }, [shortlist, selectedIds]);

  const itemsAcademicYear = useMemo(() => deriveItemsAcademicYear(items), [items]);

  const winners = useMemo(
    () => computeCompareWinners(items, aidPerspective),
    [items, aidPerspective]
  );

  const divergenceGroups = useMemo(
    () =>
      items
        .filter((uni) => (uni.divergences?.length ?? 0) > 0)
        .map((uni) => ({
          schoolName: formatUniversityPrimaryName(uni, language),
          divergences: uni.divergences ?? [],
        })),
    [items, language]
  );

  const notRankedLabel = t('未上榜', 'Not ranked');

  const shareItems = useMemo<SharedShortlistInputItem[]>(
    () =>
      items.map((item) => {
        const saved = getShortlistItem(item.universityId);
        return {
          universityId: item.universityId,
          manualTier: saved?.manualTier ?? null,
          note: saved?.note ?? '',
          addedAt: saved?.addedAt,
        };
      }),
    [items, getShortlistItem]
  );

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8 print:max-w-none print:px-2 print:py-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-editorial text-2xl font-bold tracking-tight text-stone-900 sm:text-3xl">
            {t('院校横向对比表', 'Side-by-Side University Comparison')}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-stone-500 sm:text-sm">
            <span>
              {t(
                `免登录开放使用 · 最多同时对比 ${MAX_COMPARE_SCHOOLS} 所美国本科院校 ·`,
                `Open access, no login required · Compare up to ${MAX_COMPARE_SCHOOLS} U.S. institutions ·`
              )}
            </span>
            <DataSourceBadge
              variant="inline"
              align="left"
              language={language}
              academicYear={itemsAcademicYear}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {items.length < 6 && (
            <button
              type="button"
              onClick={() =>
                triggerOpenAiDraft({
                  criteria: intendedCip ? { cip: intendedCip, aidPerspective } : { aidPerspective },
                  aidPerspective,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/85 px-3.5 py-2 text-xs font-semibold text-indigo-900 transition-colors hover:bg-indigo-100 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
              {t('AI 补齐选校草案', 'AI Fill Portfolio')}
            </button>
          )}
          {shortlistDiffers && (
            <button
              type="button"
              onClick={loadFromShortlist}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t(`载入选校单 (${shortlist.length})`, `Load Shortlist (${shortlist.length})`)}
            </button>
          )}
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => setShareOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-white px-3.5 py-2 text-xs font-semibold text-blue-700 shadow-xs transition-colors hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
          >
            <Share2 className="h-4 w-4" />
            {t('分享给家人讨论', 'Share for Family Discussion')}
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
          >
            <Printer className="h-4 w-4" />
            {t('打印 / 导出 PDF', 'Print / Export PDF')}
          </button>
        </div>
      </div>

      <BackgroundBar language={language} />

      {(hasScores || hasBudget) && (
        <div className="hidden rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-700 print:block">
          <strong>{t('当前评估背景', 'Student Profile')}:</strong>{' '}
          {background.sat != null ? `SAT ${background.sat}` : ''}
          {background.sat != null && background.act != null ? ' · ' : ''}
          {background.act != null ? `ACT ${background.act}` : ''}
          {hasScores && hasBudget ? ' · ' : ''}
          {background.annualBudgetUsd != null
            ? `${t('年度预算', 'Annual Budget')} ${formatUsd(background.annualBudgetUsd)}`
            : ''}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs print:hidden">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative flex-1 max-w-xl">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              disabled={selectedIds.length >= MAX_COMPARE_SCHOOLS}
              placeholder={
                selectedIds.length >= MAX_COMPARE_SCHOOLS
                  ? t(`已达上限 ${MAX_COMPARE_SCHOOLS} 所`, `Limit of ${MAX_COMPARE_SCHOOLS} schools reached`)
                  : t(
                      '搜索并添加院校到对比表（如 Harvard / UMich / UCLA / 密歇根）',
                      'Search to add a school (e.g., Harvard, UMich, UCLA)'
                    )
              }
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-8 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/15 disabled:opacity-60"
            />
            {searching && (
              <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-blue-600" />
            )}

            {searchResults.length > 0 && (
              <div className="absolute z-20 mt-1.5 max-h-72 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                {searchResults.map((uni) => {
                  const alreadyAdded = selectedIds.includes(uni.universityId);
                  return (
                    <button
                      key={uni.universityId}
                      type="button"
                      disabled={alreadyAdded}
                      onClick={() => addUniversity(uni)}
                      className="flex w-full items-center justify-between gap-3 border-b border-slate-100 px-3.5 py-2.5 text-left transition-colors last:border-b-0 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-slate-900">
                          {formatUniversityPrimaryName(uni, language)}
                        </div>
                        <div className="truncate text-xs text-slate-500">
                          {language !== 'en' && uni.nameZh ? `${uni.nameEn} · ` : ''}
                          {[uni.city, uni.state].filter(Boolean).join(', ')}
                          {uni.rankingUsNews != null ? ` · US News #${uni.rankingUsNews}` : ''}
                        </div>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
                        {alreadyAdded ? (
                          t('已加入', 'Added')
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" />
                            {t('添加', 'Add')}
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500 tabular-nums">
            <span>
              {t(
                `已选 ${selectedIds.length} / ${MAX_COMPARE_SCHOOLS} 所`,
                `${selectedIds.length} / ${MAX_COMPARE_SCHOOLS} selected`
              )}
            </span>
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => updateSelectedIds([])}
                className="font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
              >
                {t('清空对比', 'Clear all')}
              </button>
            )}
          </div>
        </div>

        {items.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            {items.map((uni) => (
              <span
                key={uni.universityId}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700"
              >
                <span className="max-w-44 truncate">{formatUniversityPrimaryName(uni, language)}</span>
                <button
                  type="button"
                  onClick={() => removeUniversity(uni.universityId)}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
                  aria-label={t('移除', 'Remove')}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800">
          {t('加载对比数据失败，请重试。', 'Failed to load comparison data.')} ({error})
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="flex items-center justify-center py-20">
          <div className="flex items-center gap-3 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
            <span>{t('正在加载横向对比指标...', 'Loading comparison matrix...')}</span>
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <p className="text-base font-bold text-slate-800">
            {t('尚未选择要对比的院校', 'No schools selected for comparison')}
          </p>
          <p className="mt-1.5 text-sm text-slate-500">
            {t(
              '可以在上方搜索框直接添加任意美国本科院校，或先去探索页将感兴趣的学校加入选校单。',
              'Use the search bar above to add schools, or add schools to your shortlist from the Explorer.'
            )}
          </p>
          <Link
            to="/"
            className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            {t('前往探索院校', 'Browse U.S. Schools')}
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-xs shadow-xs print:hidden">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-600">
                {t('对比目标专业（用于综排 vs 专排分歧检测）：', 'Target subject (for Overall vs. Subject divergence):')}
              </span>
              <select
                aria-label={t('目标专业大类', 'Target Subject Family')}
                value={intendedCip}
                onChange={(e) => {
                  const val = e.target.value;
                  setIntendedCip(val);
                  const next = new URLSearchParams(searchParams);
                  if (val) {
                    next.set('intendedCip', val);
                  } else {
                    next.delete('intendedCip');
                  }
                  setSearchParams(next, { replace: true });
                }}
                className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
              >
                {TARGET_CIP_OPTIONS.map((opt) => (
                  <option key={opt.code || 'all'} value={opt.code}>
                    {t(opt.labelZh, opt.labelEn)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-slate-600">
                  {t('资助视角：', 'Aid Perspective:')}
                </span>
                <div
                  role="group"
                  aria-label={t('奖助学金申请身份视角', 'Financial aid applicant perspective')}
                  className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => setAidPerspective('international')}
                    aria-pressed={aidPerspective === 'international'}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                      aidPerspective === 'international'
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Globe className="h-3 w-3 shrink-0" />
                    <span>{t('国际生', 'International')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAidPerspective('domestic')}
                    aria-pressed={aidPerspective === 'domestic'}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                      aidPerspective === 'domestic'
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Home className="h-3 w-3 shrink-0" />
                    <span>{t('本土/绿卡', 'Domestic')}</span>
                  </button>
                </div>
              </div>
              <span className="hidden text-[11px] text-slate-400 xl:inline">
                {t('多榜单独立呈现，不做跨榜单平均名次计算', 'Each ranking source is shown independently; never averaged across sources')}
              </span>
            </div>
          </div>

          {divergenceGroups.length > 0 && (
            <RankingDivergenceCallout schoolGroups={divergenceGroups} language={language} />
          )}

          <div
            tabIndex={0}
            role="region"
            aria-labelledby={tableCaptionId}
            className="cf-table-scroll-region overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs print:overflow-visible print:rounded-none print:border-slate-300 print:shadow-none"
          >
          <table className="w-full min-w-[680px] border-collapse text-left text-xs sm:text-sm">
            <caption id={tableCaptionId} className="sr-only">
              {t('院校横向对比矩阵', 'Side-by-Side University Comparison Matrix')}
            </caption>
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50">
                <th
                  scope="col"
                  className="sticky left-0 z-30 w-44 min-w-[160px] border-r border-slate-200 bg-slate-50 px-4 py-3.5 text-xs font-bold uppercase tracking-wide text-slate-500 print:static"
                >
                  {t('核心对比维度', 'Comparison Dimension')}
                </th>
                {items.map((uni) => {
                  const shortlisted = Boolean(getShortlistItem(uni.universityId));
                  return (
                    <th
                      key={uni.universityId}
                      scope="col"
                      className="min-w-[200px] border-r border-slate-200/80 bg-slate-50 px-4 py-3.5 align-top last:border-r-0"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            to={`/university/${uni.universityId}`}
                            className="block font-bold leading-snug text-slate-900 hover:text-blue-700"
                          >
                            {formatUniversityPrimaryName(uni, language)}
                          </Link>
                          {language !== 'en' && uni.nameZh && (
                            <div className="mt-0.5 text-[11px] font-normal text-slate-500">
                              {uni.nameEn}
                            </div>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-normal text-slate-500">
                            <span>{[uni.city, uni.state].filter(Boolean).join(', ')}</span>
                            <span>·</span>
                            <span>{formatControlLabel(uni.controlType, language)}</span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1 print:hidden">
                          <button
                            type="button"
                            onClick={() => toggleShortlist(uni)}
                            title={shortlisted ? t('已在选校单', 'In shortlist') : t('加入选校单', 'Add to shortlist')}
                            className={`rounded-lg p-1 transition-colors cursor-pointer ${
                              shortlisted
                                ? 'bg-blue-50 text-blue-600'
                                : 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700'
                            }`}
                          >
                            {shortlisted ? (
                              <BookmarkCheck className="h-3.5 w-3.5" />
                            ) : (
                              <Bookmark className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeUniversity(uni.universityId)}
                            title={t('移出对比', 'Remove column')}
                            className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              <CompareRow label={t('U.S. News 排名', 'U.S. News Rank')}>
                {items.map((uni) => {
                  const snap = uni.rankingsSummary?.US_NEWS;
                  const hasRank = snap?.rankInteger != null || uni.rankingUsNews != null;
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 last:border-r-0">
                      {hasRank ? (
                        <RankingBadge
                          source="US_NEWS"
                          snapshot={snap ?? { rankInteger: uni.rankingUsNews }}
                          year={snap?.year}
                          category={snap?.category ?? uni.rankingUsNewsCategory}
                          verificationId={snap?.verificationId}
                          language={language}
                        />
                      ) : (
                        <span className="text-xs text-slate-400">{notRankedLabel}</span>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('QS 世界排名', 'QS World Rank')}>
                {items.map((uni) => {
                  const snap = uni.rankingsSummary?.QS;
                  const hasRank = snap?.rankInteger != null || uni.rankingQs != null;
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 last:border-r-0">
                      {hasRank ? (
                        <RankingBadge
                          source="QS"
                          snapshot={snap ?? { rankInteger: uni.rankingQs }}
                          year={snap?.year}
                          category={snap?.category}
                          verificationId={snap?.verificationId}
                          language={language}
                        />
                      ) : (
                        <span className="text-xs text-slate-400">{notRankedLabel}</span>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('THE 世界排名', 'THE World Rank')}>
                {items.map((uni) => {
                  const snap = uni.rankingsSummary?.THE;
                  const hasRank = snap?.rankInteger != null || uni.rankingThe != null;
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 last:border-r-0">
                      {hasRank ? (
                        <RankingBadge
                          source="THE"
                          snapshot={snap ?? { rankInteger: uni.rankingThe }}
                          year={snap?.year}
                          category={snap?.category}
                          verificationId={snap?.verificationId}
                          language={language}
                        />
                      ) : (
                        <span className="text-xs text-slate-400">{notRankedLabel}</span>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('WSJ / College Pulse', 'WSJ / College Pulse')}>
                {items.map((uni) => {
                  const snap = uni.rankingsSummary?.WSJ;
                  const hasRank = snap?.rankInteger != null || uni.rankingWsj != null;
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 last:border-r-0">
                      {hasRank ? (
                        <RankingBadge
                          source="WSJ"
                          snapshot={snap ?? { rankInteger: uni.rankingWsj }}
                          year={snap?.year}
                          category={snap?.category}
                          verificationId={snap?.verificationId}
                          language={language}
                        />
                      ) : (
                        <span className="text-xs text-slate-400">{notRankedLabel}</span>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('Niche 综合评级', 'Niche Grade & Rank')}>
                {items.map((uni) => {
                  const snap = uni.rankingsSummary?.NICHE;
                  const hasRank =
                    snap?.rankInteger != null ||
                    Boolean(snap?.letterGrade) ||
                    uni.rankingNiche != null ||
                    Boolean(uni.nicheGrade);
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 last:border-r-0">
                      {hasRank ? (
                        <div className="space-y-1">
                          <RankingBadge
                            source="NICHE"
                            snapshot={
                              snap ?? {
                                rankInteger: uni.rankingNiche,
                                letterGrade: uni.nicheGrade,
                              }
                            }
                            year={snap?.year}
                            verificationId={snap?.verificationId}
                            language={language}
                          />
                          {snap?.reviewCount != null && snap.reviewCount > 0 && (
                            <div className="text-[10px] text-slate-400 tabular-nums">
                              {t(
                                `${snap.reviewCount.toLocaleString('en-US')} 条学生评价`,
                                `${snap.reviewCount.toLocaleString('en-US')} reviews`
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">{notRankedLabel}</span>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('普林斯顿评论特色榜', 'Princeton Review Top-20')}>
                {items.map((uni) => {
                  const badges = uni.princetonReviewBadges ?? [];
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      {badges.length === 0 ? (
                        <span className="text-xs text-slate-400">{notRankedLabel}</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {badges.slice(0, 3).map((b) => (
                            <RankingBadge
                              key={`${b.listKey}-${b.year}`}
                              source="PRINCETON_REVIEW"
                              snapshot={{ rankInteger: b.rank }}
                              year={b.year}
                              category={
                                language === 'en'
                                  ? b.listLabelEn
                                  : localizeZhText(
                                      language,
                                      getPrincetonTopicLabel(b.listKey, b.listLabelEn, language)
                                    )
                              }
                              verificationId={b.verificationId}
                              language={language}
                            />
                          ))}
                        </div>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('专业 / 学科排名', 'Subject / Major Rankings')}>
                {items.map((uni) => {
                  const allMajor = uni.majorRankings ?? [];
                  const filtered = intendedCip
                    ? allMajor.filter((m) => m.cip2 === intendedCip)
                    : allMajor;
                  const visible = filtered.filter((m) => m.category === 'OVERALL').slice(0, 3);
                  const toRender = visible.length > 0 ? visible : filtered.slice(0, 3);
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      {toRender.length === 0 ? (
                        <span className="text-xs text-slate-400">{notRankedLabel}</span>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          {toRender.map((mr) => (
                            <div key={`${mr.source}-${mr.category}-${mr.sourceSubjectName}-${mr.year}`}>
                              <RankingBadge
                                source={mr.source}
                                snapshot={mr}
                                year={mr.year}
                                category={mr.category}
                                sourceSubjectName={mr.sourceSubjectName}
                                degreeScope={mr.degreeScope}
                                verificationId={mr.verificationId}
                                language={language}
                                showScopeTag
                              />
                              <div className="mt-0.5 text-[10px] text-slate-500">
                                {mr.sourceSubjectName}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('参考分档与依据', 'Tier & Rationale')}>
                {items.map((uni) => {
                  const assessment = evaluateUniversityTier(uni, background);
                  const manualTier = getShortlistItem(uni.universityId)?.manualTier ?? null;
                  const effectiveTier = manualTier ?? assessment.tier;
                  const advisory =
                    language === 'en'
                      ? assessment.lowSelectivityAdvisoryEn
                      : assessment.lowSelectivityAdvisoryZh
                        ? localizeZhText(language, assessment.lowSelectivityAdvisoryZh)
                        : null;
                  const summary =
                    language === 'en'
                      ? assessment.rawSummaryEn
                      : localizeZhText(language, assessment.rawSummaryZh);

                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      {hasScores || manualTier !== null ? (
                        <div className="space-y-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-bold ${TIER_META[effectiveTier].badgeClass}`}
                          >
                            {getTierLabel(effectiveTier, language)}
                            {manualTier !== null && ` (${t('手动', 'Manual')})`}
                          </span>
                          <p className="text-[11px] leading-relaxed text-slate-600 tabular-nums">
                            {summary}
                          </p>
                          {assessment.dataGap === 'NO_TEST_PERCENTILES' && (
                            <p className="text-[11px] text-amber-700">
                              {t('未报送标化分位，仅参考录取率', 'No test percentiles; acceptance rate only')}
                            </p>
                          )}
                          {advisory && (
                            <p className="flex items-start gap-1 text-[11px] text-amber-800">
                              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" />
                              <span>{advisory}</span>
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">
                          {t('填写 SAT/ACT 后自动显示', 'Add SAT/ACT to evaluate')}
                        </span>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('官方录取率', 'Acceptance Rate')}>
                {items.map((uni) => {
                  const val = formatAcceptanceRate(uni.admissions.acceptanceRate);
                  const isMostAccessible = winners.mostAccessibleIds.has(uni.universityId);
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top font-mono font-bold text-slate-900 tabular-nums last:border-r-0">
                      <div>
                        {val ?? <span className="font-sans text-xs font-normal text-slate-400">{missingLabel}</span>}
                      </div>
                      {isMostAccessible && (
                        <CompareWinnerBadge
                          labelZh="最友好录取"
                          labelEn="Most Accessible"
                          language={language}
                        />
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label="SAT / ACT 25–75%">
                {items.map((uni) => {
                  const satVal = formatRange(uni.admissions.satTotal25, uni.admissions.satTotal75);
                  const actVal = formatRange(uni.admissions.actComposite25, uni.admissions.actComposite75);
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      {satVal || actVal ? (
                        <div className="space-y-2">
                          <AdmissionsFitRuler
                            admissions={uni.admissions}
                            background={background}
                            language={language}
                            compact
                          />
                          {satVal && actVal && (
                            <div className="font-mono text-[10.5px] text-slate-500 tabular-nums">
                              ACT {actVal}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="font-sans text-xs font-normal text-slate-400">{missingLabel}</span>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('预估州外总费用与预算', 'Est. Out-of-State COA')} highlight>
                {items.map((uni) => {
                  const coa = formatUsd(uni.cost.estimatedOutOfStateCoa);
                  const budgetFit = evaluateBudgetFit(uni, background);
                  const fitLabel =
                    language === 'en' ? budgetFit.labelEn : localizeZhText(language, budgetFit.labelZh);
                  const isLowestCoa = winners.lowestCoaIds.has(uni.universityId);
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      <div className="font-mono font-bold text-slate-900 tabular-nums">
                        {coa ? `${coa}/${t('年', 'yr')}` : <span className="font-sans text-xs font-normal text-slate-400">{missingLabel}</span>}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {isLowestCoa && (
                          <CompareWinnerBadge
                            labelZh="最低标价总费"
                            labelEn="Lowest COA"
                            language={language}
                          />
                        )}
                        {hasBudget && (
                          <span
                            className={`mt-1 inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${BUDGET_META[budgetFit.fit].badgeClass}`}
                          >
                            {fitLabel}
                          </span>
                        )}
                      </div>
                      <div className="mt-2">
                        <BudgetComparisonBar
                          cost={uni.cost}
                          financialAid={uni.financialAid}
                          annualBudgetUsd={background.annualBudgetUsd}
                          aidPerspective={aidPerspective}
                          language={language}
                        />
                      </div>
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('州内学费', 'In-State Tuition')}>
                {items.map((uni) => (
                  <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 font-mono text-slate-700 tabular-nums last:border-r-0">
                    {formatUsd(uni.cost.tuitionInState) ?? <span className="font-sans text-xs text-slate-400">{missingLabel}</span>}
                  </td>
                ))}
              </CompareRow>

              <CompareRow label={t('州外学费 / 食宿', 'Out-of-State Tuition / R&B')}>
                {items.map((uni) => {
                  const tuition = formatUsdCompact(uni.cost.tuitionOutOfState);
                  const rb = formatUsdCompact(uni.cost.roomAndBoard);
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 font-mono text-xs text-slate-700 tabular-nums last:border-r-0">
                      <div>
                        {t('学费', 'Tuition')}: {tuition ?? '—'}
                      </div>
                      <div className="text-slate-500">
                        {t('食宿', 'R&B')}: {rb ?? '—'}
                      </div>
                    </td>
                  );
                })}
              </CompareRow>

              <tr className="border-y border-emerald-200/80 bg-emerald-50/50">
                <td
                  colSpan={items.length + 1}
                  className="px-4 py-2 text-xs font-bold text-emerald-900"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>{t('奖学金与助学金 (Financial Aid & Scholarships)', 'Financial Aid & Scholarships')}</span>
                    <span className="rounded-md bg-white/80 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
                      {aidPerspective === 'international'
                        ? t('当前视角：国际生', 'Perspective: International')
                        : t('当前视角：本土/绿卡', 'Perspective: Domestic')}
                    </span>
                  </div>
                </td>
              </tr>

              <CompareRow label={t('Need-Blind 录取政策', 'Need-Blind Policy')}>
                {items.map((uni) => {
                  const fa = uni.financialAid;
                  const unverifiedLabel = t('暂无核验数据', 'Not verified');
                  const renderPolicyValue = (val: boolean | null | undefined) => {
                    if (val === true) {
                      return (
                        <span className="inline-flex rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-bold text-emerald-800 border border-emerald-200">
                          Need-Blind
                        </span>
                      );
                    }
                    if (val === false) {
                      return (
                        <span className="inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 border border-slate-200">
                          Need-Aware
                        </span>
                      );
                    }
                    return <span className="text-[11px] text-slate-400">{unverifiedLabel}</span>;
                  };

                  const rows =
                    aidPerspective === 'international'
                      ? [
                          { key: 'intl', label: t('国际生', 'Intl'), val: fa?.intlNeedBlind },
                          { key: 'dom', label: t('本土生', 'Dom.'), val: fa?.domesticNeedBlind },
                        ]
                      : [
                          { key: 'dom', label: t('本土生', 'Dom.'), val: fa?.domesticNeedBlind },
                          { key: 'intl', label: t('国际生', 'Intl'), val: fa?.intlNeedBlind },
                        ];

                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      <div className="space-y-1">
                        {rows.map((r) => (
                          <div key={r.key} className="flex items-center gap-1.5 text-xs">
                            <span className="w-11 shrink-0 text-[11px] font-medium text-slate-500">
                              {r.label}:
                            </span>
                            {renderPolicyValue(r.val)}
                          </div>
                        ))}
                      </div>
                      {fa?.aidDataSources?.policyAuditId && (
                        <div className="mt-1.5 font-mono text-[10px] text-slate-400">
                          {fa.aidDataSources.policyAuditId}
                        </div>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('需求满足比例 (CDS H2)', 'Meets 100% Need & % Met')}>
                {items.map((uni) => {
                  const fa = uni.financialAid;
                  const pctStr = formatAidPercent(fa?.pctNeedMet);
                  const hasData = fa?.meetsFullNeed != null || pctStr != null;
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      {!hasData ? (
                        <span className="text-xs text-slate-400">{missingLabel}</span>
                      ) : (
                        <div className="space-y-1">
                          {fa?.meetsFullNeed === true && (
                            <span className="inline-flex rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-bold text-indigo-800">
                              {t('满足 100% 需求', 'Meets 100% Need')}
                            </span>
                          )}
                          {pctStr && (
                            <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                              {pctStr}
                            </div>
                          )}
                          <div className="font-mono text-[10px] text-slate-400">
                            {fa?.aidDataSources?.cdsH ?? fa?.aidDataSources?.policyAuditId ?? 'CDS H2'}
                          </div>
                        </div>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('无贷款政策 (No-Loan)', 'No-Loan Policy')}>
                {items.map((uni) => {
                  const fa = uni.financialAid;
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      {fa?.noLoanPolicy === true ? (
                        <div className="space-y-1">
                          <span className="inline-flex rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[11px] font-bold text-teal-800">
                            {t('无贷款政策 (No-Loan)', 'No-Loan Policy')}
                          </span>
                          {fa.aidDataSources?.policyAuditId && (
                            <div className="font-mono text-[10px] text-slate-400">
                              {fa.aidDataSources.policyAuditId}
                            </div>
                          )}
                        </div>
                      ) : fa?.noLoanPolicy === false ? (
                        <div className="space-y-1">
                          <span className="text-xs text-slate-600">
                            {t('含助学贷款', 'Includes Loans')}
                          </span>
                          {fa.aidDataSources?.policyAuditId && (
                            <div className="font-mono text-[10px] text-slate-400">
                              {fa.aidDataSources.policyAuditId}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">{t('暂无核验数据', 'Not verified')}</span>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow
                label={t('平均净费用 (Net Price)', 'Average Net Price')}
                highlight={aidPerspective === 'domestic'}
              >
                {items.map((uni) => {
                  const fa = uni.financialAid;
                  const netPrice = formatUsd(fa?.avgNetPrice);
                  const isLowestNet = winners.lowestNetPriceIds.has(uni.universityId);
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      {netPrice ? (
                        <div className="space-y-0.5">
                          <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                            {netPrice}/{t('年', 'yr')}
                          </div>
                          {isLowestNet && (
                            <CompareWinnerBadge
                              labelZh="最低平均净费"
                              labelEn="Lowest Net Price"
                              language={language}
                            />
                          )}
                          {aidPerspective === 'international' && (
                            <div className="text-[10.5px] text-slate-500">
                              {t('本土生口径', 'Domestic cohort')}
                            </div>
                          )}
                          <div className="font-mono text-[10px] text-slate-400">
                            {fa?.aidDataSources?.ipedsSfa ?? 'IPEDS SFA'}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">{missingLabel}</span>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('平均助学金 (Grant)', 'Avg Need-Based / Inst. Grant')}>
                {items.map((uni) => {
                  const fa = uni.financialAid;
                  const needGrant = formatUsd(fa?.avgNeedBasedGrant);
                  const instGrant = formatUsd(fa?.avgInstitutionalGrant);
                  const pctGrant = formatAidPercent(fa?.pctReceivingGrant);
                  const primaryGrant = needGrant ?? instGrant;
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      {primaryGrant ? (
                        <div className="space-y-0.5">
                          <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                            {primaryGrant}/{t('年', 'yr')}
                          </div>
                          <div className="text-[10.5px] text-slate-500">
                            {needGrant
                              ? t('按需助学金 (CDS H2)', 'Need-based (CDS H2)')
                              : t('校内助学金 (IPEDS)', 'Institutional (IPEDS)')}
                            {pctGrant ? ` · ${pctGrant} ${t('获助', 'receiving')}` : ''}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {needGrant
                              ? fa?.aidDataSources?.cdsH ?? 'CDS H2'
                              : fa?.aidDataSources?.ipedsSfa ?? 'IPEDS SFA'}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">{missingLabel}</span>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('Merit 奖学金 (CDS H2A)', 'Merit Scholarships')}>
                {items.map((uni) => {
                  const fa = uni.financialAid;
                  const avgMerit = formatUsd(fa?.avgMeritAward);
                  const hasMeritInfo = fa?.offersMeritAid != null || avgMerit != null;
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      {!hasMeritInfo ? (
                        <span className="text-xs text-slate-400">{missingLabel}</span>
                      ) : (
                        <div className="space-y-1">
                          <div>
                            {fa?.offersMeritAid === true ? (
                              <span className="inline-flex rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold text-amber-800">
                                {t('提供 Merit 奖学金', 'Offered')}
                              </span>
                            ) : fa?.offersMeritAid === false ? (
                              <span className="inline-flex rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                {t('不提供 Merit', 'Not Offered')}
                              </span>
                            ) : null}
                          </div>
                          {avgMerit && (
                            <div className="font-mono text-xs font-bold text-slate-800 tabular-nums">
                              {t(`均奖 ${avgMerit}`, `Avg ${avgMerit}`)}
                            </div>
                          )}
                          <div className="font-mono text-[10px] text-slate-400">
                            {fa?.aidDataSources?.cdsH ?? 'CDS H2A'}
                          </div>
                        </div>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow
                label={t('国际生资助 (CDS H6)', 'International Student Aid')}
                highlight={aidPerspective === 'international'}
              >
                {items.map((uni) => {
                  const fa = uni.financialAid;
                  const intlAvg = formatUsd(fa?.intlAvgAward);
                  const recipients = formatCount(fa?.intlAidRecipients);
                  const isHighestIntlAid = winners.highestIntlAidIds.has(uni.universityId);
                  const hasIntlInfo =
                    fa?.intlNeedAidAvailable != null ||
                    fa?.intlMeritAidAvailable != null ||
                    fa?.intlAidNotAvailable != null ||
                    intlAvg != null;
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      {!hasIntlInfo ? (
                        <span className="text-xs text-slate-400">{missingLabel}</span>
                      ) : (
                        <div className="space-y-1">
                          <div className="flex flex-wrap gap-1">
                            {fa?.intlNeedAidAvailable === true && (
                              <span className="inline-flex rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10.5px] font-bold text-teal-800">
                                {t('按需助学金', 'Need-Based')}
                              </span>
                            )}
                            {fa?.intlMeritAidAvailable === true && (
                              <span className="inline-flex rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-bold text-amber-800">
                                {t('Merit 奖学金', 'Merit')}
                              </span>
                            )}
                            {fa?.intlAidNotAvailable === true &&
                              fa.intlNeedAidAvailable !== true &&
                              fa.intlMeritAidAvailable !== true && (
                                <span className="inline-flex rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600">
                                  {t('不提供国际生资助', 'Not Available')}
                                </span>
                              )}
                          </div>
                          {intlAvg && (
                            <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                              {t(`人均 ${intlAvg}`, `Avg ${intlAvg}`)}
                            </div>
                          )}
                          {isHighestIntlAid && (
                            <CompareWinnerBadge
                              labelZh="最高国际均助"
                              labelEn="Highest Intl Aid"
                              language={language}
                            />
                          )}
                          {recipients && (
                            <div className="text-[10.5px] text-slate-500 tabular-nums">
                              {t(`${recipients} 名国际生获助`, `${recipients} intl recipients`)}
                            </div>
                          )}
                          <div className="font-mono text-[10px] text-slate-400">
                            {fa?.aidDataSources?.cdsH ?? 'CDS H6'}
                          </div>
                        </div>
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('6年毕业率', '6-Yr Grad Rate')}>
                {items.map((uni) => {
                  const isHighestGrad = winners.highestGradRateIds.has(uni.universityId);
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top font-mono font-semibold text-slate-800 tabular-nums last:border-r-0">
                      <div>
                        {formatPercent(uni.outcomes.gradRate6yr) ?? <span className="font-sans text-xs font-normal text-slate-400">{missingLabel}</span>}
                      </div>
                      {isHighestGrad && (
                        <CompareWinnerBadge
                          labelZh="最高毕业率"
                          labelEn="Highest Grad Rate"
                          language={language}
                        />
                      )}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label={t('大一留存率', '1st-Yr Retention')}>
                {items.map((uni) => (
                  <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 font-mono text-slate-700 tabular-nums last:border-r-0">
                    {formatPercent(uni.outcomes.retentionRate) ?? <span className="font-sans text-xs text-slate-400">{missingLabel}</span>}
                  </td>
                ))}
              </CompareRow>

              <CompareRow label={t('本科在校人数', 'Undergrad Size')}>
                {items.map((uni) => (
                  <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 font-mono text-slate-700 tabular-nums last:border-r-0">
                    {formatCount(uni.outcomes.undergradEnrollment) ?? <span className="font-sans text-xs text-slate-400">{missingLabel}</span>}
                  </td>
                ))}
              </CompareRow>

              <CompareRow label={t('热门本科专业', 'Top Bachelor Majors')}>
                {items.map((uni) => (
                  <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                    {uni.topPrograms.length === 0 ? (
                      <span className="text-xs text-slate-400">{missingLabel}</span>
                    ) : (
                      <ul className="space-y-1.5 text-xs text-slate-700">
                        {uni.topPrograms.slice(0, 5).map((prog) => {
                          const formatted = formatProgramDisplayName(prog, language);
                          const primary = localizeZhText(language, formatted.primary);
                          const secondary = formatted.secondary
                            ? localizeZhText(language, formatted.secondary)
                            : null;
                          const tooltip = secondary
                            ? `${primary} (${secondary}) · CIP ${prog.cipCode}`
                            : `${primary} · CIP ${prog.cipCode}`;
                          const countText = formatCount(prog.completionsTotal);
                          return (
                            <li
                              key={`${prog.cipCode}-${prog.displayTitle}`}
                              title={tooltip}
                              className="flex items-start justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <div className="truncate font-medium text-slate-800">{primary}</div>
                                {secondary && (
                                  <div className="truncate text-[10px] leading-tight text-slate-400">
                                    {secondary}
                                  </div>
                                )}
                              </div>
                              {countText && (
                                <span className="shrink-0 whitespace-nowrap pt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                                  {language === 'en' ? countText : `${countText} ${localizeZhText(language, '人')}`}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </td>
                ))}
              </CompareRow>

              {hasAnyNotes && (
                <CompareRow label={t('家庭讨论备注', 'Family Notes')}>
                  {items.map((uni) => {
                    const note = getShortlistItem(uni.universityId)?.note.trim();
                    return (
                      <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top text-xs text-slate-700 last:border-r-0">
                        {note ? note : <span className="text-slate-400">—</span>}
                      </td>
                    );
                  })}
                </CompareRow>
              )}

              <CompareRow label={t('数据核验来源', 'Verification Source')}>
                {items.map((uni) => {
                  const uniAuthority = getOfficialDataAuthorityDetails(language, uni.provenance.academicYear);
                  const fullAuditTitle = `${uniAuthority.tooltip}${uni.unitId ? ` · UNITID ${uni.unitId}` : ''}`;
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top text-[11px] text-slate-500 last:border-r-0">
                      <div className="flex items-center gap-1" title={fullAuditTitle}>
                        <Database className="h-3 w-3 shrink-0 text-slate-400" />
                        <span>{formatOfficialDataSource(language, uni.provenance.academicYear, 'compact')}</span>
                      </div>
                      {uni.provenance.hasCdsData && (
                        <div
                          title={getCdsAuthorityTooltip(language, '2024–25')}
                          className="mt-1 inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700"
                        >
                          <ShieldCheck className="h-3 w-3" />
                          {formatCdsSourceLabel(language, '2024–25', true)}
                        </div>
                      )}
                    </td>
                  );
                })}
              </CompareRow>
            </tbody>
          </table>
        </div>
        </div>
      )}

      <ShareShortlistModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        language={language}
        items={shareItems}
        background={background}
        academicYear={itemsAcademicYear}
      />
    </div>
  );
}

function CompareRow({
  label,
  highlight = false,
  children,
}: {
  label: string;
  highlight?: boolean;
  children: React.ReactNode;
}) {
  return (
    <tr className={highlight ? 'bg-blue-50/35' : 'hover:bg-slate-50/40'}>
      <th
        scope="row"
        className={`sticky left-0 z-10 border-r border-slate-200 px-4 py-3 text-left text-xs font-semibold text-slate-600 print:static ${
          highlight ? 'bg-blue-50 text-slate-900' : 'bg-white'
        }`}
      >
        {label}
      </th>
      {children}
    </tr>
  );
}
