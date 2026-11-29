import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, FilterX, Globe, Home, Info, Search, SlidersHorizontal, X } from 'lucide-react';
import type {
  AidPerspective,
  ControlType,
  ExploreCoaDistribution,
  ExploreFiltersResponse,
  ExploreLiveFacets,
} from '../types/explore';
import { localize, localizeZhText, type ExploreLanguage } from '../utils/exploreDisplay';
import {
  ACCEPT_TIER_OPTIONS,
  CAMPUS_SIZE_OPTIONS,
  DOMESTIC_AID_POLICY_OPTIONS,
  formatStateLabel,
  GRAD_RATE_OPTIONS,
  INTL_AID_POLICY_OPTIONS,
  MIN_AVG_AID_OPTIONS,
  NET_PRICE_MAX_OPTIONS,
  NICHE_GRADE_OPTIONS,
  parseMultiParam,
  POPULAR_PRESETS,
  RANK_MAX_OPTIONS,
  resolveAidPerspective,
  RETENTION_OPTIONS,
  toggleMultiParam,
  US_CENSUS_REGIONS,
  USN_CATEGORY_OPTIONS,
} from '../utils/exploreFacets';
import { getPrincetonTopicLabel } from '../utils/rankingEngine';

interface ExploreFilterSidebarProps {
  language: ExploreLanguage;
  searchParams: URLSearchParams;
  setSearchParams: (next: URLSearchParams) => void;
  facets?: ExploreLiveFacets;
  filters: ExploreFiltersResponse | null;
  activeFilterCount: number;
  onResetAll: () => void;
  onCloseDrawer?: () => void;
}

export default function ExploreFilterSidebar({
  language,
  searchParams,
  setSearchParams,
  facets,
  filters,
  activeFilterCount,
  onResetAll,
  onCloseDrawer,
}: ExploreFilterSidebarProps) {
  const t = (zh: string, en: string) => localize(language, zh, en);

  const selectedControls = parseMultiParam(searchParams.get('control'));
  const selectedUsnCategories = parseMultiParam(searchParams.get('usnCategory'));
  const selectedAcceptTiers = parseMultiParam(searchParams.get('acceptTier'));
  const selectedSizes = parseMultiParam(searchParams.get('size'));
  const selectedRegions = parseMultiParam(searchParams.get('region'));
  const selectedStates = parseMultiParam(searchParams.get('state'));
  const selectedNicheGrades = parseMultiParam(searchParams.get('nicheGrade'));
  const selectedPrincetonTopics = parseMultiParam(searchParams.get('princetonTopic'));
  const selectedAidPolicies = parseMultiParam(searchParams.get('aidPolicy'));

  const aidPerspective: AidPerspective = resolveAidPerspective(
    searchParams.get('aidPerspective'),
    language
  );
  const meritAidActive = searchParams.get('meritAid') === '1';
  const minNetPriceParam = searchParams.get('minNetPrice') ?? '';
  const maxNetPriceParam = searchParams.get('maxNetPrice') ?? '';
  const minAvgAidParam = searchParams.get('minAvgAid') ?? '';

  const minCoaParam = searchParams.get('minCoa') ?? '';
  const maxCoaParam = searchParams.get('maxCoa') ?? '';
  const satMinParam = searchParams.get('satMin') ?? '';
  const satMaxParam = searchParams.get('satMax') ?? '';
  const actMinParam = searchParams.get('actMin') ?? '';
  const actMaxParam = searchParams.get('actMax') ?? '';
  const gradRateMinParam = searchParams.get('gradRateMin') ?? '';
  const retentionMinParam = searchParams.get('retentionMin') ?? '';
  const rankMaxParam = searchParams.get('rankMax') ?? '';

  const [netPriceMinDraft, setNetPriceMinDraft] = useState(minNetPriceParam);
  const [netPriceMaxDraft, setNetPriceMaxDraft] = useState(maxNetPriceParam);
  const [satMinDraft, setSatMinDraft] = useState(satMinParam);
  const [satMaxDraft, setSatMaxDraft] = useState(satMaxParam);
  const [actMinDraft, setActMinDraft] = useState(actMinParam);
  const [actMaxDraft, setActMaxDraft] = useState(actMaxParam);

  const [stateSearch, setStateSearch] = useState('');
  const [showAllStates, setShowAllStates] = useState(false);
  const [prSearch, setPrSearch] = useState('');
  const [showAllPr, setShowAllPr] = useState(false);

  useEffect(() => {
    setNetPriceMinDraft(minNetPriceParam);
    setNetPriceMaxDraft(maxNetPriceParam);
  }, [minNetPriceParam, maxNetPriceParam]);

  useEffect(() => {
    setSatMinDraft(satMinParam);
    setSatMaxDraft(satMaxParam);
  }, [satMinParam, satMaxParam]);

  useEffect(() => {
    setActMinDraft(actMinParam);
    setActMaxDraft(actMaxParam);
  }, [actMinParam, actMaxParam]);

  const setSingleParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    next.delete('page');
    setSearchParams(next);
  };

  const handleToggleMulti = (key: string, value: string) => {
    setSearchParams(toggleMultiParam(searchParams, key, value));
  };

  const isPresetActive = (params: Record<string, string>): boolean =>
    Object.entries(params).every(([k, v]) => searchParams.get(k) === v);

  const togglePreset = (params: Record<string, string>) => {
    const active = isPresetActive(params);
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(params)) {
      if (active) {
        next.delete(k);
      } else {
        next.set(k, v);
      }
    }
    next.delete('page');
    setSearchParams(next);
  };

  const applyRangeParams = (pairs: Array<[string, string]>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, raw] of pairs) {
      const cleaned = raw.trim();
      const num = Number(cleaned);
      if (cleaned && Number.isFinite(num) && num > 0) {
        next.set(key, String(Math.round(num)));
      } else {
        next.delete(key);
      }
    }
    next.delete('page');
    setSearchParams(next);
  };

  const allStatesList = useMemo(() => {
    const baseStates = filters?.states ?? [];
    const seen = new Set<string>();
    const combined: Array<{ code: string; count: number; label: string }> = [];

    for (const st of baseStates) {
      seen.add(st.code);
      const liveCount = facets ? (facets.states[st.code] ?? 0) : st.count;
      combined.push({
        code: st.code,
        count: liveCount,
        label: localizeZhText(language, formatStateLabel(st.code, language)),
      });
    }
    for (const code of selectedStates) {
      if (!seen.has(code)) {
        combined.push({
          code,
          count: facets ? (facets.states[code] ?? 0) : 0,
          label: localizeZhText(language, formatStateLabel(code, language)),
        });
      }
    }
    combined.sort((a, b) => {
      const aSel = selectedStates.includes(a.code) ? 0 : 1;
      const bSel = selectedStates.includes(b.code) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      if (b.count !== a.count) return b.count - a.count;
      return a.code.localeCompare(b.code);
    });
    return combined;
  }, [filters, facets, selectedStates, language]);

  const visibleStates = useMemo(() => {
    const q = stateSearch.trim().toLowerCase();
    const filtered = q
      ? allStatesList.filter(
          (s) => s.code.toLowerCase().includes(q) || s.label.toLowerCase().includes(q)
        )
      : allStatesList;
    return q || showAllStates ? filtered : filtered.slice(0, 8);
  }, [allStatesList, stateSearch, showAllStates]);

  const allPrTopics = useMemo(() => {
    return (filters?.princetonTopics ?? []).map((topic) => {
      const liveCount = facets ? (facets.princetonTopics[topic.listKey] ?? 0) : topic.count;
      const label =
        language === 'en'
          ? topic.listLabelEn
          : localizeZhText(language, getPrincetonTopicLabel(topic.listKey, topic.listLabelEn, language));
      return {
        listKey: topic.listKey,
        label,
        labelEn: topic.listLabelEn,
        count: liveCount,
      };
    });
  }, [filters, facets, language]);

  const visiblePrTopics = useMemo(() => {
    const q = prSearch.trim().toLowerCase();
    const filtered = q
      ? allPrTopics.filter(
          (tp) =>
            tp.label.toLowerCase().includes(q) ||
            tp.labelEn.toLowerCase().includes(q) ||
            tp.listKey.toLowerCase().includes(q)
        )
      : allPrTopics;
    return q || showAllPr ? filtered : filtered.slice(0, 6);
  }, [allPrTopics, prSearch, showAllPr]);

  const controlRows: Array<{ value: ControlType; labelZh: string; labelEn: string; count?: number }> = [
    {
      value: 'PUBLIC',
      labelZh: '公立大学',
      labelEn: 'Public',
      count: facets ? facets.control.PUBLIC : filters?.controlCounts.PUBLIC,
    },
    {
      value: 'PRIVATE_NONPROFIT',
      labelZh: '私立非营利大学',
      labelEn: 'Private Nonprofit',
      count: facets ? facets.control.PRIVATE_NONPROFIT : filters?.controlCounts.PRIVATE_NONPROFIT,
    },
  ];

  return (
    <div className="rounded-2xl border border-slate-200/90 bg-white shadow-xs">
      <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-blue-600" />
          <h2 className="text-sm font-bold text-slate-900">
            {t('多维精细筛选', 'Filter Results')}
          </h2>
          {activeFilterCount > 0 && (
            <span className="rounded-full bg-blue-100 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-700 tabular-nums">
              {activeFilterCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={onResetAll}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-blue-600 transition-colors hover:bg-blue-50 cursor-pointer"
            >
              <FilterX className="h-3 w-3" />
              {t('重置', 'Reset')}
            </button>
          )}
          {onCloseDrawer && (
            <button
              type="button"
              onClick={onCloseDrawer}
              aria-label={t('关闭筛选栏', 'Close filters')}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="divide-y divide-slate-100">
        <FilterSection title={t('热门快捷筛选', 'Popular Filters')} defaultOpen>
          <div className="space-y-1.5">
            {POPULAR_PRESETS.map((preset) => {
              const checked = isPresetActive(preset.params);
              return (
                <FacetCheckboxRow
                  key={preset.id}
                  label={t(preset.labelZh, preset.labelEn)}
                  checked={checked}
                  onChange={() => togglePreset(preset.params)}
                />
              );
            })}
          </div>
        </FilterSection>

        <FilterSection title={t('院校性质与类别', 'Institution Type & Control')} defaultOpen>
          <div className="space-y-1.5">
            {controlRows.map((row) => (
              <FacetCheckboxRow
                key={row.value}
                label={t(row.labelZh, row.labelEn)}
                count={row.count}
                checked={selectedControls.includes(row.value)}
                onChange={() => handleToggleMulti('control', row.value)}
              />
            ))}
          </div>
          <div className="mt-2.5 border-t border-slate-100 pt-2.5 space-y-1.5">
            {USN_CATEGORY_OPTIONS.map((opt) => (
              <FacetCheckboxRow
                key={opt.value}
                label={t(opt.labelZh, opt.labelEn)}
                count={facets?.usnCategory[opt.value]}
                checked={selectedUsnCategories.includes(opt.value)}
                onChange={() => handleToggleMulti('usnCategory', opt.value)}
              />
            ))}
          </div>
        </FilterSection>

        <FilterSection title={t('年度预估总费用 (COA)', 'Annual Cost (Est. COA)')} defaultOpen>
          <DynamicCoaRangeWidget
            language={language}
            distribution={facets?.coaDistribution}
            fallbackRange={filters?.summary.coaRange}
            minCoaParam={minCoaParam}
            maxCoaParam={maxCoaParam}
            onCommit={(nextMin, nextMax) => {
              const next = new URLSearchParams(searchParams);
              if (nextMin != null) {
                next.set('minCoa', String(nextMin));
              } else {
                next.delete('minCoa');
              }
              if (nextMax != null) {
                next.set('maxCoa', String(nextMax));
              } else {
                next.delete('maxCoa');
              }
              next.delete('page');
              setSearchParams(next);
            }}
          />
        </FilterSection>

        <FilterSection title={t('奖学金与助学金', 'Financial Aid & Scholarships')} defaultOpen>
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-[11px] font-semibold text-slate-500">
                {t('申请身份视角', 'Applicant Perspective')}
              </div>
              <div
                role="group"
                aria-label={t('申请身份视角切换', 'Financial aid perspective')}
                className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setSingleParam('aidPerspective', 'international')}
                  aria-pressed={aidPerspective === 'international'}
                  className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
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
                  onClick={() => setSingleParam('aidPerspective', 'domestic')}
                  aria-pressed={aidPerspective === 'domestic'}
                  className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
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

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">
                {aidPerspective === 'international'
                  ? t('国际生资助政策', 'International Aid Policies')
                  : t('本土生资助政策', 'Domestic Aid Policies')}
              </div>
              {(aidPerspective === 'international'
                ? INTL_AID_POLICY_OPTIONS
                : DOMESTIC_AID_POLICY_OPTIONS
              ).map((opt) => (
                <FacetCheckboxRow
                  key={opt.value}
                  label={t(opt.labelZh, opt.labelEn)}
                  count={facets?.aidPolicy?.[opt.value]}
                  checked={selectedAidPolicies.includes(opt.value)}
                  onChange={() => {
                    const next = toggleMultiParam(searchParams, 'aidPolicy', opt.value);
                    if (!next.get('aidPerspective')) {
                      next.set('aidPerspective', aidPerspective);
                    }
                    setSearchParams(next);
                  }}
                />
              ))}
            </div>

            <div className="border-t border-slate-100 pt-2.5 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">
                {t('Merit 奖学金 (非按需)', 'Merit Scholarships')}
              </div>
              <FacetCheckboxRow
                label={t('提供 Merit 奖学金', 'Offers Merit Scholarships')}
                count={facets?.meritAidCount}
                checked={meritAidActive}
                onChange={() => setSingleParam('meritAid', meritAidActive ? null : '1')}
              />
            </div>

            <div className="border-t border-slate-100 pt-2.5 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-500">
                  {t('平均净费用 (Net Price)', 'Avg Net Price (IPEDS)')}
                </span>
                {aidPerspective === 'international' && (
                  <span className="text-[10px] text-slate-400">
                    {t('本土生口径', 'Domestic')}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                {NET_PRICE_MAX_OPTIONS.map((opt) => {
                  const active = maxNetPriceParam === opt.value && !minNetPriceParam;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        const next = new URLSearchParams(searchParams);
                        if (active) {
                          next.delete('maxNetPrice');
                        } else {
                          next.delete('minNetPrice');
                          next.set('maxNetPrice', opt.value);
                        }
                        next.delete('page');
                        setSearchParams(next);
                      }}
                      className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'border-blue-300 bg-blue-50 text-blue-800'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:bg-white'
                      }`}
                    >
                      {t(opt.labelZh, opt.labelEn)}
                    </button>
                  );
                })}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  applyRangeParams([
                    ['minNetPrice', netPriceMinDraft],
                    ['maxNetPrice', netPriceMaxDraft],
                  ]);
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  value={netPriceMinDraft}
                  onChange={(e) => setNetPriceMinDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
                  placeholder={t('最低 $', 'Min $')}
                  aria-label={t('最低平均净费用', 'Minimum average net price')}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 tabular-nums focus:border-blue-500 focus:bg-white focus:outline-none"
                />
                <span className="text-slate-400">–</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={netPriceMaxDraft}
                  onChange={(e) => setNetPriceMaxDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
                  placeholder={t('最高 $', 'Max $')}
                  aria-label={t('最高平均净费用', 'Maximum average net price')}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 tabular-nums focus:border-blue-500 focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded-lg bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  {t('应用', 'Go')}
                </button>
              </form>
            </div>

            <div className="border-t border-slate-100 pt-2.5 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">
                {aidPerspective === 'international'
                  ? t('国际生平均资助下限', 'Min Avg Intl Award')
                  : t('平均助学金下限 (Grant)', 'Min Avg Grant Aid')}
              </div>
              <div className="flex flex-wrap gap-1">
                {MIN_AVG_AID_OPTIONS.map((opt) => {
                  const active = minAvgAidParam === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        const next = new URLSearchParams(searchParams);
                        if (active) {
                          next.delete('minAvgAid');
                        } else {
                          next.set('minAvgAid', opt.value);
                          if (!next.get('aidPerspective')) {
                            next.set('aidPerspective', aidPerspective);
                          }
                        }
                        next.delete('page');
                        setSearchParams(next);
                      }}
                      className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:bg-white'
                      }`}
                    >
                      {t(opt.labelZh, opt.labelEn)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-start gap-1.5 rounded-xl bg-slate-50 px-2.5 py-2 text-[10.5px] leading-relaxed text-slate-500">
              <Info className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
              <span>
                {facets?.aidCoverage
                  ? t(
                      `政策/国际资助基于已收录官方 CDS H6 (${facets.aidCoverage.intlAidCount} 所) 与核验清单 (${facets.aidCoverage.policyVerifiedCount} 所) 数据，未显示不代表无资助。`,
                      `Policies & intl aid reflect official CDS H6 (${facets.aidCoverage.intlAidCount}) & verified lists (${facets.aidCoverage.policyVerifiedCount}); unlisted does not mean zero aid.`
                    )
                  : t(
                      '政策/国际资助基于已收录官方 CDS H6 与核验清单数据，未显示不代表无资助。',
                      'Policies & intl aid are based on official CDS H6 & verified institutional records; unlisted does not mean zero aid.'
                    )}
              </span>
            </div>
          </div>
        </FilterSection>

        <FilterSection title={t('录取选择性', 'Admissions Selectivity')} defaultOpen>
          <div className="space-y-1.5">
            {ACCEPT_TIER_OPTIONS.map((opt) => (
              <FacetCheckboxRow
                key={opt.value}
                label={t(opt.labelZh, opt.labelEn)}
                count={facets?.acceptTier[opt.value]}
                checked={selectedAcceptTiers.includes(opt.value)}
                onChange={() => handleToggleMulti('acceptTier', opt.value)}
              />
            ))}
          </div>
        </FilterSection>

        <FilterSection title={t('所在地区与州', 'Region & State')} defaultOpen>
          <div className="space-y-1.5">
            {US_CENSUS_REGIONS.map((reg) => (
              <FacetCheckboxRow
                key={reg.code}
                label={t(reg.labelZh, reg.labelEn)}
                count={facets?.region[reg.code]}
                checked={selectedRegions.includes(reg.code)}
                onChange={() => handleToggleMulti('region', reg.code)}
              />
            ))}
          </div>

          <div className="mt-3 border-t border-slate-100 pt-2.5">
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={stateSearch}
                onChange={(e) => setStateSearch(e.target.value)}
                placeholder={t('搜索州名或缩写 (CA / 加州)...', 'Search state (CA, NY)...')}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1 pl-8 pr-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {visibleStates.map((st) => (
                <FacetCheckboxRow
                  key={st.code}
                  label={st.label}
                  count={st.count}
                  checked={selectedStates.includes(st.code)}
                  onChange={() => handleToggleMulti('state', st.code)}
                />
              ))}
            </div>
            {!stateSearch.trim() && allStatesList.length > 8 && (
              <button
                type="button"
                onClick={() => setShowAllStates((prev) => !prev)}
                className="mt-2 text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
              >
                {showAllStates
                  ? t('收起州列表', 'Show fewer states')
                  : t(`展开全部 ${allStatesList.length} 个州/地区`, `Show all ${allStatesList.length} states`)}
              </button>
            )}
          </div>
        </FilterSection>

        <FilterSection title={t('榜单层级与 Niche 评级', 'Ranking Tier & Niche Grade')} defaultOpen>
          <div className="space-y-1.5">
            {RANK_MAX_OPTIONS.map((opt) => {
              const checked = rankMaxParam === opt.value;
              return (
                <FacetCheckboxRow
                  key={opt.value}
                  label={t(opt.labelZh, opt.labelEn)}
                  count={facets?.rankMax[opt.facetKey]}
                  checked={checked}
                  onChange={() => setSingleParam('rankMax', checked ? null : opt.value)}
                />
              );
            })}
          </div>
          <div className="mt-2.5 border-t border-slate-100 pt-2.5 space-y-1.5">
            {NICHE_GRADE_OPTIONS.map((opt) => (
              <FacetCheckboxRow
                key={opt.value}
                label={t(opt.labelZh, opt.labelEn)}
                count={facets?.nicheGrade[opt.value]}
                checked={selectedNicheGrades.includes(opt.value)}
                onChange={() => handleToggleMulti('nicheGrade', opt.value)}
              />
            ))}
          </div>
        </FilterSection>

        <FilterSection title={t('标化成绩区间 (SAT / ACT)', 'SAT / ACT Score Range')}>
          <div className="space-y-2.5">
            <div>
              <div className="mb-1 text-[11px] font-semibold text-slate-600">SAT (400–1600)</div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  applyRangeParams([
                    ['satMin', satMinDraft],
                    ['satMax', satMaxDraft],
                  ]);
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  value={satMinDraft}
                  onChange={(e) => setSatMinDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
                  placeholder={t('最低', 'Min')}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 tabular-nums focus:border-blue-500 focus:bg-white focus:outline-none"
                />
                <span className="text-slate-400">–</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={satMaxDraft}
                  onChange={(e) => setSatMaxDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
                  placeholder={t('最高', 'Max')}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 tabular-nums focus:border-blue-500 focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded-lg bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  {t('应用', 'Go')}
                </button>
              </form>
            </div>

            <div>
              <div className="mb-1 text-[11px] font-semibold text-slate-600">ACT (1–36)</div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  applyRangeParams([
                    ['actMin', actMinDraft],
                    ['actMax', actMaxDraft],
                  ]);
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  value={actMinDraft}
                  onChange={(e) => setActMinDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 2))}
                  placeholder={t('最低', 'Min')}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 tabular-nums focus:border-blue-500 focus:bg-white focus:outline-none"
                />
                <span className="text-slate-400">–</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={actMaxDraft}
                  onChange={(e) => setActMaxDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 2))}
                  placeholder={t('最高', 'Max')}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 tabular-nums focus:border-blue-500 focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded-lg bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                >
                  {t('应用', 'Go')}
                </button>
              </form>
            </div>
          </div>
        </FilterSection>

        <FilterSection title={t('本科校园规模', 'Campus Size (Undergrad)')}>
          <div className="space-y-1.5">
            {CAMPUS_SIZE_OPTIONS.map((opt) => (
              <FacetCheckboxRow
                key={opt.value}
                label={t(opt.labelZh, opt.labelEn)}
                count={facets?.size[opt.value]}
                checked={selectedSizes.includes(opt.value)}
                onChange={() => handleToggleMulti('size', opt.value)}
              />
            ))}
          </div>
        </FilterSection>

        <FilterSection title={t('毕业率与留存率', 'Outcomes & Retention')}>
          <div className="space-y-1.5">
            {GRAD_RATE_OPTIONS.map((opt) => {
              const checked = gradRateMinParam === opt.value;
              return (
                <FacetCheckboxRow
                  key={opt.value}
                  label={t(opt.labelZh, opt.labelEn)}
                  count={facets?.gradRateMin[opt.facetKey]}
                  checked={checked}
                  onChange={() => setSingleParam('gradRateMin', checked ? null : opt.value)}
                />
              );
            })}
          </div>
          <div className="mt-2.5 border-t border-slate-100 pt-2.5 space-y-1.5">
            {RETENTION_OPTIONS.map((opt) => {
              const checked = retentionMinParam === opt.value;
              return (
                <FacetCheckboxRow
                  key={opt.value}
                  label={t(opt.labelZh, opt.labelEn)}
                  count={facets?.retentionMin[opt.facetKey]}
                  checked={checked}
                  onChange={() => setSingleParam('retentionMin', checked ? null : opt.value)}
                />
              );
            })}
          </div>
        </FilterSection>

        {allPrTopics.length > 0 && (
          <FilterSection title={t('普林斯顿评论校园体验', 'Princeton Review Campus Life')}>
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={prSearch}
                onChange={(e) => setPrSearch(e.target.value)}
                placeholder={t('搜索校园特色...', 'Search campus traits...')}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1 pl-8 pr-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {visiblePrTopics.map((tp) => (
                <FacetCheckboxRow
                  key={tp.listKey}
                  label={tp.label}
                  count={tp.count}
                  checked={selectedPrincetonTopics.includes(tp.listKey)}
                  onChange={() => handleToggleMulti('princetonTopic', tp.listKey)}
                />
              ))}
            </div>
            {!prSearch.trim() && allPrTopics.length > 6 && (
              <button
                type="button"
                onClick={() => setShowAllPr((prev) => !prev)}
                className="mt-2 text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
              >
                {showAllPr
                  ? t('收起特色榜单', 'Show fewer topics')
                  : t(`展开全部 ${allPrTopics.length} 个特色榜`, `Show all ${allPrTopics.length} topics`)}
              </button>
            )}
          </FilterSection>
        )}
      </div>
    </div>
  );
}

function FilterSection({
  title,
  defaultOpen = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="px-4 py-3">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-left text-xs font-bold text-slate-800 hover:text-blue-700 cursor-pointer"
      >
        <span>{title}</span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        )}
      </button>
      {open && <div className="mt-2.5">{children}</div>}
    </div>
  );
}

function FacetCheckboxRow({
  label,
  count,
  checked,
  onChange,
}: {
  label: string;
  count?: number;
  checked: boolean;
  onChange: () => void;
}) {
  const dimmed = !checked && count === 0;
  return (
    <label
      className={`flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 text-xs transition-colors cursor-pointer ${
        checked
          ? 'bg-blue-50/80 font-semibold text-blue-900'
          : dimmed
            ? 'text-slate-400 hover:bg-slate-50'
            : 'text-slate-700 hover:bg-slate-50'
      }`}
    >
      <span className="flex min-w-0 items-center gap-2">
        <input
          type="checkbox"
          checked={checked}
          onChange={onChange}
          className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
        />
        <span className="truncate">{label}</span>
      </span>
      {count != null && (
        <span
          className={`shrink-0 font-mono text-[11px] tabular-nums ${
            checked ? 'text-blue-700' : dimmed ? 'text-slate-300' : 'text-slate-400'
          }`}
        >
          {count.toLocaleString('en-US')}
        </span>
      )}
    </label>
  );
}

function DynamicCoaRangeWidget({
  language,
  distribution,
  fallbackRange,
  minCoaParam,
  maxCoaParam,
  onCommit,
}: {
  language: ExploreLanguage;
  distribution?: ExploreCoaDistribution;
  fallbackRange?: { min: number | null; max: number | null };
  minCoaParam: string;
  maxCoaParam: string;
  onCommit: (min: number | null, max: number | null) => void;
}) {
  const t = (zh: string, en: string) => localize(language, zh, en);
  const step = distribution?.step ?? 1000;

  const boundMin =
    distribution?.min ??
    (fallbackRange?.min != null ? Math.floor(fallbackRange.min / step) * step : 10000);
  const boundMax =
    distribution?.max ??
    (fallbackRange?.max != null ? Math.ceil(fallbackRange.max / step) * step : 100000);
  const hasRange = boundMax > boundMin;

  const parseBound = (raw: string, fallback: number): number => {
    if (!raw.trim()) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.min(boundMax, Math.max(boundMin, Math.round(n)));
  };

  const committedMin = parseBound(minCoaParam, boundMin);
  const committedMax = Math.max(committedMin, parseBound(maxCoaParam, boundMax));

  const [draftMin, setDraftMin] = useState<number>(committedMin);
  const [draftMax, setDraftMax] = useState<number>(committedMax);
  const [minInput, setMinInput] = useState<string>(minCoaParam);
  const [maxInput, setMaxInput] = useState<string>(maxCoaParam);

  useEffect(() => {
    setDraftMin(committedMin);
    setDraftMax(committedMax);
    setMinInput(minCoaParam);
    setMaxInput(maxCoaParam);
  }, [committedMin, committedMax, minCoaParam, maxCoaParam]);

  const bins = distribution?.bins ?? [];
  const maxBinCount = Math.max(1, ...bins.map((b) => b.count));

  const span = Math.max(step, boundMax - boundMin);
  const minPct = hasRange ? ((draftMin - boundMin) / span) * 100 : 0;
  const maxPct = hasRange ? ((draftMax - boundMin) / span) * 100 : 100;

  const commitSliderValues = (nextMin: number, nextMax: number) => {
    const outMin = nextMin <= boundMin ? null : nextMin;
    const outMax = nextMax >= boundMax ? null : nextMax;
    onCommit(outMin, outMax);
  };

  if (distribution && distribution.min === null && distribution.max === null) {
    return (
      <p className="text-[11px] text-slate-400">
        {t('当前筛选结果暂无官方费用分布数据', 'No official COA data in current results')}
      </p>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-xs font-bold text-slate-900 tabular-nums">
          ${draftMin.toLocaleString('en-US')} – ${draftMax.toLocaleString('en-US')}
        </span>
        <span className="text-[11px] text-slate-400">{t('/ 年', '/ yr')}</span>
      </div>

      {bins.length > 0 && (
        <div
          className="flex h-12 items-end gap-[2px] px-0.5 pt-1"
          aria-label={t('年度费用分布直方图', 'Annual COA distribution histogram')}
        >
          {bins.map((bin, idx) => {
            const overlaps = bin.max >= draftMin && bin.min <= draftMax;
            const heightPct = bin.count === 0 ? 4 : Math.max(10, Math.round((bin.count / maxBinCount) * 100));
            const titleText = t(
              `$${bin.min.toLocaleString('en-US')}–$${bin.max.toLocaleString('en-US')}：${bin.count} 所`,
              `$${bin.min.toLocaleString('en-US')}–$${bin.max.toLocaleString('en-US')}: ${bin.count} schools`
            );
            return (
              <div
                key={idx}
                title={titleText}
                style={{ height: `${heightPct}%` }}
                className={`flex-1 rounded-t-[2px] transition-colors ${
                  bin.count === 0
                    ? 'bg-slate-100'
                    : overlaps
                      ? 'bg-blue-500'
                      : 'bg-slate-200'
                }`}
              />
            );
          })}
        </div>
      )}

      {hasRange && (
        <div className="relative flex h-5 items-center">
          <div className="h-1.5 w-full rounded-full bg-slate-200" />
          <div
            className="pointer-events-none absolute h-1.5 rounded-full bg-blue-600"
            style={{ left: `${minPct}%`, width: `${Math.max(0, maxPct - minPct)}%` }}
          />
          <input
            type="range"
            min={boundMin}
            max={boundMax}
            step={step}
            value={draftMin}
            aria-label={t('最低年度预估费用滑块', 'Minimum annual COA slider')}
            onChange={(e) => {
              const val = Math.min(Number(e.target.value), draftMax);
              setDraftMin(val);
              setMinInput(val <= boundMin ? '' : String(val));
            }}
            onPointerUp={() => commitSliderValues(draftMin, draftMax)}
            onKeyUp={() => commitSliderValues(draftMin, draftMax)}
            className="pointer-events-none absolute inset-0 h-5 w-full appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-blue-600 [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-sm [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-blue-600 [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:shadow-sm"
          />
          <input
            type="range"
            min={boundMin}
            max={boundMax}
            step={step}
            value={draftMax}
            aria-label={t('最高年度预估费用滑块', 'Maximum annual COA slider')}
            onChange={(e) => {
              const val = Math.max(Number(e.target.value), draftMin);
              setDraftMax(val);
              setMaxInput(val >= boundMax ? '' : String(val));
            }}
            onPointerUp={() => commitSliderValues(draftMin, draftMax)}
            onKeyUp={() => commitSliderValues(draftMin, draftMax)}
            className="pointer-events-none absolute inset-0 h-5 w-full appearance-none bg-transparent [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-blue-600 [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-sm [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-blue-600 [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:shadow-sm"
          />
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const parsedMin = minInput.trim() ? Number(minInput.trim()) : null;
          const parsedMax = maxInput.trim() ? Number(maxInput.trim()) : null;
          const validMin = parsedMin != null && Number.isFinite(parsedMin) && parsedMin > 0 ? Math.round(parsedMin) : null;
          const validMax = parsedMax != null && Number.isFinite(parsedMax) && parsedMax > 0 ? Math.round(parsedMax) : null;
          if (validMin != null && validMax != null && validMin > validMax) {
            onCommit(validMax, validMin);
          } else {
            onCommit(validMin, validMax);
          }
        }}
        className="flex items-center gap-1.5"
      >
        <input
          type="text"
          inputMode="numeric"
          value={minInput}
          onChange={(e) => setMinInput(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
          placeholder={`$${boundMin.toLocaleString('en-US')}`}
          aria-label={t('最低年度费用', 'Minimum COA')}
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 tabular-nums focus:border-blue-500 focus:bg-white focus:outline-none"
        />
        <span className="text-slate-400">–</span>
        <input
          type="text"
          inputMode="numeric"
          value={maxInput}
          onChange={(e) => setMaxInput(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
          placeholder={`$${boundMax.toLocaleString('en-US')}`}
          aria-label={t('最高年度费用', 'Maximum COA')}
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 tabular-nums focus:border-blue-500 focus:bg-white focus:outline-none"
        />
        <button
          type="submit"
          className="shrink-0 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
        >
          {t('应用', 'Go')}
        </button>
      </form>

      <div className="text-[10px] text-slate-400 tabular-nums">
        {t(
          `当前结果范围：$${boundMin.toLocaleString('en-US')} – $${boundMax.toLocaleString('en-US')}`,
          `Current range: $${boundMin.toLocaleString('en-US')} – $${boundMax.toLocaleString('en-US')}`
        )}
      </div>
    </div>
  );
}
