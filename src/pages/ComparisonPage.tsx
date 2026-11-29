/**
 * @intent Open-access side-by-side US undergrad comparison matrix with print/PDF layout and family shortlist sharing (PRD-011, PRD-403).
 * @constraint Hydrate all displayed statistics strictly from /api/explore/compare with verifiable IPEDS provenance.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  Database,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import BackgroundBar from '../components/BackgroundBar';
import DataSourceBadge from '../components/DataSourceBadge';
import ShareShortlistModal from '../components/ShareShortlistModal';
import type {
  ExploreCompareItem,
  ExploreCompareResponse,
  ExploreUniversitiesResponse,
  ExploreUniversityItem,
  SharedShortlistInputItem,
} from '../types/explore';
import { formatProgramDisplayName } from '../utils/cipDictionary';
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
import { evaluateBudgetFit, evaluateUniversityTier } from '../utils/tieringEngine';

interface ComparisonPageProps {
  language?: ExploreLanguage;
}

const MAX_COMPARE_SCHOOLS = 12;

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
      body: JSON.stringify({ universityIds: selectedIds }),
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
  }, [selectedIdsKey]);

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
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">
            {t('院校横向对比表', 'Side-by-Side University Comparison')}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-500 sm:text-sm">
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
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs print:overflow-visible print:rounded-none print:border-slate-300 print:shadow-none">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/90">
                <th className="sticky left-0 z-10 w-44 min-w-[160px] border-r border-slate-200 bg-slate-50 px-4 py-3.5 text-xs font-bold uppercase tracking-wide text-slate-500 print:static">
                  {t('核心对比维度', 'Comparison Dimension')}
                </th>
                {items.map((uni) => {
                  const shortlisted = Boolean(getShortlistItem(uni.universityId));
                  return (
                    <th
                      key={uni.universityId}
                      className="min-w-[200px] border-r border-slate-200/80 px-4 py-3.5 align-top last:border-r-0"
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
                {items.map((uni) => (
                  <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 font-mono font-bold text-slate-900 tabular-nums last:border-r-0">
                    {uni.rankingUsNews != null ? `#${uni.rankingUsNews}` : <span className="font-sans text-xs font-normal text-slate-400">—</span>}
                  </td>
                ))}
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
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 font-mono font-bold text-slate-900 tabular-nums last:border-r-0">
                      {val ?? <span className="font-sans text-xs font-normal text-slate-400">{missingLabel}</span>}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label="SAT 25–75%">
                {items.map((uni) => {
                  const val = formatRange(uni.admissions.satTotal25, uni.admissions.satTotal75);
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 font-mono font-semibold text-slate-800 tabular-nums last:border-r-0">
                      {val ?? <span className="font-sans text-xs font-normal text-slate-400">{missingLabel}</span>}
                    </td>
                  );
                })}
              </CompareRow>

              <CompareRow label="ACT 25–75%">
                {items.map((uni) => {
                  const val = formatRange(uni.admissions.actComposite25, uni.admissions.actComposite75);
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 font-mono font-semibold text-slate-800 tabular-nums last:border-r-0">
                      {val ?? <span className="font-sans text-xs font-normal text-slate-400">{missingLabel}</span>}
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
                  return (
                    <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 align-top last:border-r-0">
                      <div className="font-mono font-bold text-slate-900 tabular-nums">
                        {coa ? `${coa}/${t('年', 'yr')}` : <span className="font-sans text-xs font-normal text-slate-400">{missingLabel}</span>}
                      </div>
                      {hasBudget && (
                        <span
                          className={`mt-1 inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${BUDGET_META[budgetFit.fit].badgeClass}`}
                        >
                          {fitLabel}
                        </span>
                      )}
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

              <CompareRow label={t('6年毕业率', '6-Yr Grad Rate')}>
                {items.map((uni) => (
                  <td key={uni.universityId} className="border-r border-slate-100 px-4 py-3 font-mono font-semibold text-slate-800 tabular-nums last:border-r-0">
                    {formatPercent(uni.outcomes.gradRate6yr) ?? <span className="font-sans text-xs font-normal text-slate-400">{missingLabel}</span>}
                  </td>
                ))}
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
          highlight ? 'bg-blue-50/80 text-slate-900' : 'bg-white'
        }`}
      >
        {label}
      </th>
      {children}
    </tr>
  );
}
