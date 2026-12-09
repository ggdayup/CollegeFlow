import type {
  DegreeScope,
  InstitutionRankingSource,
  MajorRankingItem,
  OrdinalInstitutionRankingSource,
  RankingDivergenceCitation,
  RankingDivergenceInsight,
  RankingSnapshot,
  SubjectRankingSource,
} from '../types/explore';
import {
  PRINCETON_TOPIC_LABELS_ZH,
  formatSubjectRankingDisplay,
  getPrincetonTopicLabel,
  resolveSubjectRankingZhName,
} from './subjectLocalization';

export { PRINCETON_TOPIC_LABELS_ZH, getPrincetonTopicLabel };

export type RankingLanguage = 'en' | 'zh' | 'zht';

export interface RankingMethodologyWarning {
  effectiveYear: number;
  textEn: string;
  textZh: string;
}

export interface InstitutionRankingSourceMeta {
  source: InstitutionRankingSource;
  labelEn: string;
  labelZh: string;
  shortLabelEn: string;
  shortLabelZh: string;
  sortType: 'ORDINAL' | 'GRADE' | 'TOPICAL';
  scopeEn: string;
  scopeZh: string;
  methodologySummaryEn: string;
  methodologySummaryZh: string;
  methodologyWarning?: RankingMethodologyWarning;
}

export interface SubjectRankingSourceMeta {
  source: SubjectRankingSource;
  labelEn: string;
  labelZh: string;
  shortLabelEn: string;
  shortLabelZh: string;
  sortType: 'ORDINAL' | 'GRADE';
  defaultDegreeScope: DegreeScope;
  scopeEn: string;
  scopeZh: string;
  methodologySummaryEn: string;
  methodologySummaryZh: string;
}

export const ORDINAL_INSTITUTION_SOURCES: readonly OrdinalInstitutionRankingSource[] = [
  'US_NEWS',
  'QS',
  'THE',
  'WSJ',
  'NICHE',
] as const;

export const RANKING_SOURCE_META: Record<InstitutionRankingSource, InstitutionRankingSourceMeta> = {
  US_NEWS: {
    source: 'US_NEWS',
    labelEn: 'U.S. News Best Colleges',
    labelZh: 'U.S. News 全美大学排名',
    shortLabelEn: 'U.S. News',
    shortLabelZh: 'U.S. News',
    sortType: 'ORDINAL',
    scopeEn: 'U.S. National & Liberal Arts',
    scopeZh: '美国综合大学 / 文理学院',
    methodologySummaryEn:
      'Weights undergraduate outcomes (graduation, retention, borrower debt, earnings), peer assessment, and faculty resources.',
    methodologySummaryZh:
      '侧重本科毕业率、留校率、毕业生债务与收入等结果指标，结合学术同行评议与师资资源。',
    methodologyWarning: {
      effectiveYear: 2025,
      textEn:
        'U.S. News updated its methodology starting in the 2024–2025 cycles with heavier weight on student outcomes and first-generation mobility; avoid direct year-over-year comparisons with pre-2024 editions.',
      textZh:
        'U.S. News 自 2024–2025 周期起提高了学生结果与社会流动性权重，不宜与 2024 年前的历史名次直接纵向对比。',
    },
  },
  QS: {
    source: 'QS',
    labelEn: 'QS World University Rankings',
    labelZh: 'QS 世界大学排名',
    shortLabelEn: 'QS',
    shortLabelZh: 'QS',
    sortType: 'ORDINAL',
    scopeEn: 'Global Research Universities',
    scopeZh: '全球综合研究型大学',
    methodologySummaryEn:
      'Emphasizes global academic and employer reputation surveys, citations per faculty, international ratios, and sustainability.',
    methodologySummaryZh:
      '侧重全球学术与雇主声誉调查、师均论文引用、国际化比例及可持续发展指标。',
  },
  THE: {
    source: 'THE',
    labelEn: 'Times Higher Education (THE)',
    labelZh: 'THE 泰晤士高等教育世界大学排名',
    shortLabelEn: 'THE',
    shortLabelZh: 'THE',
    sortType: 'ORDINAL',
    scopeEn: 'Global Research Universities',
    scopeZh: '全球综合研究型大学',
    methodologySummaryEn:
      'Measures research quality (citations), research environment, teaching reputation, industry income, and international outlook.',
    methodologySummaryZh:
      '综合评估科研质量（引用影响力）、科研环境、教学声誉、产业转化及国际视野。',
  },
  WSJ: {
    source: 'WSJ',
    labelEn: 'WSJ / College Pulse Best Colleges',
    labelZh: 'WSJ / College Pulse 全美大学排名',
    shortLabelEn: 'WSJ',
    shortLabelZh: 'WSJ',
    sortType: 'ORDINAL',
    scopeEn: 'U.S. Combined Colleges',
    scopeZh: '美国本科院校综合榜',
    methodologySummaryEn:
      'Heavily weights student outcomes (70%), especially graduate salary impact relative to net price and graduation rate uplift.',
    methodologySummaryZh:
      '学生结果占比高达 70%，重点衡量毕业生薪资增值、回本周期以及相对预期毕业率的提升。',
    methodologyWarning: {
      effectiveYear: 2024,
      textEn:
        'WSJ / College Pulse overhauled its methodology in 2024 to focus predominantly on salary impact and value-added outcomes.',
      textZh:
        'WSJ / College Pulse 于 2024 年重构方法论，大幅提高薪资增值与投资回报权重，不宜与更早版本直接对比。',
    },
  },
  NICHE: {
    source: 'NICHE',
    labelEn: 'Niche Best Colleges',
    labelZh: 'Niche 美国大学综合榜',
    shortLabelEn: 'Niche',
    shortLabelZh: 'Niche',
    sortType: 'GRADE',
    scopeEn: 'U.S. Combined Colleges (Grade + Rank)',
    scopeZh: '美国院校综合评级与排名',
    methodologySummaryEn:
      'Combines federal academic/value data with large-scale student and alumni reviews covering campus life, dorms, food, and safety.',
    methodologySummaryZh:
      '结合联邦教育统计数据与大规模学生/校友口碑评价，涵盖学术、性价比、宿舍、餐饮与校园安全。',
  },
  PRINCETON_REVIEW: {
    source: 'PRINCETON_REVIEW',
    labelEn: 'The Princeton Review',
    labelZh: '普林斯顿评论特色榜单',
    shortLabelEn: 'Princeton Review',
    shortLabelZh: '普林斯顿评论',
    sortType: 'TOPICAL',
    scopeEn: 'U.S. Topical Top-20 Lists',
    scopeZh: '美国校园体验分项 Top 20',
    methodologySummaryEn:
      'Publishes student-survey Top-20 topical lists (e.g., Career Services, Happiest Students, Best Campus Food) rather than a single overall rank.',
    methodologySummaryZh:
      '基于在校生问卷发布分项 Top 20 特色榜单（如就业服务、幸福感、食堂体验），不提供单一综合名次。',
  },
};

export const SUBJECT_RANKING_SOURCE_META: Record<SubjectRankingSource, SubjectRankingSourceMeta> = {
  USN_UNDERGRAD: {
    source: 'USN_UNDERGRAD',
    labelEn: 'U.S. News Best Undergraduate Programs',
    labelZh: 'U.S. News 本科专业排名',
    shortLabelEn: 'U.S. News Undergrad',
    shortLabelZh: 'U.S. News 本科专排',
    sortType: 'ORDINAL',
    defaultDegreeScope: 'UNDERGRAD',
    scopeEn: 'Undergraduate Programs (U.S.)',
    scopeZh: '美国本科专业',
    methodologySummaryEn:
      'Based solely on peer assessment surveys of deans and senior faculty at accredited U.S. undergraduate programs.',
    methodologySummaryZh:
      '完全基于美国认证高校院系院长及资深教授的本科专业同行评议调查。',
  },
  QS_SUBJECT: {
    source: 'QS_SUBJECT',
    labelEn: 'QS World University Rankings by Subject',
    labelZh: 'QS 世界大学学科排名',
    shortLabelEn: 'QS Subject',
    shortLabelZh: 'QS 学科',
    sortType: 'ORDINAL',
    defaultDegreeScope: 'GLOBAL_SUBJECT',
    scopeEn: 'Global Subject (Institution-Wide)',
    scopeZh: '全球学科（含本硕博科研）',
    methodologySummaryEn:
      'Evaluates academic reputation, employer reputation, research citations per paper, and H-index across all degree levels.',
    methodologySummaryZh:
      '基于学术声誉、雇主声誉、篇均引用与 H 指数评估全校该学科实力（涵盖本科与研究生科研）。',
  },
  CSRANKINGS: {
    source: 'CSRANKINGS',
    labelEn: 'CSRankings',
    labelZh: 'CSRankings 计算机科研排名',
    shortLabelEn: 'CSRankings',
    shortLabelZh: 'CSRankings',
    sortType: 'ORDINAL',
    defaultDegreeScope: 'RESEARCH',
    scopeEn: 'CS Faculty Research Output',
    scopeZh: '计算机系顶会科研产出',
    methodologySummaryEn:
      'Metrics-only ranking measuring faculty publications in selective computer science conferences across AI, Systems, Theory, and Interdisciplinary areas.',
    methodologySummaryZh:
      '纯客观指标榜单，统计各校计算机系教师在 AI、系统、理论与交叉领域顶级学术会议的发表数量。',
  },
  NICHE_MAJOR: {
    source: 'NICHE_MAJOR',
    labelEn: 'Niche Best Colleges by Major',
    labelZh: 'Niche 本科专业口碑榜',
    shortLabelEn: 'Niche Major',
    shortLabelZh: 'Niche 专业',
    sortType: 'GRADE',
    defaultDegreeScope: 'UNDERGRAD',
    scopeEn: 'Undergraduate Major (U.S.)',
    scopeZh: '美国本科专业',
    methodologySummaryEn:
      'Combines overall academic grade, degree popularity/share in the major, post-graduation earnings, and student reviews.',
    methodologySummaryZh:
      '结合学校学术评级、该专业毕业生规模与占比、毕业薪资及学生评价综合计算。',
  },
};

export const SUBJECT_RANKING_SOURCE_ORDER: readonly SubjectRankingSource[] = [
  'USN_UNDERGRAD',
  'QS_SUBJECT',
  'CSRANKINGS',
  'NICHE_MAJOR',
] as const;

export interface SubjectRankingSourceGroup {
  source: SubjectRankingSource;
  items: MajorRankingItem[];
}

export const NICHE_GRADE_TO_ORDER: Readonly<Record<string, number>> = {
  'A+': 1,
  A: 2,
  'A-': 3,
  'B+': 4,
  B: 5,
  'B-': 6,
  'C+': 7,
  C: 8,
  'C-': 9,
  'D+': 10,
  D: 11,
  'D-': 12,
};

export function getNicheGradeOrder(grade: string | null | undefined): number | null {
  if (!grade) {
    return null;
  }
  const normalized = grade.trim().toUpperCase();
  const order = Object.hasOwn(NICHE_GRADE_TO_ORDER, normalized)
    ? NICHE_GRADE_TO_ORDER[normalized]
    : undefined;
  return order ?? null;
}

export function computeRankPercentile(
  rankInteger: number | null | undefined,
  rankUpper: number | null | undefined,
  totalRanked: number | null | undefined
): number | null {
  if (
    rankInteger == null ||
    !Number.isFinite(rankInteger) ||
    rankInteger <= 0 ||
    totalRanked == null ||
    !Number.isFinite(totalRanked) ||
    totalRanked <= 0
  ) {
    return null;
  }

  const upper =
    rankUpper != null && Number.isFinite(rankUpper) && rankUpper >= rankInteger
      ? rankUpper
      : rankInteger;
  const midpoint = (rankInteger + upper) / 2;
  const raw = (1 - midpoint / totalRanked) * 100;
  const clamped = Math.max(0, Math.min(100, raw));
  return Math.round(clamped * 10) / 10;
}

export interface FormattableRankSnapshot {
  rankInteger?: number | null;
  rankUpper?: number | null;
  rankDisplay?: string | null;
  letterGrade?: string | null;
  tieCount?: number;
}

function getNotRankedLabel(language: RankingLanguage): string {
  return language === 'en' ? 'Not ranked' : '未上榜';
}

function getTiedSuffix(language: RankingLanguage): string {
  if (language === 'en') {
    return ' (Tied)';
  }
  if (language === 'zht') {
    return ' (並列)';
  }
  return ' (并列)';
}

function hasTiedMarker(text: string): boolean {
  return /tied|并列|並列/i.test(text);
}

export function formatRankDisplay(
  snapshot: FormattableRankSnapshot | null | undefined,
  language: RankingLanguage = 'en'
): string {
  if (!snapshot) {
    return getNotRankedLabel(language);
  }

  const grade = snapshot.letterGrade?.trim() || null;
  const explicitDisplay = snapshot.rankDisplay?.trim() || null;
  const hasRank = snapshot.rankInteger != null && snapshot.rankInteger > 0;
  const isTied = (snapshot.tieCount ?? 0) > 1;

  if (!grade && !explicitDisplay && !hasRank) {
    return getNotRankedLabel(language);
  }

  let rankPart: string | null = null;
  if (explicitDisplay) {
    const localizedExplicit =
      language === 'en'
        ? explicitDisplay
        : explicitDisplay.replace(/\s*\(tied\)/gi, getTiedSuffix(language));
    rankPart =
      isTied && !hasTiedMarker(localizedExplicit) && (!grade || localizedExplicit !== grade)
        ? `${localizedExplicit}${getTiedSuffix(language)}`
        : localizedExplicit;
  } else if (hasRank) {
    const lower = snapshot.rankInteger as number;
    const hasBand = snapshot.rankUpper != null && snapshot.rankUpper > lower;
    const base = hasBand ? `#${lower}-${snapshot.rankUpper}` : `#${lower}`;
    rankPart = isTied ? `${base}${getTiedSuffix(language)}` : base;
  }

  if (grade) {
    if (!rankPart || rankPart === grade) {
      return grade;
    }
    if (rankPart.includes(grade)) {
      return rankPart;
    }
    return `${grade} · ${rankPart}`;
  }

  return rankPart ?? getNotRankedLabel(language);
}

export interface DetectRankingDivergencesInput {
  overallSnapshots?: RankingSnapshot[] | null;
  majorRankings?: MajorRankingItem[] | null;
  targetCip?: string | null;
}

const OVERALL_ANCHOR_PRIORITY: Readonly<Record<OrdinalInstitutionRankingSource, number>> = {
  US_NEWS: 1,
  QS: 2,
  THE: 3,
  WSJ: 4,
  NICHE: 5,
};

function isOrdinalInstitutionSource(
  source: InstitutionRankingSource
): source is OrdinalInstitutionRankingSource {
  return source !== 'PRINCETON_REVIEW';
}

interface NormalizedOverallSnapshot {
  snapshot: RankingSnapshot;
  source: OrdinalInstitutionRankingSource;
  rankInteger: number;
  percentile: number | null;
}

function selectLatestOrdinalOverallSnapshots(
  snapshots: RankingSnapshot[] | null | undefined
): NormalizedOverallSnapshot[] {
  if (!snapshots || snapshots.length === 0) {
    return [];
  }

  const latestBySource = new Map<OrdinalInstitutionRankingSource, RankingSnapshot>();

  for (const snap of snapshots) {
    if (!isOrdinalInstitutionSource(snap.source)) {
      continue;
    }
    if (snap.rankInteger == null || snap.rankInteger <= 0) {
      continue;
    }
    const existing = latestBySource.get(snap.source);
    if (!existing || snap.year > existing.year) {
      latestBySource.set(snap.source, snap);
    }
  }

  return Array.from(latestBySource.entries()).map(([source, snapshot]) => ({
    snapshot,
    source,
    rankInteger: snapshot.rankInteger as number,
    percentile: computeRankPercentile(
      snapshot.rankInteger,
      snapshot.rankUpper,
      snapshot.totalRanked
    ),
  }));
}

function buildOverallCitation(item: NormalizedOverallSnapshot): RankingDivergenceCitation {
  const meta = RANKING_SOURCE_META[item.source];
  return {
    source: item.source,
    labelEn: meta.shortLabelEn,
    labelZh: meta.shortLabelZh,
    rankDisplay: formatRankDisplay(item.snapshot, 'en'),
    year: item.snapshot.year,
    percentile: item.percentile,
    verificationId: item.snapshot.verificationId ?? null,
  };
}

function buildMajorCitation(
  major: MajorRankingItem,
  percentile: number | null
): RankingDivergenceCitation {
  const meta = SUBJECT_RANKING_SOURCE_META[major.source];
  const zhSubject = formatSubjectRankingDisplay(major, 'zh').primary;
  return {
    source: major.source,
    labelEn: `${meta.shortLabelEn} (${major.sourceSubjectName || major.category})`,
    labelZh: `${meta.shortLabelZh}（${zhSubject}）`,
    rankDisplay: formatRankDisplay(major, 'en'),
    year: major.year,
    percentile,
    verificationId: major.verificationId,
  };
}

function detectOverallVsMajorDivergence(
  overallList: NormalizedOverallSnapshot[],
  majorRankings: MajorRankingItem[] | null | undefined,
  targetCip: string | null | undefined
): RankingDivergenceInsight | null {
  if (overallList.length === 0 || !majorRankings || majorRankings.length === 0) {
    return null;
  }

  const normalizedTargetCip = targetCip?.trim() || null;
  const eligibleMajors = majorRankings.filter((m) => {
    if (m.rankInteger <= 0) {
      return false;
    }
    if (normalizedTargetCip) {
      return m.cip2 === normalizedTargetCip;
    }
    return true;
  });

  if (eligibleMajors.length === 0) {
    return null;
  }

  const sortedOverall = overallList.toSorted(
    (a, b) => OVERALL_ANCHOR_PRIORITY[a.source] - OVERALL_ANCHOR_PRIORITY[b.source]
  );
  const overallAnchor = sortedOverall[0];

  const scoredMajors = eligibleMajors.map((major) => ({
    major,
    percentile: computeRankPercentile(major.rankInteger, major.rankUpper, major.totalRanked),
  }));

  scoredMajors.sort((a, b) => {
    if (a.percentile != null && b.percentile != null && a.percentile !== b.percentile) {
      return b.percentile - a.percentile;
    }
    if (a.major.rankInteger !== b.major.rankInteger) {
      return a.major.rankInteger - b.major.rankInteger;
    }
    return b.major.year - a.major.year;
  });

  const bestMajor = scoredMajors[0];
  const overallPct = overallAnchor.percentile;
  const majorPct = bestMajor.percentile;

  const pctDiff =
    overallPct != null && majorPct != null
      ? Math.round((majorPct - overallPct) * 10) / 10
      : null;

  const majorTopOverallLower =
    bestMajor.major.rankInteger <= 20 && overallAnchor.rankInteger > 50;
  const overallTopMajorLower =
    overallAnchor.rankInteger <= 20 && bestMajor.major.rankInteger > 50;
  const triggersByPct = pctDiff != null && Math.abs(pctDiff) >= 15;

  if (!triggersByPct && !majorTopOverallLower && !overallTopMajorLower) {
    return null;
  }

  const majorStronger =
    pctDiff != null ? pctDiff > 0 : majorTopOverallLower;

  const severity =
    (pctDiff != null && Math.abs(pctDiff) >= 25) ||
    (bestMajor.major.rankInteger <= 10 && overallAnchor.rankInteger > 50) ||
    (overallAnchor.rankInteger <= 10 && bestMajor.major.rankInteger > 50)
      ? 'HIGH'
      : 'MODERATE';

  const overallMeta = RANKING_SOURCE_META[overallAnchor.source];
  const majorMeta = SUBJECT_RANKING_SOURCE_META[bestMajor.major.source];
  const subjectName = bestMajor.major.sourceSubjectName || bestMajor.major.category;
  const subjectNameZh = resolveSubjectRankingZhName(bestMajor.major) ?? subjectName;
  const overallRankStr = formatRankDisplay(overallAnchor.snapshot, 'en');
  const majorRankStr = formatRankDisplay(bestMajor.major, 'en');

  if (majorStronger) {
    return {
      type: 'OVERALL_VS_MAJOR',
      severity,
      headlineEn: `Stronger ${subjectName} ranking than overall standing`,
      headlineZh: `${subjectNameZh}专业排名显著高于综合排名`,
      explanationEn: `${majorMeta.shortLabelEn} places ${subjectName} at ${majorRankStr} (${bestMajor.major.year}), compared with ${overallRankStr} in ${overallMeta.shortLabelEn} (${overallAnchor.snapshot.year}).`,
      explanationZh: `${majorMeta.shortLabelZh}将该校${subjectNameZh}排在 ${majorRankStr}（${bestMajor.major.year}），而 ${overallMeta.shortLabelZh}综合排名为 ${overallRankStr}（${overallAnchor.snapshot.year}）。`,
      methodologyCueEn: `${overallMeta.shortLabelEn} reflects institution-wide outcomes and reputation across all disciplines, whereas ${majorMeta.shortLabelEn} focuses specifically on ${subjectName} (${majorMeta.scopeEn}).`,
      methodologyCueZh: `${overallMeta.shortLabelZh}反映全校跨学科整体指标与声誉，而${majorMeta.shortLabelZh}聚焦于${subjectNameZh}专业本身（${majorMeta.scopeZh}）。`,
      citations: [
        buildOverallCitation(overallAnchor),
        buildMajorCitation(bestMajor.major, majorPct),
      ],
    };
  }

  return {
    type: 'OVERALL_VS_MAJOR',
    severity,
    headlineEn: `Higher overall institutional standing than ${subjectName} rank`,
    headlineZh: `综合排名高于${subjectNameZh}单科排名`,
    explanationEn: `${overallMeta.shortLabelEn} places the institution at ${overallRankStr} (${overallAnchor.snapshot.year}), whereas ${majorMeta.shortLabelEn} places ${subjectName} at ${majorRankStr} (${bestMajor.major.year}).`,
    explanationZh: `${overallMeta.shortLabelZh}综合排名为 ${overallRankStr}（${overallAnchor.snapshot.year}），而${majorMeta.shortLabelZh}在${subjectNameZh}方向排在 ${majorRankStr}（${bestMajor.major.year}）。`,
    methodologyCueEn: `Broad institutional prestige in ${overallMeta.shortLabelEn} can differ from standalone department rankings in ${majorMeta.shortLabelEn}, which weight ${majorMeta.scopeEn.toLowerCase()} metrics.`,
    methodologyCueZh: `${overallMeta.shortLabelZh}衡量整体学校声誉与资源，与${majorMeta.shortLabelZh}（${majorMeta.scopeZh}）侧重的单科规模或科研产出存在口径差异。`,
    citations: [
      buildOverallCitation(overallAnchor),
      buildMajorCitation(bestMajor.major, majorPct),
    ],
  };
}

function detectCrossSourceDivergence(
  overallList: NormalizedOverallSnapshot[]
): RankingDivergenceInsight | null {
  if (overallList.length < 2) {
    return null;
  }

  const withPercentiles = overallList.filter((item) => item.percentile != null);

  let highest: NormalizedOverallSnapshot | null = null;
  let lowest: NormalizedOverallSnapshot | null = null;
  let pctSpread: number | null = null;

  if (withPercentiles.length >= 2) {
    const sortedByPct = withPercentiles.toSorted(
      (a, b) => (b.percentile as number) - (a.percentile as number)
    );
    const candidateHigh = sortedByPct[0];
    const candidateLow = sortedByPct[sortedByPct.length - 1];
    const spread =
      Math.round(((candidateHigh.percentile as number) - (candidateLow.percentile as number)) * 10) /
      10;
    if (spread >= 20) {
      highest = candidateHigh;
      lowest = candidateLow;
      pctSpread = spread;
    }
  }

  if (!highest || !lowest) {
    const sortedByRank = overallList.toSorted((a, b) => a.rankInteger - b.rankInteger);
    const candidateHigh = sortedByRank[0];
    const candidateLow = sortedByRank[sortedByRank.length - 1];
    const rankGap = candidateLow.rankInteger - candidateHigh.rankInteger;
    const rankRatio = candidateLow.rankInteger / candidateHigh.rankInteger;

    if (rankGap >= 30 && rankRatio >= 2) {
      highest = candidateHigh;
      lowest = candidateLow;
    }
  }

  if (!highest || !lowest || highest.source === lowest.source) {
    return null;
  }

  const rankGap = lowest.rankInteger - highest.rankInteger;
  const rankRatio = lowest.rankInteger / highest.rankInteger;
  const severity =
    (pctSpread != null && pctSpread >= 35) ||
    (pctSpread == null && rankGap >= 60 && rankRatio >= 3)
      ? 'HIGH'
      : 'MODERATE';

  const highMeta = RANKING_SOURCE_META[highest.source];
  const lowMeta = RANKING_SOURCE_META[lowest.source];
  const highRankStr = formatRankDisplay(highest.snapshot, 'en');
  const lowRankStr = formatRankDisplay(lowest.snapshot, 'en');

  return {
    type: 'CROSS_SOURCE',
    severity,
    headlineEn: `Notable gap between ${highMeta.shortLabelEn} and ${lowMeta.shortLabelEn}`,
    headlineZh: `${highMeta.shortLabelZh} 与 ${lowMeta.shortLabelZh} 排名分歧较大`,
    explanationEn: `Ranked ${highRankStr} in ${highMeta.shortLabelEn} (${highest.snapshot.year}) versus ${lowRankStr} in ${lowMeta.shortLabelEn} (${lowest.snapshot.year}).`,
    explanationZh: `在 ${highMeta.shortLabelZh}（${highest.snapshot.year}）位列 ${highRankStr}，而在 ${lowMeta.shortLabelZh}（${lowest.snapshot.year}）位列 ${lowRankStr}。`,
    methodologyCueEn: `${highMeta.shortLabelEn}: ${highMeta.methodologySummaryEn} ${lowMeta.shortLabelEn}: ${lowMeta.methodologySummaryEn}`,
    methodologyCueZh: `${highMeta.shortLabelZh}：${highMeta.methodologySummaryZh} ${lowMeta.shortLabelZh}：${lowMeta.methodologySummaryZh}`,
    citations: [buildOverallCitation(highest), buildOverallCitation(lowest)],
  };
}

export function detectRankingDivergences(
  input: DetectRankingDivergencesInput
): RankingDivergenceInsight[] {
  const overallList = selectLatestOrdinalOverallSnapshots(input.overallSnapshots);
  const insights: RankingDivergenceInsight[] = [];

  const overallVsMajor = detectOverallVsMajorDivergence(
    overallList,
    input.majorRankings,
    input.targetCip
  );
  if (overallVsMajor) {
    insights.push(overallVsMajor);
  }

  const crossSource = detectCrossSourceDivergence(overallList);
  if (crossSource) {
    insights.push(crossSource);
  }

  return insights;
}

function compareMajorRankingItems(
  source: SubjectRankingSource,
  a: MajorRankingItem,
  b: MajorRankingItem
): number {
  if (source === 'CSRANKINGS') {
    const aOverall = a.category === 'OVERALL' ? 0 : 1;
    const bOverall = b.category === 'OVERALL' ? 0 : 1;
    if (aOverall !== bOverall) return aOverall - bOverall;
  }

  const rankA = a.rankInteger ?? Number.POSITIVE_INFINITY;
  const rankB = b.rankInteger ?? Number.POSITIVE_INFINITY;
  if (rankA !== rankB) return rankA - rankB;

  if (source !== 'CSRANKINGS') {
    const aOverall = a.category === 'OVERALL' ? 0 : 1;
    const bOverall = b.category === 'OVERALL' ? 0 : 1;
    if (aOverall !== bOverall) return aOverall - bOverall;
  }

  return a.sourceSubjectName.localeCompare(b.sourceSubjectName);
}

/**
 * Group subject/major rankings by authoritative source in canonical order,
 * sorting entries cleanly within each source without mutating the input array.
 */
export function groupMajorRankingsBySource(
  majorRankings: readonly MajorRankingItem[]
): SubjectRankingSourceGroup[] {
  if (majorRankings.length === 0) return [];

  const buckets = new Map<SubjectRankingSource, MajorRankingItem[]>();
  for (const item of majorRankings) {
    const bucket = buckets.get(item.source);
    if (bucket) {
      bucket.push(item);
    } else {
      buckets.set(item.source, [item]);
    }
  }

  const orderedSources: SubjectRankingSource[] = [...SUBJECT_RANKING_SOURCE_ORDER];
  for (const source of buckets.keys()) {
    if (!orderedSources.includes(source)) {
      orderedSources.push(source);
    }
  }

  const groups: SubjectRankingSourceGroup[] = [];
  for (const source of orderedSources) {
    const items = buckets.get(source);
    if (!items || items.length === 0) continue;
    groups.push({
      source,
      items: items.toSorted((a, b) => compareMajorRankingItems(source, a, b)),
    });
  }
  return groups;
}
