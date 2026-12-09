/**
 * @intent Slide-over shortlist drawer grouping saved universities into Reach/Target/Safety with manual tier overrides, family notes, compare, and share triggers (PRD-011, PRD-403).
 * @constraint Keep zero-login access and route all sharing through ShareShortlistModal without external links.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  BookmarkCheck,
  Columns3,
  ExternalLink,
  Share2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AdmissionTier,
  SharedShortlistInputItem,
  ShortlistItem,
} from '../types/explore';
import { triggerOpenAiDraft } from './AiDraftDrawer';
import ShareShortlistModal from './ShareShortlistModal';
import {
  formatAcceptanceRate,
  formatUniversityPrimaryName,
  formatUsdCompact,
  getTierLabel,
  localize,
  TIER_META,
  type ExploreLanguage,
} from '../utils/exploreDisplay';
import { resolveShortlistTier, useExploreWorkspace } from '../utils/shortlistStore';

interface ShortlistTriggerButtonProps {
  language: ExploreLanguage;
  onClick: () => void;
}

export function ShortlistTriggerButton({ language, onClick }: ShortlistTriggerButtonProps) {
  const { tierCounts } = useExploreWorkspace();
  const t = (zh: string, en: string) => localize(language, zh, en);

  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-800 shadow-2xs transition-all hover:border-indigo-300 hover:bg-indigo-50/50 cursor-pointer sm:gap-2 sm:px-3"
      aria-label={t(`打开选校单，共 ${tierCounts.total} 所`, `Open shortlist (${tierCounts.total})`)}
    >
      <BookmarkCheck className="h-4 w-4 text-indigo-600" />
      <span>
        <span className="hidden sm:inline">{t('选校单', 'Shortlist')} </span>
        <span className="font-mono tabular-nums text-indigo-700">({tierCounts.total})</span>
      </span>
      {tierCounts.total > 0 && (
        <span className="hidden items-center gap-1 border-l border-slate-200 pl-2 font-mono text-[11px] tabular-nums sm:inline-flex">
          <span className="text-rose-600" title={t('冲刺', 'Reach')}>
            {t('冲', 'R')}
            {tierCounts.REACH}
          </span>
          <span className="text-slate-300">/</span>
          <span className="text-blue-600" title={t('匹配', 'Target')}>
            {t('匹', 'T')}
            {tierCounts.TARGET}
          </span>
          <span className="text-slate-300">/</span>
          <span className="text-emerald-600" title={t('保底', 'Safety')}>
            {t('保', 'S')}
            {tierCounts.SAFETY}
          </span>
        </span>
      )}
    </button>
  );
}

interface ShortlistDrawerProps {
  open: boolean;
  onClose: () => void;
  language: ExploreLanguage;
}

const TIER_GROUPS: ReadonlyArray<AdmissionTier> = ['REACH', 'TARGET', 'SAFETY', 'UNRATED'];

const TIER_OVERRIDE_OPTIONS: ReadonlyArray<{
  value: Exclude<AdmissionTier, 'UNRATED'> | null;
  labelZh: string;
  labelEn: string;
}> = [
  { value: null, labelZh: '自动', labelEn: 'Auto' },
  { value: 'REACH', labelZh: '冲刺', labelEn: 'Reach' },
  { value: 'TARGET', labelZh: '匹配', labelEn: 'Target' },
  { value: 'SAFETY', labelZh: '保底', labelEn: 'Safety' },
];

export default function ShortlistDrawer({ open, onClose, language }: ShortlistDrawerProps) {
  const navigate = useNavigate();
  const {
    background,
    shortlist,
    tierCounts,
    setManualTier,
    setNote,
    removeFromShortlist,
    clearShortlist,
  } = useExploreWorkspace();

  const t = (zh: string, en: string) => localize(language, zh, en);
  const [shareOpen, setShareOpen] = useState(false);

  const shareItems = useMemo<SharedShortlistInputItem[]>(
    () =>
      shortlist.map((item) => ({
        universityId: item.universityId,
        manualTier: item.manualTier,
        note: item.note,
        addedAt: item.addedAt,
      })),
    [shortlist]
  );

  useEffect(() => {
    if (!open) {
      setShareOpen(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open || shareOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, shareOpen, onClose]);

  const grouped = useMemo(() => {
    const map: Record<
      AdmissionTier,
      Array<{
        item: ShortlistItem;
        effectiveTier: AdmissionTier;
        systemTier: AdmissionTier;
        isManual: boolean;
      }>
    > = {
      REACH: [],
      TARGET: [],
      SAFETY: [],
      UNRATED: [],
    };

    for (const item of shortlist) {
      const resolved = resolveShortlistTier(item, background);
      map[resolved.effectiveTier].push({
        item,
        effectiveTier: resolved.effectiveTier,
        systemTier: resolved.systemTier,
        isManual: resolved.isManual,
      });
    }
    return map;
  }, [shortlist, background]);

  const balanceHint = useMemo(() => {
    if (shortlist.length < 3) return null;
    if (tierCounts.UNRATED === shortlist.length) {
      return t(
        '目前选校单尚未分档：可在顶部背景条填写 SAT/ACT，或直接在下方手动标记冲刺/匹配/保底。',
        'No tiers assigned yet. Enter SAT/ACT in the background bar or tag Reach/Target/Safety manually below.'
      );
    }
    if (tierCounts.SAFETY === 0) {
      return t(
        '梯度提醒：当前选校单中还没有「保底 Safety」院校，建议至少补充 1–2 所录取把握更高的学校托底。',
        'Balance hint: You have 0 Safety schools. Consider adding 1–2 higher-acceptance options to anchor your list.'
      );
    }
    if (tierCounts.REACH === 0 && (tierCounts.TARGET > 0 || tierCounts.SAFETY > 0)) {
      return t(
        '梯度提醒：当前选校单中还没有「冲刺 Reach」院校，如果愿意尝试更高目标，可加入 1–2 所冲刺校。',
        'Balance hint: You have 0 Reach schools. Add 1–2 Reach schools if you want upside options.'
      );
    }
    if (tierCounts.TARGET === 0 && tierCounts.REACH > 0 && tierCounts.SAFETY > 0) {
      return t(
        '梯度提醒：当前缺少「匹配 Target」院校，建议加入 1–2 所匹配校以衔接冲刺与保底梯队。',
        'Balance hint: You have 0 Target schools. Adding 1–2 Target options can bridge your Reach and Safety tiers.'
      );
    }
    return null;
  }, [shortlist.length, tierCounts, language]);

  if (!open) return null;

  const handleCompare = () => {
    const ids = shortlist.slice(0, 12).map((item) => item.universityId);
    onClose();
    navigate(`/compare?ids=${encodeURIComponent(ids.join(','))}`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={t('我的选校单', 'My Shortlist')}
    >
      <div
        className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px] transition-opacity"
        onClick={onClose}
      />

      <div className="relative z-10 flex h-full w-full max-w-lg flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {t('我的选校单', 'My Shortlist')}{' '}
              <span className="font-mono text-sm font-semibold text-blue-600 tabular-nums">
                ({shortlist.length})
              </span>
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-rose-500" />
                {t('冲刺', 'Reach')} {tierCounts.REACH}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-blue-500" />
                {t('匹配', 'Target')} {tierCounts.TARGET}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                {t('保底', 'Safety')} {tierCounts.SAFETY}
              </span>
              {tierCounts.UNRATED > 0 && (
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-slate-400" />
                  {t('待评估', 'Unrated')} {tierCounts.UNRATED}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            aria-label={t('关闭选校单', 'Close shortlist')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {balanceHint && (() => {
            const missingFocusTier: Exclude<AdmissionTier, 'UNRATED'> | null =
              tierCounts.SAFETY === 0
                ? 'SAFETY'
                : tierCounts.REACH === 0
                  ? 'REACH'
                  : tierCounts.TARGET === 0
                    ? 'TARGET'
                    : null;
            return (
              <div className="mb-4 flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50/90 p-3 text-xs leading-relaxed text-amber-900">
                <div className="flex gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>{balanceHint}</span>
                </div>
                {missingFocusTier && (
                  <div className="pl-6">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        triggerOpenAiDraft({ focusTier: missingFocusTier });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-amber-800 cursor-pointer"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>
                        {missingFocusTier === 'SAFETY'
                          ? t('AI 补充保底校', 'AI Suggest Safety')
                          : missingFocusTier === 'REACH'
                            ? t('AI 补充冲刺校', 'AI Suggest Reach')
                            : t('AI 补充匹配校', 'AI Suggest Target')}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            );
          })()}

          {shortlist.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-14 text-center">
              <BookmarkCheck className="mb-3 h-10 w-10 text-slate-300" />
              <p className="text-sm font-semibold text-slate-700">
                {t('选校单还是空的', 'Your shortlist is empty')}
              </p>
              <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">
                {t(
                  '浏览院校卡片时点击「+ 加入选校单」，可按冲刺/匹配/保底分组整理、记录家庭讨论备注并一键横向对比。',
                  'Click "+ Shortlist" on any school card to organize Reach/Target/Safety tiers, add family notes, and compare side by side.'
                )}
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  triggerOpenAiDraft({});
                }}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-800 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{t('一键生成 AI 选校草案', 'Generate AI Shortlist Draft')}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {TIER_GROUPS.map((tier) => {
                const entries = grouped[tier];
                if (entries.length === 0) return null;
                const meta = TIER_META[tier];

                return (
                  <section key={tier}>
                    <div className="mb-2 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className={`h-2.5 w-2.5 rounded-full ${meta.dotClass}`} />
                        <h3 className="text-xs font-bold tracking-wide text-slate-700 uppercase">
                          {getTierLabel(tier, language)}
                        </h3>
                        <span className="font-mono text-xs text-slate-400 tabular-nums">
                          ({entries.length})
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {entries.map(({ item, isManual, systemTier }) => {
                        const primaryName = formatUniversityPrimaryName(item, language);
                        const acceptStr = formatAcceptanceRate(item.acceptanceRate);
                        const coaStr = formatUsdCompact(item.estimatedOutOfStateCoa);

                        return (
                          <div
                            key={item.universityId}
                            className={`rounded-xl border p-3.5 transition-colors ${meta.sectionClass}`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <Link
                                  to={`/university/${item.universityId}`}
                                  onClick={onClose}
                                  className="group inline-flex items-center gap-1 text-sm font-bold text-slate-900 hover:text-blue-700"
                                >
                                  <span className="truncate">{primaryName}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                                </Link>
                                {language !== 'en' && item.nameZh && (
                                  <p className="truncate text-[11px] text-slate-500">{item.nameEn}</p>
                                )}
                                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 tabular-nums">
                                  {item.rankingUsNews != null && (
                                    <span className="font-semibold text-slate-700">
                                      US News #{item.rankingUsNews}
                                    </span>
                                  )}
                                  <span>
                                    {t('录取率', 'Accept')}:{' '}
                                    <strong className="font-semibold text-slate-800">
                                      {acceptStr ?? '—'}
                                    </strong>
                                  </span>
                                  <span>
                                    {t('预估费用', 'COA')}:{' '}
                                    <strong className="font-semibold text-slate-800">
                                      {coaStr ? `${coaStr}/${t('年', 'yr')}` : '—'}
                                    </strong>
                                  </span>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => removeFromShortlist(item.universityId)}
                                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white hover:text-rose-600 cursor-pointer"
                                title={t('从选校单移除', 'Remove from shortlist')}
                                aria-label={t('移除', 'Remove')}
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>

                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                              <div className="inline-flex rounded-lg border border-slate-200/90 bg-white p-0.5">
                                {TIER_OVERRIDE_OPTIONS.map((opt) => {
                                  const selected = item.manualTier === opt.value;
                                  return (
                                    <button
                                      key={opt.labelEn}
                                      type="button"
                                      onClick={() => setManualTier(item.universityId, opt.value)}
                                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                                        selected
                                          ? 'bg-slate-900 text-white'
                                          : 'text-slate-600 hover:bg-slate-100'
                                      }`}
                                    >
                                      {t(opt.labelZh, opt.labelEn)}
                                    </button>
                                  );
                                })}
                              </div>
                              <span className="text-[11px] text-slate-500">
                                {isManual
                                  ? t(
                                      `手动调整（系统: ${getTierLabel(systemTier, language, true)}）`,
                                      `Manual (Auto: ${getTierLabel(systemTier, language, true)})`
                                    )
                                  : t('系统自动分档', 'Auto tier')}
                              </span>
                            </div>

                            <input
                              type="text"
                              value={item.note}
                              onChange={(e) => setNote(item.universityId, e.target.value)}
                              placeholder={t(
                                '家庭讨论备注（如：CS强、气候好、预算可接受...）',
                                'Family discussion note (e.g., strong CS, weather, budget...)'
                              )}
                              className="mt-2.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/15"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50/80 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2.5">
            {shortlist.length > 0 && (
              <button
                type="button"
                onClick={clearShortlist}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-600 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
              >
                {t('清空', 'Clear')}
              </button>
            )}
            <button
              type="button"
              disabled={shortlist.length === 0}
              onClick={() => setShareOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-blue-700 shadow-xs transition-colors hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              <Share2 className="h-4 w-4" />
              <span>{t('分享给家人', 'Share with Family')}</span>
            </button>
            <button
              type="button"
              disabled={shortlist.length === 0}
              onClick={handleCompare}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              <Columns3 className="h-4 w-4" />
              <span>
                {t('横向对比这些学校', 'Compare Selected')}
                {shortlist.length > 0 ? ` (${Math.min(shortlist.length, 12)})` : ''}
              </span>
            </button>
          </div>
        </div>
      </div>

      <ShareShortlistModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        onNavigatePreview={onClose}
        language={language}
        items={shareItems}
        background={background}
      />
    </div>
  );
}
