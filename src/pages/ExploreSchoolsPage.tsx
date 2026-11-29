/**
 * @intent Zero-barrier US undergraduate data workbench (/explore) backed by IPEDS with progressive soft tiering and chat handoff banner (PRD-011, PRD-309).
 * @constraint All statistics come from /api/explore/* with verifiable provenance; no external links or login walls.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Database,
  FilterX,
  Info,
  Loader2,
  MapPin,
  MessageSquare,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import BackgroundBar, { fetchExploreFiltersOnce } from '../components/BackgroundBar';
import DataSourceBadge from '../components/DataSourceBadge';
import { getCip2Label } from '../utils/cipDictionary';
import type {
  ControlType,
  ExploreFiltersResponse,
  ExploreUniversitiesResponse,
  ExploreUniversityItem,
} from '../types/explore';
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

const SORT_OPTIONS: ReadonlyArray<{ value: string; labelZh: string; labelEn: string }> = [
  { value: 'default', labelZh: '默认推荐', labelEn: 'Recommended' },
  { value: 'usnews_asc', labelZh: 'U.S. News 排名', labelEn: 'U.S. News Rank' },
  { value: 'accept_asc', labelZh: '录取率由低到高', labelEn: 'Acceptance: Low to High' },
  { value: 'accept_desc', labelZh: '录取率由高到低', labelEn: 'Acceptance: High to Low' },
  { value: 'coa_asc', labelZh: '预估总费用由低到高', labelEn: 'Est. COA: Low to High' },
  { value: 'grad_desc', labelZh: '6年毕业率由高到低', labelEn: '6-Yr Grad Rate: High to Low' },
  { value: 'enrollment_desc', labelZh: '本科规模由大到小', labelEn: 'Undergrad Size: Largest' },
];

const PHASE2_REGIONS: ReadonlyArray<{ labelZh: string; labelEn: string }> = [
  { labelZh: '英国本科', labelEn: 'UK Undergrad' },
  { labelZh: '香港 / 新加坡', labelEn: 'HK / SG' },
  { labelZh: '澳大利亚 / 加拿大', labelEn: 'AU / CA' },
];

export default function ExploreSchoolsPage({ language }: ExploreSchoolsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { background, toggleShortlist, getShortlistItem } = useExploreWorkspace();
  const t = (zh: string, en: string) => localize(language, zh, en);

  const queryParam = searchParams.get('q') ?? '';
  const cipParam = searchParams.get('cip') ?? '';
  const controlParam = (searchParams.get('control') ?? '') as '' | ControlType;
  const stateParam = searchParams.get('state') ?? '';
  const maxCoaParam = searchParams.get('maxCoa') ?? '';
  const onlyRankedParam = searchParams.get('onlyRanked') === 'true';
  const sortParam = searchParams.get('sort') ?? 'default';
  const pageParam = Math.max(1, Number(searchParams.get('page') ?? '1') || 1);
  const fromChatParam = searchParams.get('from') === 'chat';

  const [chatBannerDismissed, setChatBannerDismissed] = useState(false);
  const [searchDraft, setSearchDraft] = useState(queryParam);
  const [customCoaOpen, setCustomCoaOpen] = useState(false);
  const [customCoaDraft, setCustomCoaDraft] = useState('');
  const [filters, setFilters] = useState<ExploreFiltersResponse | null>(null);
  const [result, setResult] = useState<ExploreUniversitiesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (fromChatParam) {
      setChatBannerDismissed(false);
    }
  }, [fromChatParam]);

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
    if (stateParam) apiParams.set('state', stateParam);
    if (maxCoaParam) apiParams.set('maxCoa', maxCoaParam);
    if (onlyRankedParam) apiParams.set('onlyRanked', 'true');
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
  }, [queryParam, cipParam, controlParam, stateParam, maxCoaParam, onlyRankedParam, sortParam, pageParam]);

  const updateFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    if (key !== 'page') {
      next.delete('page');
    }
    setSearchParams(next);
  };

  const hasAnyFilter = Boolean(
    queryParam || cipParam || controlParam || stateParam || maxCoaParam || onlyRankedParam || sortParam !== 'default'
  );

  const resetFilters = () => {
    setSearchDraft('');
    setCustomCoaOpen(false);
    setCustomCoaDraft('');
    setSearchParams(new URLSearchParams());
  };

  const applyCustomCoa = () => {
    const trimmed = customCoaDraft.trim();
    if (!trimmed) {
      setCustomCoaOpen(false);
      updateFilter('maxCoa', null);
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      updateFilter('maxCoa', String(Math.round(parsed)));
      setCustomCoaOpen(false);
    }
  };

  const totalCatalogCount = filters?.summary.totalUniversities ?? null;
  const catalogAcademicYear = filters?.summary.dataProvenance?.academicYearLabel ?? null;
  const compactSourceLabel = formatOfficialDataSource(language, catalogAcademicYear, 'compact');
  const pagination = result?.pagination;

  const hasScores = background.sat != null || background.act != null;
  const hasBudget = background.annualBudgetUsd != null;

  const dbCoaOptions = filters?.coaOptions ?? [];
  const coaRangeMax = filters?.summary.coaRange.max ?? null;
  const coaMaxK =
    coaRangeMax != null && Number.isFinite(coaRangeMax)
      ? Math.round(coaRangeMax / 1000)
      : null;
  const rankedCount = filters?.summary.rankedCount ?? null;

  const hasCustomCipOption =
    Boolean(cipParam) && !(filters?.cipFamilies ?? []).some((fam) => fam.code === cipParam);
  const customCipLabel = hasCustomCipOption ? getCip2Label(cipParam) : null;
  const hasCustomStateOption =
    Boolean(stateParam) && !(filters?.states ?? []).some((st) => st.code === stateParam);
  const hasCustomMaxCoaOption =
    Boolean(maxCoaParam) && !dbCoaOptions.some((opt) => String(opt.maxUsd) === maxCoaParam);
  const customMaxCoaNum =
    hasCustomMaxCoaOption && Number.isFinite(Number(maxCoaParam)) && Number(maxCoaParam) > 0
      ? Number(maxCoaParam)
      : null;
  const customMaxCoaDisplay =
    customMaxCoaNum != null
      ? customMaxCoaNum >= 1000
        ? `$${Math.round(customMaxCoaNum / 1000)}K`
        : `$${Math.round(customMaxCoaNum)}`
      : null;

  const controlOptions: ReadonlyArray<{
    value: '' | ControlType;
    labelZh: string;
    labelEn: string;
    count: number | null;
  }> = [
    {
      value: '',
      labelZh: '全部',
      labelEn: 'All',
      count: filters ? totalCatalogCount : null,
    },
    {
      value: 'PUBLIC',
      labelZh: '公立',
      labelEn: 'Public',
      count: filters ? (filters.controlCounts.PUBLIC ?? 0) : null,
    },
    {
      value: 'PRIVATE_NONPROFIT',
      labelZh: '私立非营利',
      labelEn: 'Private',
      count: filters ? (filters.controlCounts.PRIVATE_NONPROFIT ?? 0) : null,
    },
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
      {fromChatParam && !chatBannerDismissed && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-blue-200/90 bg-blue-50/90 px-4 py-2.5 text-xs text-blue-900">
          <div className="flex flex-wrap items-center gap-2">
            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-blue-600" />
            <span className="font-medium">
              {t(
                '已自动带入刚才对话整理的选校条件',
                'Filters from your discovery conversation have been applied'
              )}
            </span>
            <Link
              to="/"
              className="inline-flex items-center font-bold text-blue-700 underline decoration-blue-300 underline-offset-2 transition-colors hover:text-blue-900"
            >
              {t('返回继续聊', 'Back to chat')}
            </Link>
          </div>
          <button
            type="button"
            onClick={() => setChatBannerDismissed(true)}
            aria-label={t('关闭提示', 'Dismiss notice')}
            className="rounded-lg p-1 text-blue-600 transition-colors hover:bg-blue-100 hover:text-blue-900 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs">
            <span>
              {totalCatalogCount != null
                ? t(
                    `美国本科 · ${totalCatalogCount.toLocaleString('en-US')} 所`,
                    `US Undergrad · ${totalCatalogCount.toLocaleString('en-US')} Schools`
                  )
                : t('美国本科', 'US Undergrad')}
            </span>
            <span className="rounded-md bg-white/20 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide">
              {t(
                catalogAcademicYear ? `教育部数据 ${catalogAcademicYear}` : '教育部官方数据',
                catalogAcademicYear ? `Dept. of Ed. ${catalogAcademicYear}` : 'Dept. of Ed.'
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {PHASE2_REGIONS.map((region) => (
              <span
                key={region.labelEn}
                title={t('Phase 2 权威数据接入筹备中', 'Authoritative data in preparation for Phase 2')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-slate-200 bg-slate-100/80 px-3 py-1.5 text-xs font-medium text-slate-400 select-none"
              >
                <span>{t(region.labelZh, region.labelEn)}</span>
                <span className="rounded bg-slate-200/70 px-1 py-0.5 text-[10px] font-semibold text-slate-500">
                  {t('Phase 2 筹备中', 'Phase 2')}
                </span>
              </span>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
          <span>{t('数据来源：', 'Source:')}</span>
          <DataSourceBadge
            variant="inline"
            align="right"
            language={language}
            academicYear={catalogAcademicYear}
            suffixText={t(
              '全美四年制公立与非营利私立高校依法年度申报',
              'Mandatory annual filings by U.S. 4-yr public & private nonprofit colleges'
            )}
          />
        </div>
      </div>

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
                    ? t(`已选多州 (${stateParam})`, `Multiple States (${stateParam})`)
                    : stateParam}
                </option>
              )}
              {(filters?.states ?? []).map((st) => (
                <option key={st.code} value={st.code}>
                  {st.code} ({st.count})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              aria-label={t('排序方式', 'Sort by')}
              value={sortParam}
              onChange={(e) => updateFilter('sort', e.target.value === 'default' ? null : e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t('排序：', 'Sort: ')}
                  {t(opt.labelZh, opt.labelEn)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs">
              {controlOptions.map((opt) => {
                const active = controlParam === opt.value;
                return (
                  <button
                    key={opt.labelEn}
                    type="button"
                    onClick={() => updateFilter('control', opt.value || null)}
                    className={`rounded-lg px-2.5 py-1 font-semibold transition-colors cursor-pointer ${
                      active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>{t(opt.labelZh, opt.labelEn)}</span>
                    {opt.count != null && (
                      <span className={`ml-1 font-normal tabular-nums ${active ? 'text-slate-500' : 'text-slate-400'}`}>
                        ({opt.count.toLocaleString('en-US')})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="inline-flex flex-wrap items-center gap-1.5">
              <select
                aria-label={t('最高年度预估费用', 'Max Annual COA')}
                value={customCoaOpen ? '__custom__' : maxCoaParam}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__custom__') {
                    setCustomCoaDraft(maxCoaParam);
                    setCustomCoaOpen(true);
                    return;
                  }
                  setCustomCoaOpen(false);
                  setCustomCoaDraft('');
                  updateFilter('maxCoa', val || null);
                }}
                className="rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs font-semibold text-slate-700 focus:border-blue-500 focus:bg-white focus:outline-none"
              >
                <option value="">
                  {coaMaxK != null
                    ? t(`费用不限（全库最高 $${coaMaxK}K/年）`, `Any COA (up to $${coaMaxK}K/yr)`)
                    : t('费用不限', 'Any COA')}
                </option>
                {dbCoaOptions.map((opt) => {
                  const k = Math.round(opt.maxUsd / 1000);
                  const countText = opt.count.toLocaleString('en-US');
                  return (
                    <option key={opt.maxUsd} value={String(opt.maxUsd)}>
                      {t(`≤ $${k}K / 年 (${countText} 所)`, `≤ $${k}K / yr (${countText})`)}
                    </option>
                  );
                })}
                {hasCustomMaxCoaOption && (
                  <option value={maxCoaParam}>
                    {customMaxCoaDisplay != null
                      ? filters
                        ? t(`≤ ${customMaxCoaDisplay} / 年 (自定义)`, `≤ ${customMaxCoaDisplay} / yr (Custom)`)
                        : t(`≤ ${customMaxCoaDisplay} / 年`, `≤ ${customMaxCoaDisplay} / yr`)
                      : maxCoaParam}
                  </option>
                )}
                <option value="__custom__">
                  {t('自定义费用上限...', 'Custom max COA...')}
                </option>
              </select>

              {customCoaOpen && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    applyCustomCoa();
                  }}
                  className="inline-flex items-center gap-1"
                >
                  <div className="relative">
                    <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">
                      $
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoFocus
                      aria-label={t('自定义最高年度费用（美元）', 'Custom max annual COA (USD)')}
                      value={customCoaDraft}
                      onChange={(e) => setCustomCoaDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 8))}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setCustomCoaOpen(false);
                        }
                      }}
                      placeholder={t('如 100000', 'e.g. 100000')}
                      className="w-28 rounded-xl border border-blue-300 bg-white py-1.5 pl-5 pr-2 text-xs font-semibold text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/15"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-xl bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 cursor-pointer"
                  >
                    {t('应用', 'Apply')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomCoaOpen(false)}
                    aria-label={t('取消自定义费用', 'Cancel custom COA')}
                    className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </form>
              )}
            </div>

            <button
              type="button"
              onClick={() => updateFilter('onlyRanked', onlyRankedParam ? null : 'true')}
              aria-pressed={onlyRankedParam}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                onlyRankedParam
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Award className="h-3.5 w-3.5" />
              {rankedCount != null
                ? t(
                    `仅看有排名院校 (${rankedCount.toLocaleString('en-US')} 所)`,
                    `Ranked Only (${rankedCount.toLocaleString('en-US')})`
                  )
                : t('仅看有排名院校', 'Ranked Only')}
            </button>

            {hasAnyFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
              >
                <FilterX className="h-3.5 w-3.5" />
                {t('清除筛选', 'Clear filters')}
              </button>
            )}
          </div>

          <div className="text-xs text-slate-500 tabular-nums">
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
      </section>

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
              '可以尝试放宽费用上限、取消「仅看有排名院校」或更换专业大类关键词。',
              'Try widening the COA cap, toggling off Ranked Only, or clearing a filter.'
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
        <div className={`grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 ${loading ? 'opacity-65 transition-opacity' : ''}`}>
          {(result?.items ?? []).map((uni) => {
            const shortlistedItem = getShortlistItem(uni.universityId);
            return (
              <UniversityExploreCard
                key={uni.universityId}
                uni={uni}
                language={language}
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
  );
}

interface UniversityExploreCardProps {
  uni: ExploreUniversityItem;
  language: ExploreLanguage;
  hasScores: boolean;
  hasBudget: boolean;
  background: ReturnType<typeof useExploreWorkspace>['background'];
  shortlisted: boolean;
  manualTier: 'REACH' | 'TARGET' | 'SAFETY' | null;
  onToggleShortlist: () => void;
}

function UniversityExploreCard({
  uni,
  language,
  hasScores,
  hasBudget,
  background,
  shortlisted,
  manualTier,
  onToggleShortlist,
}: UniversityExploreCardProps) {
  const [showProvenance, setShowProvenance] = useState(false);
  const [showReason, setShowReason] = useState(false);

  const t = (zh: string, en: string) => localize(language, zh, en);

  const tierAssessment = useMemo(() => evaluateUniversityTier(uni, background), [uni, background]);
  const budgetAssessment = useMemo(() => evaluateBudgetFit(uni, background), [uni, background]);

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
    <article className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs transition-all hover:border-slate-300 hover:shadow-md">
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

          {uni.rankingUsNews != null && (
            <span className="shrink-0 rounded-lg border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-xs font-bold text-amber-800 tabular-nums">
              #{uni.rankingUsNews}
            </span>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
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

        <dl className="mt-4 grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-3.5">
          <div className="rounded-xl bg-slate-50/80 px-3 py-2">
            <dt className="text-[11px] font-medium text-slate-500">{t('官方录取率', 'Acceptance Rate')}</dt>
            <dd className="mt-0.5 text-sm font-bold text-slate-900 tabular-nums">
              {acceptStr ?? <span className="text-xs font-normal text-slate-400">{missingLabel}</span>}
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50/80 px-3 py-2">
            <dt className="text-[11px] font-medium text-slate-500">{testLabel}</dt>
            <dd className="mt-0.5 text-sm font-bold text-slate-900 tabular-nums">
              {testValue ?? <span className="text-xs font-normal text-slate-400">{missingLabel}</span>}
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50/80 px-3 py-2">
            <dt className="text-[11px] font-medium text-slate-500">{t('预估州外总费用', 'Est. Out-of-State COA')}</dt>
            <dd className="mt-0.5 text-sm font-bold text-slate-900 tabular-nums">
              {coaStr ? `${coaStr}/${t('年', 'yr')}` : <span className="text-xs font-normal text-slate-400">{missingLabel}</span>}
            </dd>
          </div>
          <div className="rounded-xl bg-slate-50/80 px-3 py-2">
            <dt className="text-[11px] font-medium text-slate-500">{t('6年毕业率', '6-Yr Grad Rate')}</dt>
            <dd className="mt-0.5 text-sm font-bold text-slate-900 tabular-nums">
              {gradStr ?? <span className="text-xs font-normal text-slate-400">{missingLabel}</span>}
            </dd>
          </div>
        </dl>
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
