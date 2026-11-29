import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, Plus, RotateCcw, X } from 'lucide-react';
import type { ExploreMultiSortField, ExploreMultiSortRule } from '../types/explore';
import { localize, localizeZhText, type ExploreLanguage } from '../utils/exploreDisplay';
import {
  ALL_MULTI_SORT_FIELDS,
  deriveFilterLinkedSortFields,
  legacySortToRule,
  MAX_MULTI_SORT_RULES,
  MULTI_SORT_FIELD_META,
  parseSortByParam,
  serializeSortByParam,
} from '../utils/exploreFacets';

interface ExploreMultiSortBarProps {
  language: ExploreLanguage;
  searchParams: URLSearchParams;
  setSearchParams: (next: URLSearchParams) => void;
}

const PRIORITY_BADGES = ['①', '②', '③', '④'] as const;

export default function ExploreMultiSortBar({
  language,
  searchParams,
  setSearchParams,
}: ExploreMultiSortBarProps) {
  const t = (zh: string, en: string) => localize(language, zh, en);

  const sortByRaw = searchParams.get('sortBy');
  const legacySort = searchParams.get('sort');
  const hasMajorContext = Boolean(
    searchParams.get('majorRankingSource') || searchParams.get('cip')
  );

  const parsedSortBy = parseSortByParam(sortByRaw);
  const legacyRule = parsedSortBy.length === 0 ? legacySortToRule(legacySort) : null;
  const activeRules: ExploreMultiSortRule[] =
    parsedSortBy.length > 0 ? parsedSortBy : legacyRule ? [legacyRule] : [];

  const commitRules = (nextRules: ExploreMultiSortRule[]) => {
    const next = new URLSearchParams(searchParams);
    const serialized = serializeSortByParam(nextRules);
    if (serialized) {
      next.set('sortBy', serialized);
      next.delete('sort');
    } else {
      next.delete('sortBy');
      next.delete('sort');
    }
    next.delete('page');
    setSearchParams(next);
  };

  const handleAddField = (field: ExploreMultiSortField) => {
    if (activeRules.length >= MAX_MULTI_SORT_RULES) return;
    if (activeRules.some((r) => r.field === field)) return;
    const defaultDir = MULTI_SORT_FIELD_META[field].defaultDir;
    commitRules([...activeRules, { field, dir: defaultDir }]);
  };

  const handleToggleDir = (idx: number) => {
    const nextRules = activeRules.map((rule, i) =>
      i === idx ? { ...rule, dir: rule.dir === 'asc' ? ('desc' as const) : ('asc' as const) } : rule
    );
    commitRules(nextRules);
  };

  const handleMove = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= activeRules.length) return;
    const nextRules = [...activeRules];
    const [moved] = nextRules.splice(idx, 1);
    nextRules.splice(target, 0, moved);
    commitRules(nextRules);
  };

  const handleRemove = (idx: number) => {
    commitRules(activeRules.filter((_, i) => i !== idx));
  };

  const handleReset = () => {
    commitRules([]);
  };

  const activeFieldSet = new Set(activeRules.map((r) => r.field));
  const filterLinkedSuggestions = deriveFilterLinkedSortFields(searchParams).filter(
    (f) => !activeFieldSet.has(f) && (f !== 'majorRank' || hasMajorContext)
  );
  const availableToAdd = ALL_MULTI_SORT_FIELDS.filter(
    (f) => !activeFieldSet.has(f) && (f !== 'majorRank' || hasMajorContext)
  );

  const canAddMore = activeRules.length < MAX_MULTI_SORT_RULES && availableToAdd.length > 0;

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs shadow-2xs">
      <div className="inline-flex items-center gap-1.5 font-semibold text-slate-600">
        <ArrowUpDown className="h-3.5 w-3.5 text-indigo-600" />
        <span>{t('多级排序：', 'Multi-Sort:')}</span>
      </div>

      {activeRules.length === 0 ? (
        <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
          {t('默认综合推荐', 'Default Recommended')}
        </span>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {activeRules.map((rule, idx) => {
            const meta = MULTI_SORT_FIELD_META[rule.field];
            const label =
              language === 'en' ? meta.labelEn : localizeZhText(language, meta.labelZh);
            const dirLabel =
              rule.dir === 'asc'
                ? language === 'en'
                  ? meta.ascLabelEn
                  : localizeZhText(language, meta.ascLabelZh)
                : language === 'en'
                  ? meta.descLabelEn
                  : localizeZhText(language, meta.descLabelZh);

            return (
              <div
                key={rule.field}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/90 px-2 py-1 font-semibold text-indigo-900"
              >
                <span className="text-indigo-600">{PRIORITY_BADGES[idx] ?? idx + 1}</span>
                <span>{label}</span>
                <button
                  type="button"
                  onClick={() => handleToggleDir(idx)}
                  title={`${t('点击切换升降序', 'Toggle direction')} (${dirLabel})`}
                  className="inline-flex items-center gap-0.5 rounded bg-white/80 px-1 py-0.5 text-[10px] font-bold text-indigo-700 transition-colors hover:bg-white cursor-pointer"
                >
                  {rule.dir === 'asc' ? (
                    <ArrowUp className="h-3 w-3" />
                  ) : (
                    <ArrowDown className="h-3 w-3" />
                  )}
                  <span className="hidden sm:inline">{dirLabel}</span>
                </button>

                {activeRules.length > 1 && (
                  <span className="inline-flex items-center">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMove(idx, -1)}
                      aria-label={t('提高排序优先级', 'Move priority up')}
                      className="rounded p-0.5 text-indigo-500 hover:bg-indigo-100 hover:text-indigo-900 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowLeft className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === activeRules.length - 1}
                      onClick={() => handleMove(idx, 1)}
                      aria-label={t('降低排序优先级', 'Move priority down')}
                      className="rounded p-0.5 text-indigo-500 hover:bg-indigo-100 hover:text-indigo-900 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => handleRemove(idx)}
                  aria-label={`${t('移除排序', 'Remove sort')} ${label}`}
                  className="rounded p-0.5 text-indigo-500 transition-colors hover:bg-indigo-200/70 hover:text-indigo-900 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {canAddMore && filterLinkedSuggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-l border-slate-200 pl-2">
          <span className="text-[11px] text-slate-400">
            {t('按已选条件叠加：', 'Sort by active filters:')}
          </span>
          {filterLinkedSuggestions.map((field) => {
            const meta = MULTI_SORT_FIELD_META[field];
            const label =
              language === 'en' ? meta.labelEn : localizeZhText(language, meta.labelZh);
            return (
              <button
                key={field}
                type="button"
                onClick={() => handleAddField(field)}
                className="inline-flex items-center gap-1 rounded-lg border border-dashed border-blue-300 bg-blue-50/50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 transition-colors hover:border-blue-400 hover:bg-blue-50 cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="ml-auto flex items-center gap-1.5">
        {canAddMore && (
          <select
            aria-label={t('添加排序维度', 'Add sort level')}
            value=""
            onChange={(e) => {
              const val = e.target.value as ExploreMultiSortField;
              if (val) handleAddField(val);
            }}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-slate-300 focus:border-blue-500 focus:bg-white focus:outline-none cursor-pointer"
          >
            <option value="">
              {t(`+ 添加排序 (${activeRules.length}/${MAX_MULTI_SORT_RULES})`, `+ Add sort (${activeRules.length}/${MAX_MULTI_SORT_RULES})`)}
            </option>
            {availableToAdd.map((field) => {
              const meta = MULTI_SORT_FIELD_META[field];
              return (
                <option key={field} value={field}>
                  {language === 'en' ? meta.labelEn : localizeZhText(language, meta.labelZh)}
                </option>
              );
            })}
          </select>
        )}

        {activeRules.length > 0 && (
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{t('恢复默认', 'Reset')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
