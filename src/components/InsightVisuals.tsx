/**
 * @intent: Reusable data-grounded visual insight components (AdmissionsFitRuler, BudgetComparisonBar, RankingDivergenceBadge, CompareWinnerBadge) for Explore, Compare, Draft, and Share views (PRD-002, PRD-314).
 * @hard-gate: Render strictly from verified numeric fields; gracefully return null or honest missing cues when official data is absent.
 */
import { useState } from 'react';
import { Award, Scale } from 'lucide-react';
import type {
  AidPerspective,
  ExploreUniversityAdmissions,
  ExploreUniversityCost,
  ExploreUniversityFinancialAid,
  RankingDivergenceInsight,
  StudentBackground,
} from '../types/explore';
import { formatUsdCompact, localize, localizeZhText, type ExploreLanguage } from '../utils/exploreDisplay';

interface AdmissionsFitRulerProps {
  admissions: Pick<
    ExploreUniversityAdmissions,
    'satTotal25' | 'satTotal75' | 'actComposite25' | 'actComposite75'
  >;
  background?: StudentBackground | null;
  language: ExploreLanguage;
  compact?: boolean;
}

export function AdmissionsFitRuler({
  admissions,
  background,
  language,
  compact = false,
}: AdmissionsFitRulerProps) {
  const t = (zh: string, en: string) => localize(language, zh, en);

  const hasSatBand = admissions.satTotal25 != null && admissions.satTotal75 != null;
  const hasActBand = admissions.actComposite25 != null && admissions.actComposite75 != null;

  if (!hasSatBand && !hasActBand) {
    return null;
  }

  const preferAct =
    (!hasSatBand && hasActBand) ||
    (background?.act != null && background?.sat == null && hasActBand);

  const scaleMin = preferAct ? 14 : 900;
  const scaleMax = preferAct ? 36 : 1600;
  const p25 = preferAct ? admissions.actComposite25! : admissions.satTotal25!;
  const p75 = preferAct ? admissions.actComposite75! : admissions.satTotal75!;
  const studentScore = preferAct ? background?.act ?? null : background?.sat ?? null;
  const testLabel = preferAct ? 'ACT' : 'SAT';

  const clampPct = (val: number) =>
    Math.max(2, Math.min(98, ((val - scaleMin) / Math.max(1, scaleMax - scaleMin)) * 100));

  const leftPct = clampPct(p25);
  const rightPct = Math.max(leftPct + 4, clampPct(p75));
  const studentPct = studentScore != null ? clampPct(studentScore) : null;

  let placementText: string | null = null;
  let markerClass = 'bg-indigo-600 ring-indigo-200';
  let badgeClass = 'text-indigo-700 bg-indigo-50 border-indigo-200/80';

  if (studentScore != null) {
    if (studentScore >= p75) {
      placementText = t('高于 75% 分位', 'Above 75th %ile');
      markerClass = 'bg-emerald-600 ring-emerald-200';
      badgeClass = 'text-emerald-800 bg-emerald-50 border-emerald-200/80';
    } else if (studentScore >= p25) {
      placementText = t('处于 25–75% 区间', 'Within 25–75% band');
      markerClass = 'bg-indigo-600 ring-indigo-200';
      badgeClass = 'text-indigo-800 bg-indigo-50 border-indigo-200/80';
    } else {
      placementText = t('低于 25% 分位', 'Below 25th %ile');
      markerClass = 'bg-amber-600 ring-amber-200';
      badgeClass = 'text-amber-800 bg-amber-50 border-amber-200/80';
    }
  }

  return (
    <div className={compact ? 'space-y-1' : 'space-y-1.5'}>
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
        <span className="whitespace-nowrap font-medium text-stone-500 tabular-nums">
          {testLabel} 25–75% · <strong className="font-mono text-stone-800">{p25}–{p75}</strong>
        </span>
        {placementText && studentScore != null ? (
          <span className={`inline-flex whitespace-nowrap items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${badgeClass}`}>
            <span>{t('你', 'You')} {studentScore}</span>
            <span>·</span>
            <span>{placementText}</span>
          </span>
        ) : (
          <span className="text-[10px] text-stone-400 tabular-nums">
            {scaleMin}–{scaleMax}
          </span>
        )}
      </div>

      <div
        className="relative h-2 w-full rounded-full bg-stone-100 ring-1 ring-inset ring-stone-200/70"
        aria-label={`${testLabel} 25-75% range ${p25} to ${p75}`}
      >
        <div
          className="absolute top-0 bottom-0 rounded-full bg-indigo-500/80"
          style={{ left: `${leftPct}%`, width: `${rightPct - leftPct}%` }}
        />
        {studentPct != null && (
          <div
            title={`${t('你的成绩', 'Your score')}: ${studentScore}`}
            className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ring-2 shadow-xs ${markerClass}`}
            style={{ left: `${studentPct}%` }}
          />
        )}
      </div>
    </div>
  );
}

interface BudgetComparisonBarProps {
  cost: Pick<ExploreUniversityCost, 'estimatedOutOfStateCoa'>;
  financialAid?: Pick<ExploreUniversityFinancialAid, 'avgNetPrice' | 'intlAvgAward'> | null;
  annualBudgetUsd?: number | null;
  aidPerspective: AidPerspective;
  language: ExploreLanguage;
}

export function BudgetComparisonBar({
  cost,
  financialAid,
  annualBudgetUsd,
  aidPerspective,
  language,
}: BudgetComparisonBarProps) {
  const t = (zh: string, en: string) => localize(language, zh, en);
  const coa = cost.estimatedOutOfStateCoa;
  if (coa == null || !Number.isFinite(coa) || coa <= 0) return null;

  const secondaryCost =
    aidPerspective === 'domestic'
      ? financialAid?.avgNetPrice ?? null
      : financialAid?.intlAvgAward != null && financialAid.intlAvgAward > 0
        ? Math.max(0, coa - financialAid.intlAvgAward)
        : null;

  const secondaryLabel =
    aidPerspective === 'domestic'
      ? t('本土平均净费', 'Avg Net Price')
      : t('减国际均奖参考', 'After Avg Intl Aid');

  const budget = annualBudgetUsd != null && annualBudgetUsd > 0 ? annualBudgetUsd : null;
  if (secondaryCost == null && budget == null) return null;

  const maxVal = Math.max(coa, secondaryCost ?? 0, budget ?? 0, 10000) * 1.08;
  const coaPct = Math.min(100, Math.round((coa / maxVal) * 100));
  const secPct = secondaryCost != null ? Math.min(100, Math.round((secondaryCost / maxVal) * 100)) : null;
  const budgetPct = budget != null ? Math.min(98, Math.round((budget / maxVal) * 100)) : null;

  const effectiveCost = secondaryCost ?? coa;
  const fitsWithAid = budget != null && coa > budget && effectiveCost <= budget;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
        <span className="font-medium text-stone-500 tabular-nums">
          {t('标价总费', 'Sticker COA')} <strong className="font-mono text-stone-800">{formatUsdCompact(coa)}</strong>
          {secPct != null && secondaryCost != null && (
            <span className="text-teal-700">
              {' '}→ {secondaryLabel} <strong className="font-mono">{formatUsdCompact(secondaryCost)}</strong>
            </span>
          )}
        </span>
        {budget != null && (
          <span className="font-mono text-[10px] font-semibold text-stone-600 tabular-nums">
            {t('预算线', 'Budget')} {formatUsdCompact(budget)}
            {fitsWithAid ? ` · ${t('获助后可达', 'Fit w/ aid')}` : ''}
          </span>
        )}
      </div>

      <div className="relative h-2 w-full rounded-full bg-stone-100 ring-1 ring-inset ring-stone-200/70">
        <div
          className="absolute top-0 bottom-0 left-0 rounded-full bg-stone-300/90"
          style={{ width: `${coaPct}%` }}
        />
        {secPct != null && (
          <div
            className="absolute top-0 bottom-0 left-0 rounded-full bg-teal-500/85"
            style={{ width: `${secPct}%` }}
          />
        )}
        {budgetPct != null && (
          <div
            title={`${t('家庭年度预算', 'Family annual budget')}: ${formatUsdCompact(budget)}`}
            className="absolute -top-1 -bottom-1 w-0.5 bg-indigo-700"
            style={{ left: `${budgetPct}%` }}
          />
        )}
      </div>
    </div>
  );
}

interface RankingDivergenceInlinePillProps {
  divergences?: RankingDivergenceInsight[];
  language: ExploreLanguage;
}

export function RankingDivergenceInlinePill({
  divergences,
  language,
}: RankingDivergenceInlinePillProps) {
  const [open, setOpen] = useState(false);
  if (!divergences || divergences.length === 0) return null;
  const primary = divergences[0];
  const t = (zh: string, en: string) => localize(language, zh, en);

  const headline =
    language === 'en' ? primary.headlineEn : localizeZhText(language, primary.headlineZh);
  const explanation =
    language === 'en' ? primary.explanationEn : localizeZhText(language, primary.explanationZh);

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 rounded-lg border border-amber-200/90 bg-amber-50/75 px-2 py-0.5 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100/80 cursor-pointer"
      >
        <Scale className="h-3 w-3 shrink-0 text-amber-600" />
        <span className="truncate max-w-[260px]">{headline}</span>
        <span className="text-[10px] opacity-75">{open ? t('收起', 'Hide') : t('原因', 'Why')}</span>
      </button>
      {open && (
        <p className="mt-1.5 rounded-xl border border-amber-200/70 bg-amber-50/50 px-2.5 py-2 text-[11px] leading-relaxed text-stone-700">
          {explanation}
        </p>
      )}
    </div>
  );
}

interface CompareWinnerBadgeProps {
  labelZh: string;
  labelEn: string;
  language: ExploreLanguage;
}

export function CompareWinnerBadge({ labelZh, labelEn, language }: CompareWinnerBadgeProps) {
  return (
    <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
      <Award className="h-2.5 w-2.5 shrink-0 text-emerald-600" />
      <span>{localize(language, labelZh, labelEn)}</span>
    </span>
  );
}
