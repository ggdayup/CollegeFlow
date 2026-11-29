/**
 * @intent Reusable interactive badge showing plain-language U.S. Dept. of Education data authority with an accessible NCES/IPEDS disclosure popover (PRD-002, PRD-309).
 * @constraint Keep zero outbound external URLs, never overflow narrow viewports, and close cleanly on outside click or Escape.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { Info, ShieldCheck, X } from 'lucide-react';
import {
  formatOfficialDataSource,
  getOfficialDataAuthorityDetails,
  localize,
  type ExploreLanguage,
} from '../utils/exploreDisplay';

export interface DataSourceBadgeProps {
  language: ExploreLanguage;
  academicYear?: string | null;
  variant?: 'hero' | 'inline' | 'pill';
  prefixText?: string;
  suffixText?: string;
  align?: 'left' | 'center' | 'right';
  className?: string;
}

const TRIGGER_VARIANT_CLASSES: Record<NonNullable<DataSourceBadgeProps['variant']>, string> = {
  hero:
    'inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:border-blue-300 hover:bg-blue-50/40 hover:text-slate-900 cursor-pointer',
  inline:
    'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-800 cursor-pointer',
  pill:
    'inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-800 cursor-pointer',
};

const POPOVER_ALIGN_CLASSES: Record<NonNullable<DataSourceBadgeProps['align']>, string> = {
  left: 'left-0',
  center: 'left-1/2 -translate-x-1/2',
  right: 'left-0 sm:left-auto sm:right-0',
};

export default function DataSourceBadge({
  language,
  academicYear,
  variant = 'pill',
  prefixText,
  suffixText,
  align = 'left',
  className = '',
}: DataSourceBadgeProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const popoverId = useId();
  const t = (zh: string, en: string) => localize(language, zh, en);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (target && containerRef.current && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const sourceLabel = formatOfficialDataSource(
    language,
    academicYear,
    variant === 'hero' ? 'standard' : 'compact'
  );
  const details = getOfficialDataAuthorityDetails(language, academicYear);
  const displaySegments = [prefixText?.trim(), sourceLabel, suffixText?.trim()].filter(Boolean);

  return (
    <div ref={containerRef} className={`relative inline-flex max-w-full ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls={popoverId}
        title={details.tooltip}
        className={`max-w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${TRIGGER_VARIANT_CLASSES[variant]}`}
      >
        <ShieldCheck
          className={`shrink-0 text-blue-600 ${variant === 'hero' ? 'h-3.5 w-3.5' : 'h-3.5 w-3.5'}`}
        />
        <span className="leading-snug">{displaySegments.join(' · ')}</span>
        <Info className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
      </button>

      {open && (
        <div
          id={popoverId}
          role="region"
          aria-label={t('权威官方数据说明', 'Official Data Authority')}
          className={`absolute top-full mt-2 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-xl ring-1 ring-slate-900/5 print:hidden ${POPOVER_ALIGN_CLASSES[align]}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-200/80 bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-700">
              <ShieldCheck className="h-3.5 w-3.5 text-blue-600" />
              <span>{t('权威官方数据说明', 'Official Data Authority')}</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t('关闭说明', 'Close')}
              className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <dl className="mt-3 space-y-2 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2.5 text-xs">
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                {t('发布机构', 'Issuing Agency')}
              </dt>
              <dd className="mt-0.5 font-semibold text-slate-800">{details.agency}</dd>
            </div>
            <div className="border-t border-slate-200/70 pt-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                {t('官方库名', 'Official Database')}
              </dt>
              <dd className="mt-0.5 font-medium text-slate-700">{details.dataset}</dd>
            </div>
          </dl>

          <p className="mt-3 text-xs leading-relaxed text-slate-600">{details.description}</p>

          <div className="mt-3 flex items-center gap-1.5 border-t border-slate-100 pt-2.5 text-[11px] font-medium text-emerald-700">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>
              {t(
                '站内核验展示 · 不做黑盒估算或虚构数据',
                'Verified in-platform · No fabricated metrics'
              )}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
