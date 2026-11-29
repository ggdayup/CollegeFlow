/**
 * @intent Accessible modal for creating read-only family shortlist share links via POST /api/explore/shortlists/share (PRD-403).
 * @constraint Keep student background opt-in explicit, never embed external outbound URLs, and stay hidden in print layouts.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import '../styles/modern-dialog.css';
import {
  AlertCircle,
  Check,
  Copy,
  Database,
  Eye,
  Link2,
  Loader2,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { fetchExploreFiltersOnce } from './BackgroundBar';
import type {
  CreateSharedShortlistRequest,
  CreateSharedShortlistResponse,
  SharedShortlistInputItem,
  StudentBackground,
} from '../types/explore';
import {
  deriveItemsAcademicYear,
  extractAcademicYearFromProvenance,
  formatOfficialDataSource,
  formatUsd,
  getOfficialDataAuthorityDetails,
  localize,
  type ExploreLanguage,
} from '../utils/exploreDisplay';
import { getAltchaHeader } from '../utils/altchaClient';
import { hasActiveBackground } from '../utils/shortlistStore';

type ShareableShortlistItem = SharedShortlistInputItem & {
  provenance?: { academicYear?: string | null };
};

interface ShareShortlistModalProps {
  open: boolean;
  onClose: () => void;
  onNavigatePreview?: () => void;
  language: ExploreLanguage;
  items: ShareableShortlistItem[];
  background: StudentBackground;
  academicYear?: string | null;
  provenanceLabel?: string;
}

type ModalPhase =
  | { status: 'draft'; error: string | null }
  | { status: 'submitting' }
  | { status: 'ready'; result: CreateSharedShortlistResponse };

async function copyTextWithFallback(text: string): Promise<boolean> {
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

export default function ShareShortlistModal({
  open,
  onClose,
  onNavigatePreview,
  language,
  items,
  background,
  academicYear,
  provenanceLabel,
}: ShareShortlistModalProps) {
  const navigate = useNavigate();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const t = (zh: string, en: string) => localize(language, zh, en);
  const defaultTitle = t('美国本科选校讨论单', 'US Undergrad Shortlist for Family Discussion');
  const canShareBackground = hasActiveBackground(background);

  const [title, setTitle] = useState(defaultTitle);
  const [familySummary, setFamilySummary] = useState('');
  const [includeBackground, setIncludeBackground] = useState(canShareBackground);
  const [phase, setPhase] = useState<ModalPhase>({ status: 'draft', error: null });
  const [copied, setCopied] = useState(false);
  const [catalogAcademicYear, setCatalogAcademicYear] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const itemsAcademicYear = useMemo(() => deriveItemsAcademicYear(items), [items]);
  const propAcademicYear =
    extractAcademicYearFromProvenance(academicYear) ??
    extractAcademicYearFromProvenance(provenanceLabel);
  const resolvedAcademicYear = itemsAcademicYear ?? propAcademicYear ?? catalogAcademicYear;
  const resolvedSourceLabel = formatOfficialDataSource(language, resolvedAcademicYear, 'standard');
  const resolvedAuthority = getOfficialDataAuthorityDetails(language, resolvedAcademicYear);

  useEffect(() => {
    if (!open || itemsAcademicYear || propAcademicYear) {
      return;
    }
    let active = true;
    fetchExploreFiltersOnce().then((data) => {
      if (active && data?.summary.dataProvenance?.academicYearLabel) {
        setCatalogAcademicYear(data.summary.dataProvenance.academicYearLabel);
      }
    });
    return () => {
      active = false;
    };
  }, [open, itemsAcademicYear, propAcademicYear]);

  useEffect(() => {
    if (!open) return;
    setTitle(defaultTitle);
    setFamilySummary('');
    setIncludeBackground(canShareBackground);
    setPhase({ status: 'draft', error: null });
    setCopied(false);
  }, [open, defaultTitle, canShareBackground]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (typeof HTMLDialogElement === 'undefined' || 'closedBy' in HTMLDialogElement.prototype) {
      return;
    }

    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const backgroundSummaryText = useMemo(() => {
    const parts: string[] = [];
    if (background.sat != null) parts.push(`SAT ${background.sat}`);
    if (background.act != null) parts.push(`ACT ${background.act}`);
    if (background.annualBudgetUsd != null) {
      parts.push(
        `${t('年度预算', 'Budget')} ${formatUsd(background.annualBudgetUsd) ?? ''}`
      );
    }
    return parts.join(' · ');
  }, [background.sat, background.act, background.annualBudgetUsd, language]);

  const handleDialogClose = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    if (open) {
      onClose();
    }
  };

  const shareUrl =
    phase.status === 'ready' && typeof window !== 'undefined'
      ? `${window.location.origin}${phase.result.sharePath}`
      : '';

  const handleGenerate = async () => {
    if (items.length === 0) return;
    setPhase({ status: 'submitting' });

    const payload: CreateSharedShortlistRequest = {
      title: title.trim() || defaultTitle,
      familySummary: familySummary.trim() || null,
      background: canShareBackground && includeBackground ? background : null,
      items: items.map(({ universityId, manualTier, note, addedAt }) => ({
        universityId,
        manualTier,
        note,
        ...(addedAt ? { addedAt } : {}),
      })),
    };

    try {
      const altchaHeaders = await getAltchaHeader();
      const response = await fetch('/api/explore/shortlists/share', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...altchaHeaders,
        },
        body: JSON.stringify(payload),
      });

      const body = (await response.json().catch(() => null)) as
        | CreateSharedShortlistResponse
        | { error?: string; message?: string }
        | null;

      if (!response.ok || !body || !('sharePath' in body) || typeof body.sharePath !== 'string') {
        const serverMsg =
          body && 'error' in body && typeof body.error === 'string'
            ? body.error
            : body && 'message' in body && typeof body.message === 'string'
              ? body.message
              : null;
        throw new Error(
          serverMsg ||
            t('生成分享链接失败，请稍后重试。', 'Unable to create share link. Please try again.')
        );
      }

      setPhase({ status: 'ready', result: body });
    } catch (err) {
      setPhase({
        status: 'draft',
        error:
          err instanceof Error
            ? err.message
            : t('网络异常，暂时无法生成链接。', 'Network error while creating share link.'),
      });
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    const ok = await copyTextWithFallback(shareUrl);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 2200);
  };

  const handleOpenPreview = () => {
    if (phase.status !== 'ready') return;
    const targetPath = phase.result.sharePath;
    onClose();
    onNavigatePreview?.();
    navigate(targetPath);
  };

  return (
    <dialog
      ref={dialogRef}
      className="cf-dialog print:hidden"
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {open && (
        <div className="w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <Share2 className="h-4 w-4" />
              </div>
              <div>
                <h2
                  id={titleId}
                  className="text-base font-bold text-slate-900"
                >
                {t('分享给家人讨论', 'Share for Family Discussion')}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {t(
                  '生成免登录只读讨论页，保留手动分档、备注与官方核验数据',
                  'Create a no-login read-only view with tiers, family notes, and verified data'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            aria-label={t('关闭弹窗', 'Close modal')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div
            title={resolvedAuthority.tooltip}
            className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700"
          >
            <Database className="h-3.5 w-3.5 text-blue-600" />
            <span>
              {t(
                `共 ${items.length} 所院校 · 权威数据由${resolvedSourceLabel}实时核验`,
                `${items.length} institutions · Verified live via ${resolvedSourceLabel}`
              )}
            </span>
          </div>

          {phase.status !== 'ready' ? (
            <>
              <div>
                <label
                  htmlFor="share-shortlist-title"
                  className="block text-xs font-semibold text-slate-700"
                >
                  {t('清单标题', 'Shortlist Title')}
                </label>
                <input
                  id="share-shortlist-title"
                  type="text"
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  disabled={phase.status === 'submitting'}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/15 disabled:bg-slate-50"
                />
              </div>

              <div>
                <label
                  htmlFor="share-shortlist-summary"
                  className="block text-xs font-semibold text-slate-700"
                >
                  {t('家庭讨论背景说明（可选）', 'Family Discussion Summary (Optional)')}
                </label>
                <textarea
                  id="share-shortlist-summary"
                  rows={2}
                  maxLength={500}
                  value={familySummary}
                  onChange={(e) => setFamilySummary(e.target.value)}
                  disabled={phase.status === 'submitting'}
                  placeholder={t(
                    '写一句给家人或顾问的背景说明（如：重点看计算机方向，预算 6 万美元左右，请看下冲刺和保底比例）',
                    'Add a short note for family or counselors (e.g., focusing on CS, ~$60K/yr budget, please review Reach/Safety balance)'
                  )}
                  className="mt-1.5 w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/15 disabled:bg-slate-50"
                />
              </div>

              {canShareBackground && (
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeBackground}
                    onChange={(e) => setIncludeBackground(e.target.checked)}
                    disabled={phase.status === 'submitting'}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                  <span className="space-y-1">
                    <span className="block font-semibold text-slate-800">
                      {t(
                        '包含参考背景（SAT/ACT 与年度预算）用于展示冲刺/匹配/保底依据',
                        'Include reference profile (SAT/ACT & annual budget) to explain Reach/Target/Safety fit'
                      )}
                    </span>
                    {backgroundSummaryText && (
                      <span className="block font-mono text-[11px] text-slate-500 tabular-nums">
                        {backgroundSummaryText}
                      </span>
                    )}
                  </span>
                </label>
              )}

              {phase.status === 'draft' && phase.error && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>{phase.error}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 cursor-pointer"
                >
                  {t('取消', 'Cancel')}
                </button>
                <button
                  type="button"
                  disabled={items.length === 0 || phase.status === 'submitting'}
                  onClick={handleGenerate}
                  className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  {phase.status === 'submitting' ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {t('正在生成链接...', 'Generating Link...')}
                    </>
                  ) : (
                    <>
                      <Link2 className="h-3.5 w-3.5" />
                      {t('生成只读分享链接', 'Generate Read-Only Share Link')}
                    </>
                  )}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5">
                <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <span>
                    {t(
                      '只读讨论链接已生成，家人可直接打开查看或打印',
                      'Read-only discussion link is ready to view or print'
                    )}
                  </span>
                </div>
                <p className="mt-1 text-xs text-emerald-700/90">
                  {t(
                    '链接内容不可被访客覆盖修改；家人可一键导入到自己的选校单继续调整。',
                    'Visitors cannot overwrite your shared list; they can import a local copy to continue editing.'
                  )}
                </p>
              </div>

              <div>
                <label
                  htmlFor="share-shortlist-url"
                  className="block text-xs font-semibold text-slate-700"
                >
                  {t('分享链接', 'Shareable Link')}
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    id="share-shortlist-url"
                    type="text"
                    readOnly
                    value={shareUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleCopy}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                      copied
                        ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'bg-slate-900 text-white hover:bg-slate-800'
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
                        {t('复制链接', 'Copy Link')}
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2.5 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 cursor-pointer"
                >
                  {t('关闭', 'Close')}
                </button>
                <button
                  type="button"
                  onClick={handleOpenPreview}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 cursor-pointer"
                >
                  <Eye className="h-3.5 w-3.5" />
                  {t('立即打开预览', 'Open Preview Now')}
                </button>
              </div>
            </>
          )}
        </div>
        </div>
      )}
    </dialog>
  );
}
