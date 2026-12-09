import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Award, Info, ShieldCheck } from 'lucide-react';
import type {
  DegreeScope,
  InstitutionRankingSource,
  SubjectRankingSource,
} from '../types/explore';
import { localize, localizeZhText, type ExploreLanguage } from '../utils/exploreDisplay';
import {
  formatRankDisplay,
  RANKING_SOURCE_META,
  SUBJECT_RANKING_SOURCE_META,
  type FormattableRankSnapshot,
} from '../utils/rankingEngine';
import {
  formatInstitutionRankingCategory,
  formatSubjectRankingDisplay,
} from '../utils/subjectLocalization';

export type AnyRankingSource = InstitutionRankingSource | SubjectRankingSource;

export interface RankingBadgeProps {
  source: AnyRankingSource;
  snapshot?: FormattableRankSnapshot | null;
  year?: number | null;
  category?: string | null;
  sourceSubjectName?: string | null;
  degreeScope?: DegreeScope | null;
  verificationId?: string | null;
  language: ExploreLanguage;
  size?: 'sm' | 'md';
  prominent?: boolean;
  showScopeTag?: boolean;
  align?: 'left' | 'right';
}

const SOURCE_TONE: Record<AnyRankingSource, string> = {
  US_NEWS: 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100/80',
  QS: 'border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-100/80',
  THE: 'border-violet-200 bg-violet-50 text-violet-900 hover:bg-violet-100/80',
  WSJ: 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100/80',
  NICHE: 'border-teal-200 bg-teal-50 text-teal-900 hover:bg-teal-100/80',
  PRINCETON_REVIEW: 'border-rose-200 bg-rose-50 text-rose-900 hover:bg-rose-100/80',
  USN_UNDERGRAD: 'border-amber-200 bg-amber-50/90 text-amber-900 hover:bg-amber-100/80',
  QS_SUBJECT: 'border-blue-200 bg-blue-50/90 text-blue-900 hover:bg-blue-100/80',
  CSRANKINGS: 'border-indigo-200 bg-indigo-50 text-indigo-900 hover:bg-indigo-100/80',
  NICHE_MAJOR: 'border-teal-200 bg-teal-50/90 text-teal-900 hover:bg-teal-100/80',
};

export function formatDegreeScopeLabel(
  scope: DegreeScope,
  language: ExploreLanguage
): string {
  switch (scope) {
    case 'UNDERGRAD':
      return localize(language, '本科', 'Undergrad');
    case 'GLOBAL_SUBJECT':
      return localize(language, '全球学科', 'Global Subject');
    case 'RESEARCH':
      return localize(language, '科研产出', 'Research');
    case 'GRADUATE':
      return localize(language, '研究生', 'Graduate');
  }
}

function isInstitutionSource(source: AnyRankingSource): source is InstitutionRankingSource {
  return source in RANKING_SOURCE_META;
}

export default function RankingBadge({
  source,
  snapshot,
  year,
  category,
  sourceSubjectName,
  degreeScope,
  verificationId,
  language,
  size = 'sm',
  prominent = false,
  showScopeTag = false,
  align = 'left',
}: RankingBadgeProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const isInst = isInstitutionSource(source);
  const meta = isInst
    ? RANKING_SOURCE_META[source]
    : SUBJECT_RANKING_SOURCE_META[source];

  const shortLabel =
    language === 'en' ? meta.shortLabelEn : localizeZhText(language, meta.shortLabelZh);
  const fullLabel =
    language === 'en' ? meta.labelEn : localizeZhText(language, meta.labelZh);
  const scopeLabel =
    language === 'en' ? meta.scopeEn : localizeZhText(language, meta.scopeZh);
  const methodologySummary =
    language === 'en'
      ? meta.methodologySummaryEn
      : localizeZhText(language, meta.methodologySummaryZh);
  const warning = isInst ? RANKING_SOURCE_META[source].methodologyWarning : undefined;

  const hasValue = Boolean(
    snapshot &&
      ((snapshot.rankInteger != null && snapshot.rankInteger > 0) ||
        snapshot.letterGrade?.trim() ||
        snapshot.rankDisplay?.trim())
  );
  const rankText = formatRankDisplay(snapshot, language);

  const toneClass = hasValue
    ? SOURCE_TONE[source]
    : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100';
  const sizeClass =
    size === 'md'
      ? 'px-2.5 py-1 text-xs'
      : 'px-2 py-0.5 text-[11px]';

  const resolvedScope =
    degreeScope ?? (!isInst ? SUBJECT_RANKING_SOURCE_META[source].defaultDegreeScope : null);

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        aria-expanded={open}
        className={`inline-flex items-center gap-1 rounded-lg border font-semibold transition-colors cursor-pointer ${toneClass} ${sizeClass} ${
          prominent ? 'ring-1 ring-current/15 shadow-2xs' : ''
        }`}
      >
        {prominent && hasValue && <Award className="h-3 w-3 shrink-0" />}
        <span className="whitespace-nowrap">{shortLabel}</span>
        <span className="font-mono font-bold tabular-nums">{rankText}</span>
        {showScopeTag && resolvedScope && (
          <span className="rounded bg-white/70 px-1 py-0.2 text-[10px] font-medium text-slate-700">
            {formatDegreeScopeLabel(resolvedScope, language)}
          </span>
        )}
        <Info className="h-3 w-3 shrink-0 opacity-55" />
      </button>

      {open && (
        <div
          role="dialog"
          className={`absolute top-full z-40 mt-1.5 w-72 rounded-xl border border-slate-200 bg-white p-3.5 text-left text-xs text-slate-700 shadow-lg ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-bold text-slate-900">{fullLabel}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {scopeLabel}
                {year ? ` · ${year}` : ''}
                {category && category !== 'OVERALL'
                  ? ` · ${
                      isInst
                        ? formatInstitutionRankingCategory(source, category, language)
                        : formatSubjectRankingDisplay(
                            {
                              source,
                              category,
                              sourceSubjectName: sourceSubjectName ?? category,
                            },
                            language
                          ).primary
                    }`
                  : ''}
              </div>
            </div>
            <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-800 tabular-nums">
              {rankText}
            </span>
          </div>

          {sourceSubjectName && (
            <div className="mt-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700">
              <span className="font-semibold text-slate-500">
                {localize(language, '榜单原始学科：', 'Published subject: ')}
              </span>
              {!isInst && language !== 'en'
                ? (() => {
                    const subjDisplay = formatSubjectRankingDisplay(
                      {
                        source,
                        category: category ?? 'OVERALL',
                        sourceSubjectName,
                      },
                      language
                    );
                    return subjDisplay.secondary
                      ? `${subjDisplay.primary}（${subjDisplay.secondary}）`
                      : subjDisplay.primary;
                  })()
                : sourceSubjectName}
              {resolvedScope && (
                <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                  {formatDegreeScopeLabel(resolvedScope, language)}
                </span>
              )}
            </div>
          )}

          <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
            {methodologySummary}
          </p>

          {warning && (
            <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-900">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span>
                {language === 'en' ? warning.textEn : localizeZhText(language, warning.textZh)}
              </span>
            </div>
          )}

          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[10px] text-slate-500">
            <span className="inline-flex items-center gap-1 font-medium text-slate-600">
              <ShieldCheck className="h-3 w-3 text-emerald-600" />
              {localize(language, '站内核验存档', 'In-platform verified')}
            </span>
            {verificationId && (
              <span className="truncate font-mono text-slate-500">{verificationId}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
