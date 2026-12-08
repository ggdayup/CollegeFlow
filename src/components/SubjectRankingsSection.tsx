import { useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, GraduationCap, Search, X } from 'lucide-react';
import { formatDegreeScopeLabel } from './RankingBadge';
import type { MajorRankingItem, SubjectRankingSource } from '../types/explore';
import { localize, localizeZhText, type ExploreLanguage } from '../utils/exploreDisplay';
import {
  formatRankDisplay,
  groupMajorRankingsBySource,
  SUBJECT_RANKING_SOURCE_META,
} from '../utils/rankingEngine';
import { formatSubjectRankingDisplay } from '../utils/subjectLocalization';

interface SubjectRankingsSectionProps {
  majorRankings: readonly MajorRankingItem[];
  language: ExploreLanguage;
  universityId?: string;
}

const DEFAULT_COLLAPSED_LIMIT = 15;

export default function SubjectRankingsSection({
  majorRankings,
  language,
  universityId,
}: SubjectRankingsSectionProps) {
  const t = (zh: string, en: string) => localize(language, zh, en);
  const baseId = useId();

  const groups = useMemo(() => groupMajorRankingsBySource(majorRankings), [majorRankings]);

  const [activeSource, setActiveSource] = useState<SubjectRankingSource | null>(
    () => groups[0]?.source ?? null
  );
  const [subjectSearch, setSubjectSearch] = useState('');
  const [showAll, setShowAll] = useState(false);

  // Reset active tab when switching universities or if the current source is no longer present
  useEffect(() => {
    setActiveSource(groups[0]?.source ?? null);
    setSubjectSearch('');
    setShowAll(false);
  }, [universityId]);

  useEffect(() => {
    if (groups.length === 0) {
      if (activeSource !== null) setActiveSource(null);
      return;
    }
    if (!activeSource || !groups.some((g) => g.source === activeSource)) {
      setActiveSource(groups[0].source);
    }
  }, [groups, activeSource]);

  const activeGroup = useMemo(() => {
    if (groups.length === 0) return null;
    return groups.find((g) => g.source === activeSource) ?? groups[0];
  }, [groups, activeSource]);

  const filteredItems = useMemo(() => {
    if (!activeGroup) return [];
    const q = subjectSearch.trim().toLowerCase();
    if (!q) return activeGroup.items;
    return activeGroup.items.filter((item) => {
      const zhDisplay = formatSubjectRankingDisplay(item, 'zh');
      const localizedDisplay = formatSubjectRankingDisplay(item, language);
      return (
        localizedDisplay.primary.toLowerCase().includes(q) ||
        zhDisplay.primary.toLowerCase().includes(q) ||
        (localizedDisplay.qualifierBadge?.toLowerCase().includes(q) ?? false) ||
        item.sourceSubjectName.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.verificationId.toLowerCase().includes(q)
      );
    });
  }, [activeGroup, subjectSearch, language]);

  if (!activeGroup) {
    return null;
  }

  const activeMeta = SUBJECT_RANKING_SOURCE_META[activeGroup.source];
  const hasSearch = subjectSearch.trim().length > 0;
  const shouldCollapse = !hasSearch && filteredItems.length > DEFAULT_COLLAPSED_LIMIT;
  const visibleItems =
    shouldCollapse && !showAll ? filteredItems.slice(0, DEFAULT_COLLAPSED_LIMIT) : filteredItems;

  const handleSelectSource = (source: SubjectRankingSource) => {
    if (source === activeGroup.source) return;
    setActiveSource(source);
    setSubjectSearch('');
    setShowAll(false);
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <GraduationCap className="h-5 w-5 text-indigo-600" />
            {t('专业与学科排名', 'Subject & Major Rankings')}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {t(
              '按榜单来源分栏展示，独立保留各自评估方法论与口径范围，不做跨榜混淆合并',
              'Separated by ranking source to preserve each methodology and degree scope without mixing tiers'
            )}
          </p>
        </div>

        <div className="text-xs font-medium text-slate-500 tabular-nums">
          {t(
            `共 ${groups.length} 个权威榜单 · ${majorRankings.length} 条记录`,
            `${groups.length} sources · ${majorRankings.length} entries`
          )}
        </div>
      </div>

      {/* Source switcher tabs */}
      <div
        role="tablist"
        aria-label={t('选择专业与学科榜单来源', 'Select subject ranking source')}
        className="flex flex-wrap gap-2"
      >
        {groups.map((group) => {
          const meta = SUBJECT_RANKING_SOURCE_META[group.source];
          const isActive = group.source === activeGroup.source;
          const label =
            language === 'en' ? meta.shortLabelEn : localizeZhText(language, meta.shortLabelZh);
          const tabId = `${baseId}-tab-${group.source}`;
          const panelId = `${baseId}-panel-${group.source}`;

          return (
            <button
              key={group.source}
              id={tabId}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={panelId}
              onClick={() => handleSelectSource(group.source)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                isActive
                  ? 'border-indigo-900 bg-indigo-900 text-white shadow-xs'
                  : 'border-slate-200 bg-stone-50 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-900'
              }`}
            >
              <span>{label}</span>
              <span
                className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                  isActive ? 'bg-white/20 text-white' : 'bg-white text-slate-500 border border-slate-200/80'
                }`}
              >
                {group.items.length}
              </span>
            </button>
          );
        })}
      </div>

      {/* Active source panel */}
      <div
        id={`${baseId}-panel-${activeGroup.source}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${activeGroup.source}`}
        className="space-y-4"
      >
        <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200/80 bg-stone-50/80 p-4 sm:flex-row sm:items-center">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-slate-900">
                {language === 'en'
                  ? activeMeta.labelEn
                  : localizeZhText(language, activeMeta.labelZh)}
              </span>
              <span className="inline-flex rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                {formatDegreeScopeLabel(activeMeta.defaultDegreeScope, language)}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              {language === 'en'
                ? activeMeta.methodologySummaryEn
                : localizeZhText(language, activeMeta.methodologySummaryZh)}
            </p>
          </div>

          {activeGroup.items.length > 8 && (
            <div className="relative shrink-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={subjectSearch}
                onChange={(e) => {
                  setSubjectSearch(e.target.value);
                  setShowAll(false);
                }}
                placeholder={t('筛选当前榜单学科...', 'Filter subjects in this source...')}
                aria-label={t('筛选当前榜单学科', 'Filter subjects in this source')}
                className="w-full sm:w-60 rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
              />
              {hasSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setSubjectSearch('');
                    setShowAll(false);
                  }}
                  aria-label={t('清空学科筛选', 'Clear subject filter')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        {visibleItems.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-2.5 pr-4">{t('学科 / 方向', 'Subject / Area')}</th>
                  <th className="py-2.5 pr-4">{t('名次', 'Rank')}</th>
                  <th className="py-2.5 pr-4">{t('口径范围', 'Degree Scope')}</th>
                  <th className="py-2.5 pr-4">{t('年份', 'Year')}</th>
                  <th className="py-2.5 text-right">{t('核验编号', 'Audit ID')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleItems.map((mr, idx) => {
                  const display = formatSubjectRankingDisplay(mr, language);
                  return (
                    <tr
                      key={`${mr.source}-${mr.category}-${mr.sourceSubjectName}-${mr.year}-${idx}`}
                      className="hover:bg-slate-50/70"
                    >
                      <td className="py-2.5 pr-4">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                          <span>{display.primary}</span>
                          {display.qualifierBadge && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              {display.qualifierBadge}
                            </span>
                          )}
                        </div>
                        {display.secondary && (
                          <div className="mt-0.5 text-[11px] font-normal text-slate-400">
                            {display.secondary}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 font-mono font-bold text-slate-900 tabular-nums">
                        {formatRankDisplay(mr, language)}
                        {mr.totalRanked != null && (
                          <span className="ml-1 text-[10px] font-normal text-slate-400">
                            / {mr.totalRanked}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="inline-flex rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                          {formatDegreeScopeLabel(mr.degreeScope, language)}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-600 tabular-nums">
                        {mr.year}
                      </td>
                      <td className="py-2.5 text-right font-mono text-[11px] text-slate-400">
                        {mr.verificationId}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-200 bg-stone-50/60 px-4 py-6 text-center text-xs text-slate-500">
            <p>
              {t(
                `未找到匹配「${subjectSearch.trim()}」的学科条目。`,
                `No subject entries match "${subjectSearch.trim()}".`
              )}
            </p>
            <button
              type="button"
              onClick={() => setSubjectSearch('')}
              className="mt-2 inline-flex items-center gap-1 font-semibold text-indigo-700 hover:text-indigo-900 cursor-pointer"
            >
              {t('清除筛选条件', 'Clear filter')}
            </button>
          </div>
        )}

        {shouldCollapse && (
          <div className="flex justify-center border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => setShowAll((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-stone-50 px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-900 cursor-pointer"
            >
              {showAll ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>{t('收起至前 15 项', 'Show top 15 only')}</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>
                    {t(
                      `展开全部 ${filteredItems.length} 项学科排名`,
                      `Show all ${filteredItems.length} subject rankings`
                    )}
                  </span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
