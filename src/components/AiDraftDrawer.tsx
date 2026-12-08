/**
 * @intent: Non-destructive AI Copilot Reach/Target/Safety shortlist draft drawer with inline background tuning, grounded rationales, and 1-click merge into shortlistStore (PRD-002, PRD-011, PRD-314).
 * @hard-gate: Never overwrite user's existing manually saved shortlist items; display only verified official metrics and plain-language source attribution.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  BookmarkCheck,
  Check,
  Database,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AdmissionTier,
  AiShortlistDraftItem,
  AiShortlistDraftRequest,
  AiShortlistDraftResponse,
  AidPerspective,
  ExtractedExploreCriteria,
} from '../types/explore';
import { loadDiscoveryChat } from '../utils/discoveryChatStore';
import {
  formatAcceptanceRate,
  formatControlLabel,
  formatPercent,
  formatUniversityPrimaryName,
  formatUsd,
  formatUsdCompact,
  localize,
  localizeZhText,
  TIER_META,
  type ExploreLanguage,
} from '../utils/exploreDisplay';
import { resolveAidPerspective } from '../utils/exploreFacets';
import { adoptAiDraftItems, useExploreWorkspace } from '../utils/shortlistStore';
import { AdmissionsFitRuler, BudgetComparisonBar } from './InsightVisuals';

export const OPEN_AI_DRAFT_EVENT = 'collegeflow:open-ai-draft';

export interface OpenAiDraftEventDetail {
  criteria?: ExtractedExploreCriteria;
  focusTier?: Exclude<AdmissionTier, 'UNRATED'> | null;
  aidPerspective?: AidPerspective;
}

export function triggerOpenAiDraft(detail: OpenAiDraftEventDetail = {}): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<OpenAiDraftEventDetail>(OPEN_AI_DRAFT_EVENT, { detail }));
  }
}

interface AiDraftDrawerProps {
  open: boolean;
  onClose: () => void;
  language: ExploreLanguage;
  initialCriteria?: ExtractedExploreCriteria;
  initialFocusTier?: Exclude<AdmissionTier, 'UNRATED'> | null;
  initialAidPerspective?: AidPerspective;
}

type DraftBucket = Exclude<AdmissionTier, 'UNRATED'>;

const BUCKET_ORDER: ReadonlyArray<DraftBucket> = ['REACH', 'TARGET', 'SAFETY'];

const TIER_PILL_OPTIONS: ReadonlyArray<{ value: DraftBucket; zh: string; en: string }> = [
  { value: 'REACH', zh: '冲刺', en: 'Reach' },
  { value: 'TARGET', zh: '匹配', en: 'Target' },
  { value: 'SAFETY', zh: '保底', en: 'Safety' },
];

export default function AiDraftDrawer({
  open,
  onClose,
  language,
  initialCriteria,
  initialFocusTier = null,
  initialAidPerspective,
}: AiDraftDrawerProps) {
  const navigate = useNavigate();
  const { background, shortlist, updateBackground } = useExploreWorkspace();
  const t = (zh: string, en: string) => localize(language, zh, en);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<AiShortlistDraftResponse | null>(null);
  const [items, setItems] = useState<AiShortlistDraftItem[]>([]);
  const [overriddenIds, setOverriddenIds] = useState<Set<string>>(() => new Set());
  const [adoptedBanner, setAdoptedBanner] = useState<{
    addedCount: number;
    skippedExistingCount: number;
  } | null>(null);
  const [singleAdoptedIds, setSingleAdoptedIds] = useState<Set<string>>(() => new Set());

  const [satDraft, setSatDraft] = useState(background.sat != null ? String(background.sat) : '');
  const [actDraft, setActDraft] = useState(background.act != null ? String(background.act) : '');
  const [budgetDraft, setBudgetDraft] = useState(
    background.annualBudgetUsd != null ? String(background.annualBudgetUsd) : ''
  );
  const [tuneExpanded, setTuneExpanded] = useState(false);

  useEffect(() => {
    setSatDraft(background.sat != null ? String(background.sat) : '');
    setActDraft(background.act != null ? String(background.act) : '');
    setBudgetDraft(background.annualBudgetUsd != null ? String(background.annualBudgetUsd) : '');
  }, [background.sat, background.act, background.annualBudgetUsd]);

  const effectiveCriteria = useMemo(() => {
    if (initialCriteria && Object.keys(initialCriteria).length > 0) {
      return initialCriteria;
    }
    const stored = loadDiscoveryChat();
    return stored.criteria;
  }, [initialCriteria, open]);

  const effectiveAidPerspective: AidPerspective = useMemo(
    () => initialAidPerspective ?? resolveAidPerspective(effectiveCriteria.aidPerspective, language),
    [initialAidPerspective, effectiveCriteria.aidPerspective, language]
  );

  const existingShortlistIds = useMemo(
    () => new Set(shortlist.map((item) => item.universityId)),
    [shortlist]
  );

  const generateDraft = useCallback(
    async (overrideBg?: typeof background, excludeIds?: string[]) => {
      setLoading(true);
      setError(null);
      setAdoptedBanner(null);
      const activeBg = overrideBg ?? background;

      const payload: AiShortlistDraftRequest = {
        criteria: effectiveCriteria,
        background: activeBg,
        language,
        aidPerspective: effectiveAidPerspective,
        excludeUniversityIds: excludeIds ?? Array.from(existingShortlistIds),
        targetCount: initialFocusTier ? 4 : 8,
        focusTier: initialFocusTier,
      };

      try {
        const res = await fetch('/api/explore/copilot/draft', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as AiShortlistDraftResponse;
        setDraft(data);
        setItems(data.items ?? []);
        setOverriddenIds(new Set());
        setSingleAdoptedIds(new Set());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to generate AI shortlist draft');
      } finally {
        setLoading(false);
      }
    },
    [background, effectiveCriteria, language, effectiveAidPerspective, existingShortlistIds, initialFocusTier]
  );

  useEffect(() => {
    if (!open) return;
    void generateDraft();
  }, [open, initialCriteria, initialFocusTier]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handleApplyInlineBackground = (e: React.FormEvent) => {
    e.preventDefault();
    const satNum = satDraft.trim() ? Number(satDraft.trim()) : null;
    const actNum = actDraft.trim() ? Number(actDraft.trim()) : null;
    const budgetNum = budgetDraft.trim() ? Number(budgetDraft.trim()) : null;

    const nextBg = updateBackground({
      sat: satNum != null && Number.isFinite(satNum) && satNum >= 400 && satNum <= 1600 ? Math.round(satNum) : null,
      act: actNum != null && Number.isFinite(actNum) && actNum >= 1 && actNum <= 36 ? Math.round(actNum) : null,
      annualBudgetUsd:
        budgetNum != null && Number.isFinite(budgetNum) && budgetNum >= 1000 && budgetNum <= 1000000
          ? Math.round(budgetNum)
          : null,
    });
    void generateDraft(nextBg);
  };

  const handleChangeItemTier = (universityId: string, nextTier: DraftBucket) => {
    setItems((prev) =>
      prev.map((item) =>
        item.universityId === universityId
          ? {
              ...item,
              recommendedTier: nextTier,
              tierBadgeLabelZh:
                nextTier === 'REACH'
                  ? localizeZhText(language, '冲刺 Reach')
                  : nextTier === 'TARGET'
                    ? localizeZhText(language, '匹配 Target')
                    : localizeZhText(language, '保底 Safety'),
              tierBadgeLabelEn:
                nextTier === 'REACH' ? 'Reach' : nextTier === 'TARGET' ? 'Target' : 'Safety',
            }
          : item
      )
    );
    setOverriddenIds((prev) => {
      const next = new Set(prev);
      next.add(universityId);
      return next;
    });
  };

  const handleRemoveItem = (universityId: string) => {
    setItems((prev) => prev.filter((item) => item.universityId !== universityId));
  };

  const handleAdoptSingle = (item: AiShortlistDraftItem) => {
    adoptAiDraftItems([item], {
      draftMode: draft?.mode,
      includeRationaleNotes: true,
      language,
      overriddenIds,
    });
    setSingleAdoptedIds((prev) => {
      const next = new Set(prev);
      next.add(item.universityId);
      return next;
    });
  };

  const handleAdoptAll = () => {
    if (items.length === 0) return;
    const res = adoptAiDraftItems(items, {
      draftMode: draft?.mode,
      includeRationaleNotes: true,
      language,
      overriddenIds,
    });
    setAdoptedBanner({
      addedCount: res.addedCount,
      skippedExistingCount: res.skippedExistingCount,
    });
  };

  const groupedItems = useMemo(() => {
    const map: Record<DraftBucket, AiShortlistDraftItem[]> = {
      REACH: [],
      TARGET: [],
      SAFETY: [],
    };
    for (const item of items) {
      map[item.recommendedTier].push(item);
    }
    return map;
  }, [items]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end print:hidden">
      <div
        className="fixed inset-0 bg-stone-900/40 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label={t('AI 选校草案副驾驶', 'AI Shortlist Copilot Draft')}
        className="relative z-10 flex h-full w-full max-w-2xl flex-col bg-[#FAFAF9] shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-stone-200/90 bg-white px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-900 text-white shadow-xs">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-extrabold tracking-tight text-stone-900 sm:text-base">
                  {t('AI 建议选校草案', 'AI Copilot Shortlist Draft')}
                </h2>
                {draft && (
                  <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                    {draft.mode === 'PERSONALIZED'
                      ? t('个人标化精算', 'Personalized Fit')
                      : t('录取梯度配比', 'Selectivity Gradient')}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-stone-500">
                {t(
                  '基于官方真实校池实时配平 · 采纳时自动保留你已手动收藏的学校',
                  'Grounded in official catalog metrics · Never overwrites your saved shortlist'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => void generateDraft()}
              className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-50 disabled:opacity-50 cursor-pointer"
              title={t('换一批候选', 'Regenerate draft')}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t('换一批', 'Refresh')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('关闭草案抽屉', 'Close draft drawer')}
              className="rounded-xl p-1.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="border-b border-stone-200/80 bg-white/80 px-5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5 text-stone-600">
              <span className="font-semibold text-stone-800">{t('评估口径：', 'Profile:')}</span>
              {background.sat != null && (
                <span className="rounded-md bg-stone-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-stone-800">
                  SAT {background.sat}
                </span>
              )}
              {background.act != null && (
                <span className="rounded-md bg-stone-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-stone-800">
                  ACT {background.act}
                </span>
              )}
              {background.annualBudgetUsd != null && (
                <span className="rounded-md bg-stone-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-stone-800">
                  {t('预算', 'Budget')} {formatUsdCompact(background.annualBudgetUsd)}
                </span>
              )}
              {background.sat == null && background.act == null && background.annualBudgetUsd == null && (
                <span className="text-[11px] text-stone-500">
                  {t('零背景模式（未填标化/预算）', 'Zero-background mode')}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setTuneExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/80 bg-indigo-50/70 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 cursor-pointer"
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>{tuneExpanded ? t('收起校准', 'Hide Tune') : t('校准标化 / 预算', 'Tune SAT & Budget')}</span>
            </button>
          </div>

          {tuneExpanded && (
            <form
              onSubmit={handleApplyInlineBackground}
              className="mt-2.5 grid grid-cols-2 gap-2 rounded-xl border border-stone-200 bg-stone-50/90 p-3 sm:grid-cols-4"
            >
              <div>
                <label className="block text-[10px] font-semibold text-stone-500">SAT (400–1600)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={satDraft}
                  onChange={(e) => setSatDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
                  placeholder="1480"
                  className="mt-1 w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 font-mono text-xs text-stone-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-stone-500">ACT (1–36)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={actDraft}
                  onChange={(e) => setActDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 2))}
                  placeholder="33"
                  className="mt-1 w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 font-mono text-xs text-stone-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-stone-500">
                  {t('年预算 ($ USD)', 'Budget ($/yr)')}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={budgetDraft}
                  onChange={(e) => setBudgetDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
                  placeholder="60000"
                  className="mt-1 w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 font-mono text-xs text-stone-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-800 cursor-pointer"
                >
                  {t('重新测算草案', 'Recalculate')}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-sm text-stone-500">
              <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
              <span>{t('正在从官方高校库智能配平选校梯度...', 'Synthesizing balanced Reach/Target/Safety draft...')}</span>
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
              <div className="flex items-center gap-2 font-bold">
                <AlertCircle className="h-4 w-4" />
                <span>{t('生成草案失败', 'Failed to generate draft')}</span>
              </div>
              <p className="mt-1">{error}</p>
            </div>
          ) : draft ? (
            <>
              <div className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-2xs">
                <div className="text-sm font-extrabold text-stone-900">
                  {language === 'en' ? draft.headlineEn : localizeZhText(language, draft.headlineZh)}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-stone-600">
                  {language === 'en' ? draft.summaryEn : localizeZhText(language, draft.summaryZh)}
                </p>
                {(language === 'en' ? draft.diagnosticsEn : draft.diagnosticsZh).length > 0 && (
                  <ul className="mt-2.5 space-y-1 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                    {(language === 'en' ? draft.diagnosticsEn : draft.diagnosticsZh).map((msg, idx) => (
                      <li key={idx}>• {localizeZhText(language, msg)}</li>
                    ))}
                  </ul>
                )}
              </div>

              {adoptedBanner && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                  <div className="flex items-center gap-2 font-semibold">
                    <Check className="h-4 w-4 text-emerald-600" />
                    <span>
                      {t(
                        `已无损合入 ${adoptedBanner.addedCount} 所院校到选校单${
                          adoptedBanner.skippedExistingCount > 0
                            ? `（跳过 ${adoptedBanner.skippedExistingCount} 所已收藏院校）`
                            : ''
                        }`,
                        `Merged ${adoptedBanner.addedCount} schools into your shortlist${
                          adoptedBanner.skippedExistingCount > 0
                            ? ` (${adoptedBanner.skippedExistingCount} already saved)`
                            : ''
                        }`
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate('/compare');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1 font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                  >
                    <span>{t('前往横向对比', 'Open Compare')}</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              )}

              {items.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-8 text-center text-xs text-stone-500">
                  {t(
                    '当前筛选条件过窄，请点击上方「校准标化 / 预算」或前往院校数据表放宽筛选条件后再试。',
                    'Current filters are too narrow. Widen filters in Explore or adjust your profile above.'
                  )}
                </div>
              ) : (
                BUCKET_ORDER.map((bucket) => {
                  const bucketItems = groupedItems[bucket];
                  if (bucketItems.length === 0) return null;
                  const meta = TIER_META[bucket];

                  return (
                    <section key={bucket} className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <span className={`h-2.5 w-2.5 rounded-full ${meta.dotClass}`} />
                        <h3 className="text-xs font-extrabold uppercase tracking-wide text-stone-800">
                          {language === 'en' ? meta.labelEn : localizeZhText(language, meta.labelZh)}
                        </h3>
                        <span className="rounded-full bg-stone-200/80 px-2 py-0.5 font-mono text-[11px] font-bold text-stone-700">
                          {bucketItems.length}
                        </span>
                      </div>

                      <div className="space-y-3">
                        {bucketItems.map((item) => {
                          const alreadySaved =
                            existingShortlistIds.has(item.universityId) ||
                            singleAdoptedIds.has(item.universityId);
                          const primaryName = formatUniversityPrimaryName(item, language);
                          const acceptStr = formatAcceptanceRate(item.admissions.acceptanceRate);
                          const coaStr = formatUsd(item.cost.estimatedOutOfStateCoa);
                          const gradStr = formatPercent(item.outcomes.gradRate6yr);
                          const reasons =
                            language === 'en'
                              ? item.reasonsEn
                              : item.reasonsZh.map((r) => localizeZhText(language, r));

                          return (
                            <article
                              key={item.universityId}
                              className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-2xs transition-all hover:border-stone-300"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Link
                                      to={`/university/${item.universityId}`}
                                      onClick={onClose}
                                      className="text-sm font-extrabold text-stone-900 hover:text-indigo-700"
                                    >
                                      {primaryName}
                                    </Link>
                                    {item.rankingUsNews != null && (
                                      <span className="rounded-md bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-stone-700 tabular-nums">
                                        US News #{item.rankingUsNews}
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                                    {language !== 'en' && item.nameZh && (
                                      <span className="truncate max-w-[200px]">{item.nameEn} ·</span>
                                    )}
                                    <span>{[item.city, item.state].filter(Boolean).join(', ')}</span>
                                    <span>·</span>
                                    <span>{formatControlLabel(item.controlType, language)}</span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1">
                                  <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-[10px] font-semibold">
                                    {TIER_PILL_OPTIONS.map((opt) => (
                                      <button
                                        key={opt.value}
                                        type="button"
                                        onClick={() => handleChangeItemTier(item.universityId, opt.value)}
                                        className={`rounded-md px-1.5 py-0.5 transition-colors cursor-pointer ${
                                          item.recommendedTier === opt.value
                                            ? 'bg-white text-stone-900 shadow-2xs'
                                            : 'text-stone-500 hover:text-stone-800'
                                        }`}
                                      >
                                        {t(opt.zh, opt.en)}
                                      </button>
                                    ))}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveItem(item.universityId)}
                                    aria-label={t('移出草案', 'Remove from draft')}
                                    className="rounded-lg p-1 text-stone-400 transition-colors hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>

                              <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-xl bg-stone-50/90 px-3 py-2 text-[11px] tabular-nums">
                                <div>
                                  <span className="text-stone-400">{t('录取率', 'Accept')}: </span>
                                  <strong className="font-mono text-stone-800">
                                    {acceptStr ?? t('暂无', 'N/A')}
                                  </strong>
                                </div>
                                <div>
                                  <span className="text-stone-400">{t('总费用', 'COA')}: </span>
                                  <strong className="font-mono text-stone-800">
                                    {coaStr ? `${formatUsdCompact(item.cost.estimatedOutOfStateCoa)}/yr` : t('暂无', 'N/A')}
                                  </strong>
                                </div>
                                <div>
                                  <span className="text-stone-400">{t('毕业率', 'Grad')}: </span>
                                  <strong className="font-mono text-stone-800">
                                    {gradStr ?? t('暂无', 'N/A')}
                                  </strong>
                                </div>
                              </div>

                              <div className="mt-2.5 space-y-2">
                                <AdmissionsFitRuler
                                  admissions={item.admissions}
                                  background={background}
                                  language={language}
                                  compact
                                />
                                <BudgetComparisonBar
                                  cost={item.cost}
                                  financialAid={item.financialAid}
                                  annualBudgetUsd={background.annualBudgetUsd}
                                  aidPerspective={effectiveAidPerspective}
                                  language={language}
                                />
                              </div>

                              {reasons.length > 0 && (
                                <div className="mt-2.5 rounded-xl border border-indigo-100 bg-indigo-50/45 px-3 py-2 text-[11px] leading-relaxed text-stone-700">
                                  <div className="font-bold text-indigo-900">
                                    {t('为什么适合你（官方数据依据）', 'Why it fits (Verified data)')}
                                  </div>
                                  <ul className="mt-1 space-y-0.5">
                                    {reasons.map((r, idx) => (
                                      <li key={idx}>• {r}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              <div className="mt-2.5 flex items-center justify-between border-t border-stone-100 pt-2 text-[11px]">
                                <span className="inline-flex items-center gap-1 text-stone-400">
                                  <Database className="h-3 w-3" />
                                  <span>
                                    {language === 'en'
                                      ? item.sourceSummaryEn
                                      : localizeZhText(language, item.sourceSummaryZh)}
                                  </span>
                                </span>

                                <button
                                  type="button"
                                  disabled={alreadySaved}
                                  onClick={() => handleAdoptSingle(item)}
                                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                                    alreadySaved
                                      ? 'bg-emerald-50 text-emerald-700 cursor-default'
                                      : 'bg-stone-900 text-white hover:bg-indigo-700 cursor-pointer'
                                  }`}
                                >
                                  <BookmarkCheck className="h-3.5 w-3.5" />
                                  <span>
                                    {alreadySaved
                                      ? t('已在选校单', 'In Shortlist')
                                      : t('+ 采纳此校', '+ Adopt School')}
                                  </span>
                                </button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  );
                })
              )}
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 bg-white px-5 py-3.5">
          <span className="text-[11px] text-stone-500">
            {t(
              `草案共 ${items.length} 所 · 合并时自动跳过已收藏校`,
              `${items.length} draft schools · Merges safely with existing shortlist`
            )}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
            >
              {t('关闭', 'Close')}
            </button>
            <button
              type="button"
              disabled={loading || items.length === 0}
              onClick={handleAdoptAll}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {t(`一键合并全部 ${items.length} 所到选校单`, `Merge All ${items.length} into Shortlist`)}
              </span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
