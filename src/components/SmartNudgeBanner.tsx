/**
 * @intent: Non-intrusive, dismissible diagnostic nudge banner for /explore filter conflicts and shortlist tier/budget imbalances (PRD-011, PRD-314).
 * @constraint: Always dismissible with a single click and strictly grounded in live match count or verified shortlist metrics.
 */
import { AlertTriangle, Sparkles, X } from 'lucide-react';
import type { PortfolioNudge } from '../utils/compareInsights';
import { localize, type ExploreLanguage } from '../utils/exploreDisplay';

interface SmartNudgeBannerProps {
  nudge: PortfolioNudge | null;
  language: ExploreLanguage;
  onDismiss: (id: string) => void;
  onTriggerAction: (actionKind: PortfolioNudge['actionKind']) => void;
}

export default function SmartNudgeBanner({
  nudge,
  language,
  onDismiss,
  onTriggerAction,
}: SmartNudgeBannerProps) {
  if (!nudge) return null;
  const t = (zh: string, en: string) => localize(language, zh, en);
  const isWarning = nudge.tone === 'warning';

  return (
    <div
      role="status"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs shadow-2xs transition-all ${
        isWarning
          ? 'border-amber-200/90 bg-amber-50/75 text-amber-950'
          : 'border-indigo-200/90 bg-indigo-50/65 text-indigo-950'
      }`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {isWarning ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        ) : (
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
        )}
        <div className="min-w-0">
          <div className="font-bold text-stone-900">
            {t(nudge.titleZh, nudge.titleEn)}
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-stone-600">
            {t(nudge.bodyZh, nudge.bodyEn)}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => onTriggerAction(nudge.actionKind)}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors cursor-pointer ${
            isWarning
              ? 'bg-amber-700 hover:bg-amber-800'
              : 'bg-indigo-600 hover:bg-indigo-700'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>{t(nudge.actionLabelZh, nudge.actionLabelEn)}</span>
        </button>
        <button
          type="button"
          onClick={() => onDismiss(nudge.id)}
          aria-label={t('忽略提示', 'Dismiss notice')}
          className="rounded-lg p-1.5 text-stone-400 transition-colors hover:bg-black/5 hover:text-stone-700 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
