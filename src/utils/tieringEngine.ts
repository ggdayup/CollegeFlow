/**
 * @intent: Transparent Reach/Target/Safety and budget-fit evaluator backed by official U.S. Dept. of Education admissions and cost data (PRD-002, PRD-011).
 * @hard-gate: Keep scoring pure and never fabricate missing SAT/ACT percentiles, acceptance rates, or room & board costs.
 */
import type {
  AdmissionTier,
  BudgetAssessment,
  ExploreUniversityItem,
  StudentBackground,
  TierAssessment,
  TieringSensitivity,
} from '../types/explore.ts';
import {
  extractAcademicYearFromProvenance,
  formatOfficialDataSource,
} from './exploreDisplay.ts';

type TierSubject = Pick<ExploreUniversityItem, 'admissions' | 'cost'> & {
  provenance?: { academicYear?: string | null };
};

interface ResolvedSourceLabels {
  zh: string;
  en: string;
}

function resolveOfficialSourceLabels(
  uni: TierSubject,
  fallbackAcademicYearOrLabel = ''
): ResolvedSourceLabels {
  const academicYear =
    extractAcademicYearFromProvenance(uni.provenance?.academicYear) ??
    extractAcademicYearFromProvenance(fallbackAcademicYearOrLabel);
  return {
    zh: formatOfficialDataSource('zh', academicYear, 'compact'),
    en: formatOfficialDataSource('en', academicYear, 'compact'),
  };
}

const SENSITIVITY_THRESHOLDS: Record<TieringSensitivity, { safety: number; target: number }> = {
  CONSERVATIVE: { safety: 78, target: 52 },
  BALANCED: { safety: 72, target: 46 },
  AGGRESSIVE: { safety: 65, target: 40 },
};

const SELECTIVITY_KNOTS: ReadonlyArray<[number, number]> = [
  [0.0, 0],
  [0.05, 15],
  [0.15, 38],
  [0.3, 62],
  [0.5, 80],
  [0.75, 95],
  [1.0, 100],
];

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function formatPct(rate: number): string {
  const pct = rate * 100;
  return pct < 10 ? `${pct.toFixed(1)}%` : `${Math.round(pct * 10) / 10}%`;
}

function formatUsd(amount: number): string {
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}

export function computePercentileScore(
  studentScore: number,
  p25: number,
  p75: number,
  minSpan: number
): number {
  const span = Math.max(p75 - p25, minSpan);
  const t = (studentScore - p25) / span;

  if (t < 0) {
    return round1(clamp(40 * Math.exp(0.95 * t), 0, 40));
  }
  if (t <= 0.5) {
    return round1(40 + (t / 0.5) * 22);
  }
  if (t <= 1.0) {
    return round1(62 + ((t - 0.5) / 0.5) * 20);
  }
  return round1(clamp(82 + 18 * (1 - Math.exp(-1.1 * (t - 1))), 82, 100));
}

export function computeSelectivityScore(acceptanceRate: number): number {
  const rate = clamp(acceptanceRate, 0, 1);
  for (let i = 1; i < SELECTIVITY_KNOTS.length; i++) {
    const [x0, y0] = SELECTIVITY_KNOTS[i - 1];
    const [x1, y1] = SELECTIVITY_KNOTS[i];
    if (rate <= x1) {
      const ratio = (rate - x0) / (x1 - x0);
      return round1(y0 + ratio * (y1 - y0));
    }
  }
  return 100;
}

function combineSignals(scorePos: number, selectivityScore: number, acceptanceRate: number): number {
  const linear = 0.65 * scorePos + 0.35 * selectivityScore;
  const extremeSelectivityDamping = 1 - 0.5 * Math.exp(-Math.max(acceptanceRate, 0) / 0.065);
  return round1(clamp(linear * extremeSelectivityDamping, 0, 100));
}

function mapScoreToTier(score: number, sensitivity: TieringSensitivity): Exclude<AdmissionTier, 'UNRATED'> {
  const { safety, target } = SENSITIVITY_THRESHOLDS[sensitivity];
  if (score >= safety) return 'SAFETY';
  if (score >= target) return 'TARGET';
  return 'REACH';
}

function buildRawSummary(
  uni: TierSubject,
  bg: StudentBackground,
  usedTest: 'SAT' | 'ACT' | null,
  sourceLabels: ResolvedSourceLabels
): { rawSummaryEn: string; rawSummaryZh: string } {
  const enParts: string[] = [];
  const zhParts: string[] = [];

  if (usedTest === 'SAT' && bg.sat != null && uni.admissions.satTotal25 != null && uni.admissions.satTotal75 != null) {
    enParts.push(`SAT ${bg.sat} vs school 25–75% (${uni.admissions.satTotal25}–${uni.admissions.satTotal75})`);
    zhParts.push(`SAT ${bg.sat} vs 学校 25–75% (${uni.admissions.satTotal25}–${uni.admissions.satTotal75})`);
  } else if (
    usedTest === 'ACT' &&
    bg.act != null &&
    uni.admissions.actComposite25 != null &&
    uni.admissions.actComposite75 != null
  ) {
    enParts.push(`ACT ${bg.act} vs school 25–75% (${uni.admissions.actComposite25}–${uni.admissions.actComposite75})`);
    zhParts.push(`ACT ${bg.act} vs 学校 25–75% (${uni.admissions.actComposite25}–${uni.admissions.actComposite75})`);
  }

  if (uni.admissions.acceptanceRate != null) {
    const pct = formatPct(uni.admissions.acceptanceRate);
    enParts.push(`Official acceptance rate ${pct}`);
    zhParts.push(`官方录取率 ${pct}`);
  }

  if (enParts.length === 0) {
    return {
      rawSummaryEn: `${sourceLabels.en}: admissions figures not reported`,
      rawSummaryZh: `${sourceLabels.zh}未报送录取率与标化分位`,
    };
  }

  return {
    rawSummaryEn: enParts.join(' · '),
    rawSummaryZh: zhParts.join(' · '),
  };
}

export function evaluateUniversityTier(
  uni: TierSubject,
  bg: StudentBackground,
  fallbackAcademicYearOrLabel = ''
): TierAssessment {
  const sourceLabels = resolveOfficialSourceLabels(uni, fallbackAcademicYearOrLabel);
  const sensitivity: TieringSensitivity = bg.sensitivity ?? 'BALANCED';
  const studentSat = bg.sat != null && Number.isFinite(bg.sat) && bg.sat >= 400 && bg.sat <= 1600 ? bg.sat : null;
  const studentAct = bg.act != null && Number.isFinite(bg.act) && bg.act >= 1 && bg.act <= 36 ? bg.act : null;

  const { acceptanceRate, satTotal25, satTotal75, actComposite25, actComposite75 } = uni.admissions;
  const hasAccept = acceptanceRate != null && Number.isFinite(acceptanceRate);
  const selectivityScore = hasAccept ? computeSelectivityScore(acceptanceRate) : null;

  if (studentSat === null && studentAct === null) {
    const { rawSummaryEn, rawSummaryZh } = buildRawSummary(uni, bg, null, sourceLabels);
    return {
      tier: 'UNRATED',
      compositeScore: null,
      scorePos: null,
      selectivityScore,
      usedTest: null,
      sensitivity,
      dataGap: 'NO_STUDENT_SCORES',
      lowSelectivityAdvisoryEn: null,
      lowSelectivityAdvisoryZh: null,
      rawSummaryEn,
      rawSummaryZh,
      reasonsEn: ['Add an SAT or ACT score to see Reach / Target / Safety estimates.'],
      reasonsZh: [`填写 SAT 或 ACT 分数后，将基于${sourceLabels.zh}生成冲刺/匹配/保底参考。`],
    };
  }

  const satPos =
    studentSat !== null && satTotal25 != null && satTotal75 != null
      ? computePercentileScore(studentSat, satTotal25, satTotal75, 40)
      : null;

  const actPos =
    studentAct !== null && actComposite25 != null && actComposite75 != null
      ? computePercentileScore(studentAct, actComposite25, actComposite75, 2)
      : null;

  let usedTest: 'SAT' | 'ACT' | null = null;
  let scorePos: number | null = null;
  let choseBetterOfBoth = false;

  if (satPos !== null && actPos !== null) {
    choseBetterOfBoth = true;
    if (satPos >= actPos) {
      usedTest = 'SAT';
      scorePos = satPos;
    } else {
      usedTest = 'ACT';
      scorePos = actPos;
    }
  } else if (satPos !== null) {
    usedTest = 'SAT';
    scorePos = satPos;
  } else if (actPos !== null) {
    usedTest = 'ACT';
    scorePos = actPos;
  }

  const { rawSummaryEn, rawSummaryZh } = buildRawSummary(uni, bg, usedTest, sourceLabels);
  const reasonsEn: string[] = [];
  const reasonsZh: string[] = [];

  if (scorePos === null && selectivityScore === null) {
    return {
      tier: 'UNRATED',
      compositeScore: null,
      scorePos: null,
      selectivityScore: null,
      usedTest: null,
      sensitivity,
      dataGap: 'NO_ADMISSIONS_DATA',
      lowSelectivityAdvisoryEn: null,
      lowSelectivityAdvisoryZh: null,
      rawSummaryEn,
      rawSummaryZh,
      reasonsEn: [`${sourceLabels.en} did not report acceptance rate or test score percentiles for this institution.`],
      reasonsZh: [`该校在${sourceLabels.zh}中未报送录取率与标化分位，暂不做分档估算。`],
    };
  }

  if (scorePos === null && selectivityScore !== null) {
    const tier = mapScoreToTier(selectivityScore, sensitivity);
    reasonsEn.push(
      `This institution did not report SAT/ACT percentiles in ${sourceLabels.en}; tier is estimated from official acceptance rate only.`
    );
    reasonsZh.push(`该校在${sourceLabels.zh}中未提供标化分位，分档仅参考官方录取率。`);

    const needsAdvisory = hasAccept && acceptanceRate < 0.2 && (tier === 'TARGET' || tier === 'SAFETY');
    const pct = hasAccept ? formatPct(acceptanceRate) : '';

    return {
      tier,
      compositeScore: selectivityScore,
      scorePos: null,
      selectivityScore,
      usedTest: null,
      sensitivity,
      dataGap: 'NO_TEST_PERCENTILES',
      lowSelectivityAdvisoryEn: needsAdvisory
        ? `Low-selectivity note: official acceptance rate is ${pct}; keep higher-acceptance schools in your list.`
        : null,
      lowSelectivityAdvisoryZh: needsAdvisory
        ? `低录取率提醒：官方录取率 ${pct}，建议组合中仍保留录取率更高院校托底。`
        : null,
      rawSummaryEn,
      rawSummaryZh,
      reasonsEn,
      reasonsZh,
    };
  }

  const finalScorePos = scorePos!;
  let compositeScore: number;
  let dataGap: TierAssessment['dataGap'] = null;

  if (selectivityScore !== null && hasAccept) {
    compositeScore = combineSignals(finalScorePos, selectivityScore, acceptanceRate);
  } else {
    compositeScore = finalScorePos;
    dataGap = 'NO_ACCEPTANCE_RATE';
    reasonsEn.push(`Official acceptance rate is missing in ${sourceLabels.en}; tier relies on test percentiles only.`);
    reasonsZh.push(`该校在${sourceLabels.zh}中缺官方录取率，分档仅参考标化分位。`);
  }

  if (choseBetterOfBoth && usedTest) {
    reasonsEn.push(`Used ${usedTest} as the stronger match against school percentiles.`);
    reasonsZh.push(`已同时对比 SAT/ACT，采用相对更具优势的 ${usedTest} 分位。`);
  }

  reasonsEn.unshift(rawSummaryEn);
  reasonsZh.unshift(rawSummaryZh);

  const tier = mapScoreToTier(compositeScore, sensitivity);
  const needsAdvisory = hasAccept && acceptanceRate < 0.2 && (tier === 'TARGET' || tier === 'SAFETY');
  const pct = hasAccept ? formatPct(acceptanceRate) : '';

  return {
    tier,
    compositeScore,
    scorePos: finalScorePos,
    selectivityScore,
    usedTest,
    sensitivity,
    dataGap,
    lowSelectivityAdvisoryEn: needsAdvisory
      ? `Low-selectivity note: official acceptance rate is ${pct}; keep higher-acceptance schools in your list.`
      : null,
    lowSelectivityAdvisoryZh: needsAdvisory
      ? `低录取率提醒：官方录取率 ${pct}，建议组合中仍保留录取率更高院校托底。`
      : null,
    rawSummaryEn,
    rawSummaryZh,
    reasonsEn,
    reasonsZh,
  };
}

export function evaluateBudgetFit(
  uni: TierSubject,
  bg: StudentBackground,
  fallbackAcademicYearOrLabel = ''
): BudgetAssessment {
  const sourceLabels = resolveOfficialSourceLabels(uni, fallbackAcademicYearOrLabel);
  const budget =
    bg.annualBudgetUsd != null && Number.isFinite(bg.annualBudgetUsd) && bg.annualBudgetUsd > 0
      ? Math.round(bg.annualBudgetUsd)
      : null;
  const coa = uni.cost.estimatedOutOfStateCoa;

  if (budget === null) {
    return {
      fit: 'UNKNOWN',
      estimatedCoa: coa,
      annualBudgetUsd: null,
      deltaUsd: null,
      labelEn: 'Set budget',
      labelZh: '未填预算',
      reasonEn:
        coa !== null
          ? `Estimated out-of-state COA is ${formatUsd(coa)}/yr. Add an annual budget to check fit.`
          : `Full room & board cost was not reported in ${sourceLabels.en}.`,
      reasonZh:
        coa !== null
          ? `州外预估总费用 ${formatUsd(coa)}/年，填写年度预算后可查看匹配度。`
          : `${sourceLabels.zh}未报送完整食宿费用。`,
    };
  }

  if (coa === null) {
    return {
      fit: 'UNKNOWN',
      estimatedCoa: null,
      annualBudgetUsd: budget,
      deltaUsd: null,
      labelEn: 'Cost data incomplete',
      labelZh: '缺完整总费用',
      reasonEn: `Full room & board cost was not reported in ${sourceLabels.en}; COA is not estimated.`,
      reasonZh: `${sourceLabels.zh}未报送完整食宿费用，不进行估算。`,
    };
  }

  const deltaUsd = coa - budget;
  if (coa <= budget) {
    return {
      fit: 'WITHIN',
      estimatedCoa: coa,
      annualBudgetUsd: budget,
      deltaUsd,
      labelEn: 'Within budget',
      labelZh: '预算内',
      reasonEn: `Estimated COA ${formatUsd(coa)}/yr is within your ${formatUsd(budget)}/yr budget.`,
      reasonZh: `预估总费用 ${formatUsd(coa)}/年，在 ${formatUsd(budget)}/年预算内。`,
    };
  }

  if (coa <= budget * 1.15) {
    const pctOver = Math.round(((coa - budget) / budget) * 100);
    return {
      fit: 'STRETCH',
      estimatedCoa: coa,
      annualBudgetUsd: budget,
      deltaUsd,
      labelEn: `Stretch (+${pctOver}%)`,
      labelZh: `略超预算 (+${pctOver}%)`,
      reasonEn: `Estimated COA ${formatUsd(coa)}/yr is ${formatUsd(deltaUsd)}/yr (${pctOver}%) above budget.`,
      reasonZh: `预估总费用 ${formatUsd(coa)}/年，略超预算 ${formatUsd(deltaUsd)}/年（≤15%）。`,
    };
  }

  return {
    fit: 'OVER',
    estimatedCoa: coa,
    annualBudgetUsd: budget,
    deltaUsd,
    labelEn: `Over by ${formatUsd(deltaUsd)}/yr`,
    labelZh: `超出预算 ${formatUsd(deltaUsd)}/年`,
    reasonEn: `Estimated COA ${formatUsd(coa)}/yr exceeds your ${formatUsd(budget)}/yr budget by ${formatUsd(deltaUsd)}/yr.`,
    reasonZh: `预估总费用 ${formatUsd(coa)}/年，超出年度预算 ${formatUsd(deltaUsd)}/年。`,
  };
}
