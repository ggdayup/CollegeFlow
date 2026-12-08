/**
 * @intent: Deterministic dual-mode AI Reach/Target/Safety shortlist draft builder grounded 100% in verified PostgreSQL university metrics (PRD-002, PRD-011, PRD-314).
 * @hard-gate: Never fabricate missing admissions/cost/aid/outcome numbers; never emit bare `IPEDS` acronyms or outbound `https?://` URLs in user-facing copy; keep tiering strictly aligned with `tieringEngine`.
 * @rejected: Never call generative LLMs to invent school names or statistics when building draft portfolios.
 */
import type {
  AdmissionTier,
  AiShortlistDraftItem,
  AiShortlistDraftMode,
  AiShortlistDraftResponse,
  AidPerspective,
  ExploreUniversityItem,
  StudentBackground,
} from '../src/types/explore.ts';
import {
  formatAcceptanceRate,
  formatControlLabel,
  formatOfficialDataSource,
  formatPercent,
  formatRange,
  formatUsdCompact,
  localizeZhText,
  type ExploreLanguage,
} from '../src/utils/exploreDisplay.ts';
import { evaluateBudgetFit, evaluateUniversityTier } from '../src/utils/tieringEngine.ts';

type DraftBucket = Exclude<AdmissionTier, 'UNRATED'>;

export interface BuildAiShortlistDraftOptions {
  candidates: ExploreUniversityItem[];
  candidatePoolTotal: number;
  background?: StudentBackground | null;
  language?: ExploreLanguage;
  aidPerspective?: AidPerspective;
  excludeUniversityIds?: ReadonlySet<string> | string[];
  targetCount?: number;
  focusTier?: DraftBucket | null;
}

interface ScoredCandidate {
  uni: ExploreUniversityItem;
  bucket: DraftBucket;
  qualityScore: number;
  tierAssessment: ReturnType<typeof evaluateUniversityTier>;
  budgetAssessment: ReturnType<typeof evaluateBudgetFit>;
}

const DEFAULT_TARGET_QUOTAS: Record<DraftBucket, number> = {
  REACH: 2,
  TARGET: 4,
  SAFETY: 2,
};

const ZERO_BG_LABELS: Record<DraftBucket, { zh: string; en: string }> = {
  REACH: {
    zh: '高竞争精选 (Reach)',
    en: 'Selective Reach',
  },
  TARGET: {
    zh: '适中主流 (Target)',
    en: 'Balanced Target',
  },
  SAFETY: {
    zh: '友好高毕业率 (Safety)',
    en: 'Accessible Safety',
  },
};

const PERSONALIZED_LABELS: Record<DraftBucket, { zh: string; en: string }> = {
  REACH: {
    zh: '冲刺 Reach',
    en: 'Reach',
  },
  TARGET: {
    zh: '匹配 Target',
    en: 'Target',
  },
  SAFETY: {
    zh: '保底 Safety',
    en: 'Safety',
  },
};

function hasStudentTestScores(bg?: StudentBackground | null): boolean {
  if (!bg) return false;
  return (
    (typeof bg.sat === 'number' && Number.isFinite(bg.sat) && bg.sat >= 400) ||
    (typeof bg.act === 'number' && Number.isFinite(bg.act) && bg.act >= 1)
  );
}

function classifyZeroBackgroundBucket(uni: ExploreUniversityItem): DraftBucket | null {
  const acc = uni.admissions.acceptanceRate;
  const grad = uni.outcomes.gradRate6yr;
  const rank = uni.rankingUsNews;

  if (acc != null && Number.isFinite(acc)) {
    if (acc <= 0.22 || (rank != null && rank <= 20 && acc <= 0.28)) {
      return 'REACH';
    }
    if (acc <= 0.52) {
      return 'TARGET';
    }
    if (grad == null || grad >= 0.55 || acc >= 0.6) {
      return 'SAFETY';
    }
    return 'TARGET';
  }

  if (rank != null) {
    if (rank <= 25) return 'REACH';
    if (rank <= 80) return 'TARGET';
    return 'SAFETY';
  }

  return null;
}

function scoreCandidateForPortfolio(
  uni: ExploreUniversityItem,
  bucket: DraftBucket,
  bg: StudentBackground | null | undefined,
  aidPerspective: AidPerspective
): number {
  let score = 0;

  const grad = uni.outcomes.gradRate6yr;
  if (grad != null && Number.isFinite(grad)) {
    score += grad * 38;
  }
  const ret = uni.outcomes.retentionRate;
  if (ret != null && Number.isFinite(ret)) {
    score += ret * 14;
  }

  if (uni.rankingUsNews != null && Number.isFinite(uni.rankingUsNews)) {
    const rankScore = Math.max(0, 26 - Math.log2(Math.max(1, uni.rankingUsNews)) * 3.4);
    score += rankScore;
  } else if (uni.rankingQs != null && Number.isFinite(uni.rankingQs)) {
    const qsScore = Math.max(0, 16 - Math.log2(Math.max(1, uni.rankingQs)) * 2.0);
    score += qsScore;
  }

  const budgetFit = evaluateBudgetFit(uni, bg ?? {});
  if (bg?.annualBudgetUsd != null) {
    if (budgetFit.fit === 'WITHIN') score += 24;
    else if (budgetFit.fit === 'STRETCH') score += 10;
    else if (budgetFit.fit === 'OVER') score -= 18;
  } else {
    const coa = uni.cost.estimatedOutOfStateCoa;
    if (coa != null && coa <= 55000 && (grad ?? 0) >= 0.72) {
      score += 12;
    }
  }

  const fa = uni.financialAid;
  if (fa) {
    if (aidPerspective === 'international') {
      if (fa.intlNeedBlind) score += 12;
      if (fa.intlNeedAidAvailable) score += 8;
      if (fa.intlMeritAidAvailable || fa.offersMeritAid) score += 6;
      if (fa.intlAvgAward != null && fa.intlAvgAward >= 25000) score += 6;
    } else {
      if (fa.domesticNeedBlind) score += 8;
      if (fa.meetsFullNeed) score += 10;
      if (fa.noLoanPolicy) score += 7;
      if (fa.avgNetPrice != null && fa.avgNetPrice <= 28000) score += 9;
    }
  }

  if (uni.provenance.hasCdsData) score += 5;
  if (uni.admissions.satTotal25 != null && uni.admissions.satTotal75 != null) score += 4;
  if (bucket === 'SAFETY' && (grad ?? 0) >= 0.75) {
    score += 14;
  }

  return Math.round(score * 10) / 10;
}

function buildGroundedReasons(
  uni: ExploreUniversityItem,
  bucket: DraftBucket,
  mode: AiShortlistDraftMode,
  bg: StudentBackground | null | undefined,
  aidPerspective: AidPerspective
): { reasonsZh: string[]; reasonsEn: string[] } {
  const reasonsZh: string[] = [];
  const reasonsEn: string[] = [];

  const tierAssessment = evaluateUniversityTier(uni, bg ?? {});
  const budgetAssessment = evaluateBudgetFit(uni, bg ?? {});
  const acceptStr = formatAcceptanceRate(uni.admissions.acceptanceRate);
  const satStr = formatRange(uni.admissions.satTotal25, uni.admissions.satTotal75);
  const actStr = formatRange(uni.admissions.actComposite25, uni.admissions.actComposite75);
  const coaStr = formatUsdCompact(uni.cost.estimatedOutOfStateCoa);
  const gradStr = formatPercent(uni.outcomes.gradRate6yr);

  if (mode === 'PERSONALIZED') {
    reasonsZh.push(tierAssessment.rawSummaryZh);
    reasonsEn.push(tierAssessment.rawSummaryEn);
  } else {
    const partsZh: string[] = [];
    const partsEn: string[] = [];
    if (acceptStr) {
      partsZh.push(`官方录取率 ${acceptStr}`);
      partsEn.push(`official acceptance rate ${acceptStr}`);
    }
    if (satStr) {
      partsZh.push(`SAT 25–75% 区间 ${satStr}`);
      partsEn.push(`SAT 25–75% range ${satStr}`);
    } else if (actStr) {
      partsZh.push(`ACT 25–75% 区间 ${actStr}`);
      partsEn.push(`ACT 25–75% range ${actStr}`);
    }
    if (uni.rankingUsNews != null) {
      partsZh.push(`U.S. News #${uni.rankingUsNews}`);
      partsEn.push(`U.S. News #${uni.rankingUsNews}`);
    }
    const roleZh =
      bucket === 'REACH'
        ? '可作为梯度中的冲刺目标'
        : bucket === 'TARGET'
          ? '适合作为中坚匹配候选'
          : '录取相对友好，适合作为稳妥托底';
    const roleEn =
      bucket === 'REACH'
        ? 'serves as an ambitious Reach option'
        : bucket === 'TARGET'
          ? 'serves as a core Target option'
          : 'offers accessible admissions as a Safety anchor';
    if (partsZh.length > 0) {
      reasonsZh.push(`${partsZh.join('，')}，${roleZh}。`);
      reasonsEn.push(`With ${partsEn.join(', ')}, it ${roleEn}.`);
    }
  }

  const fa = uni.financialAid;
  if (bg?.annualBudgetUsd != null && coaStr) {
    reasonsZh.push(budgetAssessment.reasonZh);
    reasonsEn.push(budgetAssessment.reasonEn);
  } else if (aidPerspective === 'international' && fa) {
    const aidNotesZh: string[] = [];
    const aidNotesEn: string[] = [];
    if (fa.intlNeedBlind) {
      aidNotesZh.push('国际生 Need-Blind 录取政策');
      aidNotesEn.push('International Need-Blind policy');
    } else if (fa.intlNeedAidAvailable) {
      aidNotesZh.push('提供国际生按需助学金');
      aidNotesEn.push('need-based aid for international students');
    }
    if (fa.intlMeritAidAvailable || fa.offersMeritAid) {
      aidNotesZh.push('设 Merit 奖学金');
      aidNotesEn.push('merit scholarships');
    }
    const intlAvg = formatUsdCompact(fa.intlAvgAward);
    if (intlAvg) {
      aidNotesZh.push(`国际生人均资助 ${intlAvg}/年`);
      aidNotesEn.push(`avg intl award ${intlAvg}/yr`);
    }
    if (aidNotesZh.length > 0) {
      reasonsZh.push(
        `${coaStr ? `预估州外总费用 ${coaStr}/年，` : ''}${aidNotesZh.join('，')}。`
      );
      reasonsEn.push(
        `${coaStr ? `Est. out-of-state COA ${coaStr}/yr; ` : ''}${aidNotesEn.join(', ')}.`
      );
    } else if (coaStr) {
      reasonsZh.push(`预估州外总费用 ${coaStr}/年（${formatControlLabel(uni.controlType, 'zh')}）。`);
      reasonsEn.push(`Est. out-of-state COA ${coaStr}/yr (${formatControlLabel(uni.controlType, 'en')}).`);
    }
  } else if (aidPerspective === 'domestic' && fa?.avgNetPrice != null) {
    const netStr = formatUsdCompact(fa.avgNetPrice);
    if (netStr) {
      reasonsZh.push(
        `${coaStr ? `标价总费用 ${coaStr}/年，` : ''}联邦统计本土生平均净费用约 ${netStr}/年。`
      );
      reasonsEn.push(
        `${coaStr ? `Sticker COA ${coaStr}/yr, ` : ''}federal average net price ${netStr}/yr.`
      );
    }
  } else if (coaStr) {
    reasonsZh.push(`预估州外总费用 ${coaStr}/年。`);
    reasonsEn.push(`Est. out-of-state COA ${coaStr}/yr.`);
  }

  const outcomeZh: string[] = [];
  const outcomeEn: string[] = [];
  if (gradStr) {
    outcomeZh.push(`6 年毕业率 ${gradStr}`);
    outcomeEn.push(`${gradStr} 6-year graduation rate`);
  }
  if (uni.outcomes.retentionRate != null) {
    const retStr = formatPercent(uni.outcomes.retentionRate);
    if (retStr) {
      outcomeZh.push(`大一留存率 ${retStr}`);
      outcomeEn.push(`${retStr} freshman retention`);
    }
  }
  if (uni.academics.bachelorMajorCount > 0) {
    outcomeZh.push(`开设 ${uni.academics.bachelorMajorCount} 个本科专业方向`);
    outcomeEn.push(`${uni.academics.bachelorMajorCount} bachelor programs`);
  }
  if (outcomeZh.length > 0) {
    reasonsZh.push(`培养表现稳健：${outcomeZh.join('，')}。`);
    reasonsEn.push(`Strong student outcomes: ${outcomeEn.join(', ')}.`);
  }

  return {
    reasonsZh: reasonsZh.slice(0, 3),
    reasonsEn: reasonsEn.slice(0, 3),
  };
}

function selectWithDiversity(
  pool: ScoredCandidate[],
  quota: number,
  usedStates: Map<string, number>,
  usedControl: Map<string, number>
): ScoredCandidate[] {
  const remaining = [...pool];
  const picked: ScoredCandidate[] = [];

  while (picked.length < quota && remaining.length > 0) {
    let bestIdx = 0;
    let bestAdjusted = -Infinity;

    for (let i = 0; i < remaining.length; i += 1) {
      const cand = remaining[i];
      let adjusted = cand.qualityScore;
      const st = cand.uni.state ?? '';
      if (st) {
        const sameStateCount = usedStates.get(st) ?? 0;
        adjusted -= sameStateCount * 7.5;
      }
      const ctrlCount = usedControl.get(cand.uni.controlType) ?? 0;
      if (ctrlCount === 0) {
        adjusted += 3.5;
      }
      if (adjusted > bestAdjusted) {
        bestAdjusted = adjusted;
        bestIdx = i;
      }
    }

    const [chosen] = remaining.splice(bestIdx, 1);
    picked.push(chosen);
    if (chosen.uni.state) {
      usedStates.set(chosen.uni.state, (usedStates.get(chosen.uni.state) ?? 0) + 1);
    }
    usedControl.set(chosen.uni.controlType, (usedControl.get(chosen.uni.controlType) ?? 0) + 1);
  }

  return picked;
}

export function buildAiShortlistDraft(
  options: BuildAiShortlistDraftOptions
): AiShortlistDraftResponse {
  const language: ExploreLanguage = options.language ?? 'zh';
  const aidPerspective: AidPerspective =
    options.aidPerspective ?? (language === 'en' ? 'domestic' : 'international');
  const bg = options.background ?? null;
  const mode: AiShortlistDraftMode = hasStudentTestScores(bg)
    ? 'PERSONALIZED'
    : 'SELECTIVITY_GRADIENT';

  const excluded =
    options.excludeUniversityIds instanceof Set
      ? options.excludeUniversityIds
      : new Set(options.excludeUniversityIds ?? []);

  const targetTotal = Math.min(9, Math.max(3, Math.round(options.targetCount ?? 8)));
  const focusTier = options.focusTier ?? null;

  const buckets: Record<DraftBucket, ScoredCandidate[]> = {
    REACH: [],
    TARGET: [],
    SAFETY: [],
  };

  for (const uni of options.candidates) {
    if (excluded.has(uni.universityId)) continue;
    const tierAssessment = evaluateUniversityTier(uni, bg ?? {});
    const budgetAssessment = evaluateBudgetFit(uni, bg ?? {});

    let bucket: DraftBucket | null = null;
    if (mode === 'PERSONALIZED') {
      if (
        tierAssessment.tier === 'REACH' ||
        tierAssessment.tier === 'TARGET' ||
        tierAssessment.tier === 'SAFETY'
      ) {
        bucket = tierAssessment.tier;
      }
    } else {
      bucket = classifyZeroBackgroundBucket(uni);
    }

    if (!bucket) continue;
    const qualityScore = scoreCandidateForPortfolio(uni, bucket, bg, aidPerspective);
    buckets[bucket].push({
      uni,
      bucket,
      qualityScore,
      tierAssessment,
      budgetAssessment,
    });
  }

  for (const key of ['REACH', 'TARGET', 'SAFETY'] as const) {
    buckets[key].sort((a, b) => b.qualityScore - a.qualityScore);
  }

  const quotas: Record<DraftBucket, number> = focusTier
    ? {
        REACH: focusTier === 'REACH' ? Math.min(4, targetTotal) : 0,
        TARGET: focusTier === 'TARGET' ? Math.min(4, targetTotal) : 0,
        SAFETY: focusTier === 'SAFETY' ? Math.min(4, targetTotal) : 0,
      }
    : { ...DEFAULT_TARGET_QUOTAS };

  const usedStates = new Map<string, number>();
  const usedControl = new Map<string, number>();
  const chosenByBucket: Record<DraftBucket, ScoredCandidate[]> = {
    REACH: selectWithDiversity(buckets.REACH, quotas.REACH, usedStates, usedControl),
    TARGET: selectWithDiversity(buckets.TARGET, quotas.TARGET, usedStates, usedControl),
    SAFETY: selectWithDiversity(buckets.SAFETY, quotas.SAFETY, usedStates, usedControl),
  };

  if (!focusTier) {
    const selectedIds = new Set<string>(
      (['REACH', 'TARGET', 'SAFETY'] as const).flatMap((k) =>
        chosenByBucket[k].map((c) => c.uni.universityId)
      )
    );
    const desiredTotal = Math.min(
      targetTotal,
      buckets.REACH.length + buckets.TARGET.length + buckets.SAFETY.length
    );

    while (selectedIds.size < desiredTotal) {
      const preferredOrder: DraftBucket[] = ['TARGET', 'SAFETY', 'REACH'];
      let added = false;
      for (const b of preferredOrder) {
        const nextCand = buckets[b].find((c) => !selectedIds.has(c.uni.universityId));
        if (nextCand) {
          chosenByBucket[b].push(nextCand);
          selectedIds.add(nextCand.uni.universityId);
          added = true;
          break;
        }
      }
      if (!added) break;
    }
  }

  const orderedSelected: ScoredCandidate[] = [
    ...chosenByBucket.REACH,
    ...chosenByBucket.TARGET,
    ...chosenByBucket.SAFETY,
  ];

  const items: AiShortlistDraftItem[] = orderedSelected.map((entry) => {
    const { uni, bucket, tierAssessment, budgetAssessment } = entry;
    const labelMeta =
      mode === 'PERSONALIZED' ? PERSONALIZED_LABELS[bucket] : ZERO_BG_LABELS[bucket];
    const { reasonsZh, reasonsEn } = buildGroundedReasons(
      uni,
      bucket,
      mode,
      bg,
      aidPerspective
    );
    const sourceZh = formatOfficialDataSource(
      language === 'en' ? 'zh' : language,
      uni.provenance.academicYear,
      'compact'
    );
    const sourceEn = formatOfficialDataSource('en', uni.provenance.academicYear, 'compact');

    return {
      universityId: uni.universityId,
      unitId: uni.unitId,
      nameEn: uni.nameEn,
      nameZh: uni.nameZh,
      city: uni.city,
      state: uni.state,
      controlType: uni.controlType,
      rankingUsNews: uni.rankingUsNews,
      rankingUsNewsCategory: uni.rankingUsNewsCategory,
      rankingQs: uni.rankingQs,
      nicheGrade: uni.nicheGrade,
      admissions: uni.admissions,
      cost: uni.cost,
      financialAid: uni.financialAid,
      outcomes: uni.outcomes,
      provenance: uni.provenance,
      recommendedTier: bucket,
      tierBadgeLabelZh: localizeZhText(language, labelMeta.zh),
      tierBadgeLabelEn: labelMeta.en,
      tierAssessment: mode === 'PERSONALIZED' ? tierAssessment : undefined,
      budgetAssessment: bg?.annualBudgetUsd != null ? budgetAssessment : undefined,
      reasonsZh: reasonsZh.map((r) => localizeZhText(language, r)),
      reasonsEn,
      sourceSummaryZh: sourceZh,
      sourceSummaryEn: sourceEn,
    };
  });

  const tierCounts = {
    REACH: items.filter((i) => i.recommendedTier === 'REACH').length,
    TARGET: items.filter((i) => i.recommendedTier === 'TARGET').length,
    SAFETY: items.filter((i) => i.recommendedTier === 'SAFETY').length,
    total: items.length,
  };

  const diagnosticsZh: string[] = [];
  const diagnosticsEn: string[] = [];

  if (mode === 'SELECTIVITY_GRADIENT') {
    diagnosticsZh.push(
      '当前未填写 SAT/ACT 成绩，已按官方录取率与 6 年毕业率划分为高竞争 / 适中 / 友好三档梯度；补充标化成绩可切换为个人精准分档。'
    );
    diagnosticsEn.push(
      'No SAT/ACT score entered yet—grouped by official acceptance and graduation rates. Add test scores anytime for personalized tiering.'
    );
  }

  if (items.length > 0 && tierCounts.SAFETY === 0 && !focusTier) {
    diagnosticsZh.push(
      '当前筛选条件下缺少录取较友好的保底候选，建议放宽排名或费用限制后再生成一轮以补充保底校。'
    );
    diagnosticsEn.push(
      'Current filters yielded 0 accessible Safety options—consider broadening ranking or budget caps to add anchor schools.'
    );
  }

  if (bg?.annualBudgetUsd != null) {
    const overCount = items.filter((i) => i.budgetAssessment?.fit === 'OVER').length;
    if (overCount > 0) {
      diagnosticsZh.push(
        `草案中有 ${overCount} 所学校标价总费用高于你的年度预算，已优先保留提供奖助学金的院校供对比。`
      );
      diagnosticsEn.push(
        `${overCount} draft ${overCount === 1 ? 'school exceeds' : 'schools exceed'} your annual budget on sticker COA; check aid policies before deciding.`
      );
    }
  }

  const headlineZh =
    items.length > 0
      ? localizeZhText(
          language,
          `为你配平 ${items.length} 所美本选校草案（${tierCounts.REACH} 冲刺 · ${tierCounts.TARGET} 匹配 · ${tierCounts.SAFETY} 保底）`
        )
      : localizeZhText(language, '当前筛选条件过窄，暂未匹配到足够候选院校');
  const headlineEn =
    items.length > 0
      ? `Balanced ${items.length}-School Draft (${tierCounts.REACH} Reach · ${tierCounts.TARGET} Target · ${tierCounts.SAFETY} Safety)`
      : 'Current filters are too narrow to build a balanced draft';

  const summaryZh =
    items.length > 0
      ? localizeZhText(
          language,
          `从当前 ${options.candidatePoolTotal.toLocaleString('en-US')} 所符合条件的美国本科官方库中筛选，兼顾梯度分布、费用契合与地区多样性。`
        )
      : localizeZhText(
          language,
          '建议在筛选器中放宽预算上限、地区或排名范围后重新生成草案。'
        );
  const summaryEn =
    items.length > 0
      ? `Selected from ${options.candidatePoolTotal.toLocaleString('en-US')} matching U.S. undergraduate institutions, balancing selectivity tiers, cost fit, and geographic diversity.`
      : 'Try widening your budget cap, region, or ranking filters and regenerate.';

  return {
    mode,
    candidatePoolTotal: options.candidatePoolTotal,
    items,
    tierCounts,
    headlineZh,
    headlineEn,
    summaryZh,
    summaryEn,
    diagnosticsZh: diagnosticsZh.map((d) => localizeZhText(language, d)),
    diagnosticsEn,
  };
}
