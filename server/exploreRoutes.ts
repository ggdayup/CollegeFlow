/**
 * @intent: Explore API routes (/api/explore/*) serving US undergrad IPEDS filters, search, detail, compare, conversational discovery, and PRD-313 live-DB split aggregation (PRD-011, PRD-309, PRD-312, PRD-313).
 * @adr-decision: [ADR-005] Authoritative IPEDS/CDS PostgreSQL catalog backs all explore, detail, compare, and chat preview endpoints.
 * @hard-gate: Share `buildExploreWhereClause` across `/universities`, `previewCriteriaMatches`, and `computeGuidedSplitStats` so chat preview & guided split pill counts match `/explore` 1:1 with zero drift; never fabricate missing admissions/cost/program stats.
 * @taste-rule: Keep technical provenance in admin surfaces and show plain-language official source attribution in public UI.
 */
import crypto from 'node:crypto';
import express from 'express';
import type pg from 'pg';
import type { PrismaClient } from '@prisma/client';
import type {
  AdmissionTier,
  AiShortlistDraftRequest,
  AidPerspective,
  CdsHighlight,
  ControlType,
  CreateSharedShortlistRequest,
  CreateSharedShortlistResponse,
  DegreeScope,
  DiscoveryChatRequest,
  DiscoveryPillActionPayload,
  DiscoveryPillKind,
  DiscoveryPreviewResponse,
  DiscoverySampleSchool,
  ExploreCompareItem,
  ExploreCoaDistribution,
  ExploreCoaHistogramBin,
  ExploreDataProvenanceSummary,
  ExploreFilterCoaOption,
  ExploreFiltersResponse,
  ExploreLiveFacets,
  ExploreMajorRankingSourceSummary,
  ExploreMultiSortField,
  ExploreMultiSortRule,
  ExplorePrincetonTopicOption,
  ExploreProgramItem,
  ExploreRankingSourceSummary,
  ExploreUniversityDetail,
  ExploreUniversityFinancialAidSources,
  ExploreUniversityItem,
  ExtractedExploreCriteria,
  FamilyCommentEntry,
  FamilyReactionEntry,
  FamilyReactionKind,
  GuidedSplitAxis,
  InstitutionRankingSource,
  MajorRankingItem,
  PrincetonReviewBadge,
  RankingSnapshot,
  SharedShortlistFeedback,
  SharedShortlistHydratedItem,
  SharedShortlistInputItem,
  SharedShortlistResponse,
  StudentBackground,
  SubjectRankingSource,
  SubmitSharedShortlistFeedbackRequest,
  TieringSensitivity,
  UniversityRankingsSummary,
  UsCensusRegion,
} from '../src/types/explore.ts';
import { CIP_2DIGIT_DICTIONARY, getCip2Label } from '../src/utils/cipDictionary.ts';
import { normalizeSearchQueryToSimplified } from '../src/utils/chineseLocalization.ts';
import { formatIpedsLabel } from '../src/utils/exploreDisplay.ts';
import { parseSortByParam, REGION_TO_STATES } from '../src/utils/exploreFacets.ts';
import { detectRankingDivergences, getPrincetonTopicLabel } from '../src/utils/rankingEngine.ts';
import { evaluateBudgetFit, evaluateUniversityTier } from '../src/utils/tieringEngine.ts';
import {
  handleDiscoveryChat,
  sanitizeCriteria,
  type ExploreCatalogProvenanceContext,
  type HydratedVisibleSchool,
} from './exploreChat.ts';
import {
  ExploreQuotaExceededError,
  ExploreQuotaManager,
  resolveQuotaActorFromUser,
  sanitizeDiscoveryMessages,
} from './exploreQuota.ts';
import { buildAiShortlistDraft } from './exploreCopilotDraft.ts';
import { ALL_GUIDED_SPLIT_AXES, type GuidedSplitStats } from './exploreGuidedTree.ts';
import {
  exploreCatalogRateLimiter,
  exploreChatRateLimiter,
  exploreLlmLimiter,
  exploreQuotaManager as defaultExploreQuotaManager,
  exploreWriteRateLimiter,
  getClientRateLimitKey,
  getSecurityRedis,
  LlmQueueError,
  requireAltcha,
} from './security.ts';

export function escapeIlike(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

interface ProfileDbRow {
  universityId: string;
  unitId: string | null;
  countryCode: string;
  nameEn: string;
  nameZh: string | null;
  city: string | null;
  state: string | null;
  controlType: string;
  rankingUsNews: number | null;
  rankingUsNewsCategory: string | null;
  rankingQs: number | null;
  rankingThe: number | null;
  rankingWsj: number | null;
  rankingNiche: number | null;
  nicheGrade: string | null;
  nicheGradeOrder: number | null;
  rankingsSummary: UniversityRankingsSummary | null;
  princetonReviewBadges: PrincetonReviewBadge[] | null;
  princetonTopicKeys: string[] | null;
  applicants: number | null;
  admitted: number | null;
  enrolled: number | null;
  acceptanceRate: number | null;
  satReading25: number | null;
  satReading75: number | null;
  satMath25: number | null;
  satMath75: number | null;
  satTotal25: number | null;
  satTotal75: number | null;
  actComposite25: number | null;
  actComposite75: number | null;
  tuitionInState: number | null;
  tuitionOutOfState: number | null;
  roomAndBoard: number | null;
  otherExpenses: number | null;
  estimatedOutOfStateCoa: number | null;
  avgNetPrice: number | null;
  avgInstitutionalGrant: number | null;
  pctReceivingGrant: number | null;
  avgNeedBasedGrant: number | null;
  avgFinancialAidPackage: number | null;
  pctNeedMet: number | null;
  offersMeritAid: boolean | null;
  avgMeritAward: number | null;
  intlNeedAidAvailable: boolean | null;
  intlMeritAidAvailable: boolean | null;
  intlAidNotAvailable: boolean | null;
  intlAvgAward: number | null;
  intlAidRecipients: number | null;
  domesticNeedBlind: boolean | null;
  intlNeedBlind: boolean | null;
  meetsFullNeed: boolean | null;
  noLoanPolicy: boolean | null;
  aidDataSources: ExploreUniversityFinancialAidSources | null;
  gradRate6yr: number | null;
  retentionRate: number | null;
  undergradEnrollment: number | null;
  bachelorMajorCount: number;
  topCipFamilies: string[] | null;
  hasCdsData: boolean;
  sourceRelease: string;
  verificationIds: Record<string, string> | null;
}

const UNIVERSITY_SEARCH_ALIASES: Record<string, string[]> = {
  mit: ['Massachusetts Institute of Technology'],
  cmu: ['Carnegie Mellon University'],
  umich: ['University of Michigan-Ann Arbor'],
  ucla: ['University of California-Los Angeles'],
  ucb: ['University of California-Berkeley'],
  berkeley: ['University of California-Berkeley'],
  ucsd: ['University of California-San Diego'],
  ucd: ['University of California-Davis'],
  uci: ['University of California-Irvine'],
  ucsb: ['University of California-Santa Barbara'],
  nyu: ['New York University'],
  uiuc: ['University of Illinois at Urbana-Champaign', 'University of Illinois Urbana-Champaign'],
  upenn: ['University of Pennsylvania'],
  penn: ['University of Pennsylvania'],
  jhu: ['Johns Hopkins University'],
  caltech: ['California Institute of Technology'],
  gatech: ['Georgia Institute of Technology-Main Campus'],
  gt: ['Georgia Institute of Technology-Main Campus'],
  'ut austin': ['University of Texas at Austin'],
  utaustin: ['University of Texas at Austin'],
  unc: ['University of North Carolina at Chapel Hill'],
  uva: ['University of Virginia-Main Campus'],
  usc: ['University of Southern California'],
  uw: ['University of Washington-Seattle Campus'],
  osu: ['The Ohio State University-Main Campus'],
  psu: ['Pennsylvania State University-Main Campus'],
  wustl: ['Washington University in St Louis'],
  washu: ['Washington University in St Louis'],
  uchicago: ['University of Chicago'],
  umass: ['University of Massachusetts-Amherst'],
  umd: ['University of Maryland-College Park'],
  bu: ['Boston University'],
  bc: ['Boston College'],
  neu: ['Northeastern University'],
  rutgers: ['Rutgers University-New Brunswick'],
  'cu boulder': ['University of Colorado Boulder'],
};

const UNIT_ID_TO_CDS_CODE: Record<string, string> = {
  '186131': '01_princeton_fusion',
  '166027': '03_harvard',
  '243744': '04_stanford',
  '130794': '05_yale',
  '182670': '18_dartmouth',
  '152080': '20_notredame',
};

const CDS_HIGHLIGHT_META: ReadonlyArray<{
  path: string;
  section: string;
  labelEn: string;
  labelZh: string;
}> = [
  {
    path: 'C_Admissions.c12_average_gpa.average_high_school_gpa',
    section: 'C_Admissions',
    labelEn: 'Average High School GPA',
    labelZh: '录取新生平均高中 GPA',
  },
  {
    path: 'C_Admissions.c11_gpa_distribution.4_0.submitted_scores',
    section: 'C_Admissions',
    labelEn: 'Share with 4.0 GPA',
    labelZh: '4.0 GPA 占比',
  },
  {
    path: 'C_Admissions.c21_early_decision.offered',
    section: 'C_Admissions',
    labelEn: 'Early Decision Offered',
    labelZh: '是否提供 ED 早申',
  },
  {
    path: 'C_Admissions.c22_early_action.offered',
    section: 'C_Admissions',
    labelEn: 'Early Action Offered',
    labelZh: '是否提供 EA/REA 早申',
  },
  {
    path: 'C_Admissions.c22_early_action.closing_date',
    section: 'C_Admissions',
    labelEn: 'Early Action Deadline',
    labelZh: '早申截止日期',
  },
  {
    path: 'C_Admissions.c22_early_action.notification_date',
    section: 'C_Admissions',
    labelEn: 'Early Action Notification',
    labelZh: '早申放榜日期',
  },
  {
    path: 'C_Admissions.c9_test_scores.sat_ebrw.50th_percentile',
    section: 'C_Admissions',
    labelEn: 'SAT Reading Median (50th)',
    labelZh: 'SAT 阅读中位数 (50%)',
  },
  {
    path: 'C_Admissions.c9_test_scores.sat_math.50th_percentile',
    section: 'C_Admissions',
    labelEn: 'SAT Math Median (50th)',
    labelZh: 'SAT 数学中位数 (50%)',
  },
  {
    path: 'I_Faculty.i2_student_to_faculty_ratio.ratio',
    section: 'I_Faculty',
    labelEn: 'Student-to-Faculty Ratio',
    labelZh: '师生比',
  },
];

const SORT_SQL: Record<string, string> = {
  default:
    'p."rankingUsNews" ASC NULLS LAST, p."undergradEnrollment" DESC NULLS LAST, p."applicants" DESC NULLS LAST, p."nameEn" ASC',
  usnews_asc: 'p."rankingUsNews" ASC NULLS LAST, p."nameEn" ASC',
  qs_asc: 'p."rankingQs" ASC NULLS LAST, p."nameEn" ASC',
  the_asc: 'p."rankingThe" ASC NULLS LAST, p."nameEn" ASC',
  wsj_asc: 'p."rankingWsj" ASC NULLS LAST, p."nameEn" ASC',
  niche_asc: 'p."rankingNiche" ASC NULLS LAST, p."nameEn" ASC',
  niche_grade_asc: 'p."nicheGradeOrder" ASC NULLS LAST, p."rankingNiche" ASC NULLS LAST, p."nameEn" ASC',
  accept_asc: 'p."acceptanceRate" ASC NULLS LAST, p."rankingUsNews" ASC NULLS LAST, p."nameEn" ASC',
  accept_desc: 'p."acceptanceRate" DESC NULLS LAST, p."nameEn" ASC',
  coa_asc: 'p."estimatedOutOfStateCoa" ASC NULLS LAST, p."nameEn" ASC',
  coa_desc: 'p."estimatedOutOfStateCoa" DESC NULLS LAST, p."nameEn" ASC',
  grad_desc: 'p."gradRate6yr" DESC NULLS LAST, p."rankingUsNews" ASC NULLS LAST, p."nameEn" ASC',
  enrollment_desc: 'p."undergradEnrollment" DESC NULLS LAST, p."nameEn" ASC',
  net_price_asc: 'p."avgNetPrice" ASC NULLS LAST, p."nameEn" ASC',
  avg_grant_desc: 'COALESCE(p."avgNeedBasedGrant", p."avgInstitutionalGrant") DESC NULLS LAST, p."nameEn" ASC',
  avg_intl_award_desc: 'p."intlAvgAward" DESC NULLS LAST, p."nameEn" ASC',
  avg_merit_award_desc: 'p."avgMeritAward" DESC NULLS LAST, p."nameEn" ASC',
  pct_need_met_desc: 'p."pctNeedMet" DESC NULLS LAST, p."nameEn" ASC',
};

const VALID_MAJOR_RANKING_SOURCES = new Set<SubjectRankingSource>([
  'USN_UNDERGRAD',
  'QS_SUBJECT',
  'CSRANKINGS',
  'NICHE_MAJOR',
]);

interface MajorRankingDbRow {
  universityId: string;
  source: string;
  category: string;
  sourceSubjectName: string;
  degreeScope: string;
  cip2: string | null;
  standardMajorId: string | null;
  rankInteger: number;
  rankUpper: number | null;
  rankDisplay: string | null;
  tieCount: number;
  totalRanked: number | null;
  year: number;
  snapshotDate: Date | string | null;
  verificationId: string;
}

interface LineageDbRow {
  universityId: string;
  source: string;
  category: string;
  year: number;
  rankInteger: number;
  rankUpper: number | null;
  rankDisplay: string | null;
  letterGrade: string | null;
  score: number | null;
  totalRanked: number | null;
  tieCount: number;
  reviewCount: number | null;
  isGlobal: boolean;
  verificationId: string | null;
  metadataJson: Record<string, unknown> | null;
}

function mapMajorRankingRow(row: MajorRankingDbRow): MajorRankingItem {
  const snapshotDate =
    row.snapshotDate instanceof Date
      ? row.snapshotDate.toISOString().slice(0, 10)
      : typeof row.snapshotDate === 'string'
        ? row.snapshotDate
        : null;
  return {
    source: row.source as SubjectRankingSource,
    category: row.category,
    sourceSubjectName: row.sourceSubjectName,
    degreeScope: row.degreeScope as DegreeScope,
    cip2: row.cip2,
    standardMajorId: row.standardMajorId,
    rankInteger: row.rankInteger,
    rankUpper: row.rankUpper,
    rankDisplay: row.rankDisplay,
    tieCount: row.tieCount,
    totalRanked: row.totalRanked,
    year: row.year,
    snapshotDate,
    verificationId: row.verificationId,
  };
}

function mapLineageRow(row: LineageDbRow): RankingSnapshot {
  return {
    source: row.source as InstitutionRankingSource,
    category: row.category,
    year: row.year,
    rankInteger: row.rankInteger,
    rankUpper: row.rankUpper,
    rankDisplay: row.rankDisplay,
    letterGrade: row.letterGrade,
    score: row.score,
    totalRanked: row.totalRanked,
    tieCount: row.tieCount,
    reviewCount: row.reviewCount,
    isGlobal: row.isGlobal,
    verificationId: row.verificationId,
    metadataJson: row.metadataJson,
  };
}

function parseOptionalNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function parseSensitivity(raw: unknown): TieringSensitivity | undefined {
  if (raw === 'CONSERVATIVE' || raw === 'BALANCED' || raw === 'AGGRESSIVE') {
    return raw;
  }
  return undefined;
}

function parseBackgroundFromQuery(query: express.Request['query']): StudentBackground | null {
  const sat = parseOptionalNumber(query.sat);
  const act = parseOptionalNumber(query.act);
  const annualBudgetUsd = parseOptionalNumber(query.annualBudgetUsd);
  const sensitivity = parseSensitivity(query.sensitivity);
  if (sat === null && act === null && annualBudgetUsd === null) {
    return null;
  }
  return { sat, act, annualBudgetUsd, sensitivity };
}

function parseJsonSafe(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseManualTier(raw: unknown): Exclude<AdmissionTier, 'UNRATED'> | null {
  if (raw === 'REACH' || raw === 'TARGET' || raw === 'SAFETY') {
    return raw;
  }
  return null;
}

function sanitizeShortlistBackground(raw: unknown): StudentBackground | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const rawSat = parseOptionalNumber(record.sat);
  const rawAct = parseOptionalNumber(record.act);
  const rawBudget = parseOptionalNumber(record.annualBudgetUsd);

  const sat = rawSat !== null && rawSat >= 400 && rawSat <= 1600 ? Math.round(rawSat) : null;
  const act = rawAct !== null && rawAct >= 1 && rawAct <= 36 ? Math.round(rawAct) : null;
  const annualBudgetUsd =
    rawBudget !== null && rawBudget >= 1000 && rawBudget <= 500000 ? Math.round(rawBudget) : null;
  const sensitivity = parseSensitivity(record.sensitivity);

  if (sat === null && act === null && annualBudgetUsd === null) {
    return null;
  }
  return {
    sat,
    act,
    annualBudgetUsd,
    ...(sensitivity ? { sensitivity } : {}),
  };
}

function sanitizeShortlistItems(raw: unknown): SharedShortlistInputItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const sanitized: SharedShortlistInputItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const universityId = typeof record.universityId === 'string' ? record.universityId.trim() : '';
    if (!universityId || seen.has(universityId)) continue;
    seen.add(universityId);

    const item: SharedShortlistInputItem = {
      universityId,
      manualTier: parseManualTier(record.manualTier),
      note: typeof record.note === 'string' ? record.note.trim().slice(0, 300) : '',
    };
    if (typeof record.addedAt === 'string' && record.addedAt.trim().length > 0) {
      item.addedAt = record.addedAt.trim().slice(0, 64);
    }
    sanitized.push(item);
    if (sanitized.length >= 15) break;
  }
  return sanitized;
}

function buildShortlistBalance(
  items: SharedShortlistHydratedItem[],
  bg: StudentBackground | null
): {
  tierSummary: Record<AdmissionTier, number> & { total: number };
  balanceHintsZh: string[];
  balanceHintsEn: string[];
} {
  const tierSummary: Record<AdmissionTier, number> & { total: number } = {
    REACH: 0,
    TARGET: 0,
    SAFETY: 0,
    UNRATED: 0,
    total: items.length,
  };
  for (const item of items) {
    tierSummary[item.effectiveTier] += 1;
  }

  const balanceHintsZh: string[] = [];
  const balanceHintsEn: string[] = [];

  if (tierSummary.total >= 3 && tierSummary.UNRATED === tierSummary.total) {
    balanceHintsZh.push(
      '当前选校清单尚未附带 SAT/ACT 成绩或手动梯度标签，建议补充成绩或手动标记冲刺/匹配/保底梯度，以便评估整体梯队平衡。'
    );
    balanceHintsEn.push(
      'No SAT/ACT scores or manual tier labels are attached yet; add scores or manual Reach/Target/Safety tiers to evaluate list balance.'
    );
  }

  if (tierSummary.total >= 3 && tierSummary.SAFETY === 0 && tierSummary.UNRATED < tierSummary.total) {
    balanceHintsZh.push(
      '当前清单包含 0 所保底校（Safety），建议补充 1–2 所录取把握较高的保底院校作为申请锚点。'
    );
    balanceHintsEn.push(
      'This list currently has 0 Safety schools; consider adding 1–2 anchor options with stronger admission probability.'
    );
  }

  if (
    tierSummary.total >= 3 &&
    tierSummary.TARGET === 0 &&
    tierSummary.REACH > 0 &&
    tierSummary.SAFETY > 0
  ) {
    balanceHintsZh.push(
      '清单中有冲刺校和保底校，但缺少匹配校（Target），建议补充 1–2 所匹配院校衔接整体梯队。'
    );
    balanceHintsEn.push(
      'This list has Reach and Safety schools but 0 Target schools; consider adding 1–2 Target options to bridge the middle tier.'
    );
  }

  if (bg?.annualBudgetUsd) {
    const overCount = items.filter((item) => item.budgetAssessment?.fit === 'OVER').length;
    if (overCount > 0) {
      const budgetFormatted = `$${bg.annualBudgetUsd.toLocaleString('en-US')}`;
      balanceHintsZh.push(
        `清单中有 ${overCount} 所学校的预估州外总费用（COA）超出家庭年度预算（${budgetFormatted}），建议结合奖助学金政策或替代公校进行讨论。`
      );
      balanceHintsEn.push(
        `${overCount} ${overCount === 1 ? 'school exceeds' : 'schools exceed'} the annual family budget (${budgetFormatted}) based on estimated out-of-state COA; review aid policies or lower-cost alternatives.`
      );
    }
  }

  return { tierSummary, balanceHintsZh, balanceHintsEn };
}

export function extractReleaseYears(sourceRelease: string): string[] {
  const matches = sourceRelease.match(/(?<!\d)(\d{4}-\d{2})(?!\d)/g) ?? [];
  return Array.from(new Set(matches)).sort((a, b) => a.localeCompare(b));
}

export function deriveAcademicYearLabel(sourceRelease: string): string {
  const years = extractReleaseYears(sourceRelease);
  if (years.length > 0) {
    return years.join(' / ');
  }
  return sourceRelease.trim();
}

function splitAndSortReleaseKeys(sourceReleases: string[]): string[] {
  const distinct = new Set<string>();
  for (const raw of sourceReleases) {
    for (const part of raw.split('+')) {
      const trimmed = part.trim();
      if (trimmed) distinct.add(trimmed);
    }
  }
  return Array.from(distinct).sort((a, b) => {
    const yearA = extractReleaseYears(a).slice(-1)[0] ?? '';
    const yearB = extractReleaseYears(b).slice(-1)[0] ?? '';
    if (yearA !== yearB) return yearB.localeCompare(yearA);
    return a.localeCompare(b);
  });
}

function mapProfileRow(
  row: ProfileDbRow,
  bg?: StudentBackground | null,
  matchedMajorRanking?: MajorRankingItem | null
): ExploreUniversityItem {
  const rankingsSummary =
    row.rankingsSummary && typeof row.rankingsSummary === 'object'
      ? (row.rankingsSummary as UniversityRankingsSummary)
      : null;
  const princetonReviewBadges = Array.isArray(row.princetonReviewBadges)
    ? (row.princetonReviewBadges as PrincetonReviewBadge[])
    : [];
  const aidDataSources =
    row.aidDataSources && typeof row.aidDataSources === 'object'
      ? (row.aidDataSources as ExploreUniversityFinancialAidSources)
      : null;

  const item: ExploreUniversityItem = {
    universityId: row.universityId,
    unitId: row.unitId,
    countryCode: row.countryCode,
    nameEn: row.nameEn,
    nameZh: row.nameZh,
    city: row.city,
    state: row.state,
    controlType: (row.controlType === 'PUBLIC' ? 'PUBLIC' : 'PRIVATE_NONPROFIT') as ControlType,
    rankingUsNews: row.rankingUsNews,
    rankingUsNewsCategory: row.rankingUsNewsCategory,
    rankingQs: row.rankingQs,
    rankingThe: row.rankingThe,
    rankingWsj: row.rankingWsj,
    rankingNiche: row.rankingNiche,
    nicheGrade: row.nicheGrade,
    rankingsSummary,
    princetonReviewBadges,
    ...(matchedMajorRanking !== undefined ? { matchedMajorRanking } : {}),
    admissions: {
      acceptanceRate: row.acceptanceRate,
      applicants: row.applicants,
      admitted: row.admitted,
      enrolled: row.enrolled,
      satTotal25: row.satTotal25,
      satTotal75: row.satTotal75,
      satReading25: row.satReading25,
      satReading75: row.satReading75,
      satMath25: row.satMath25,
      satMath75: row.satMath75,
      actComposite25: row.actComposite25,
      actComposite75: row.actComposite75,
    },
    cost: {
      tuitionInState: row.tuitionInState,
      tuitionOutOfState: row.tuitionOutOfState,
      roomAndBoard: row.roomAndBoard,
      otherExpenses: row.otherExpenses,
      estimatedOutOfStateCoa: row.estimatedOutOfStateCoa,
    },
    financialAid: {
      avgNetPrice: row.avgNetPrice ?? null,
      avgInstitutionalGrant: row.avgInstitutionalGrant ?? null,
      pctReceivingGrant: row.pctReceivingGrant ?? null,
      avgNeedBasedGrant: row.avgNeedBasedGrant ?? null,
      avgFinancialAidPackage: row.avgFinancialAidPackage ?? null,
      pctNeedMet: row.pctNeedMet ?? null,
      offersMeritAid: row.offersMeritAid ?? null,
      avgMeritAward: row.avgMeritAward ?? null,
      intlNeedAidAvailable: row.intlNeedAidAvailable ?? null,
      intlMeritAidAvailable: row.intlMeritAidAvailable ?? null,
      intlAidNotAvailable: row.intlAidNotAvailable ?? null,
      intlAvgAward: row.intlAvgAward ?? null,
      intlAidRecipients: row.intlAidRecipients ?? null,
      domesticNeedBlind: row.domesticNeedBlind ?? null,
      intlNeedBlind: row.intlNeedBlind ?? null,
      meetsFullNeed: row.meetsFullNeed ?? null,
      noLoanPolicy: row.noLoanPolicy ?? null,
      aidDataSources,
    },
    outcomes: {
      gradRate6yr: row.gradRate6yr,
      retentionRate: row.retentionRate,
      undergradEnrollment: row.undergradEnrollment,
    },
    academics: {
      bachelorMajorCount: row.bachelorMajorCount,
      topCipFamilies: row.topCipFamilies ?? [],
    },
    provenance: {
      sourceSystem: 'IPEDS',
      academicYear: deriveAcademicYearLabel(row.sourceRelease),
      releaseKey: row.sourceRelease,
      hasCdsData: row.hasCdsData,
      verificationIds: row.verificationIds ?? {},
    },
  };

  if (bg) {
    item.tierAssessment = evaluateUniversityTier(item, bg);
    item.budgetAssessment = evaluateBudgetFit(item, bg);
  }
  return item;
}

function resolveSearchAliases(rawQuery: string): string[] {
  const normalized = rawQuery.trim().toLowerCase();
  const matches = new Set<string>();
  if (Object.hasOwn(UNIVERSITY_SEARCH_ALIASES, normalized)) {
    for (const target of UNIVERSITY_SEARCH_ALIASES[normalized]) matches.add(target);
  }
  const compact = normalized.replace(/[^a-z0-9]/g, '');
  if (compact !== normalized && Object.hasOwn(UNIVERSITY_SEARCH_ALIASES, compact)) {
    for (const target of UNIVERSITY_SEARCH_ALIASES[compact]) matches.add(target);
  }
  return Array.from(matches);
}

function findMatchingCip2Codes(keyword: string): string[] {
  const q = keyword.trim().toLowerCase();
  const simplifiedQ = normalizeSearchQueryToSimplified(keyword.trim()).toLowerCase();
  return Object.values(CIP_2DIGIT_DICTIONARY)
    .filter(
      (entry) =>
        entry.nameEn.toLowerCase().includes(q) ||
        entry.nameZh.toLowerCase().includes(q) ||
        (simplifiedQ.length > 0 && entry.nameZh.toLowerCase().includes(simplifiedQ))
    )
    .map((entry) => entry.code);
}

function formatCdsValue(path: string, rawText: string | null, rawNumber: string | null): string | null {
  const cleaned = rawText ? rawText.replace(/^:\s*/, '').trim() : null;
  if (!cleaned && !rawNumber) return null;
  if (path.endsWith('.offered')) {
    if (cleaned === 'true' || rawNumber === '1.0') return 'Yes';
    if (cleaned === 'false' || rawNumber === '0.0') return 'No';
  }
  if (path.endsWith('.ratio') && cleaned && /^\d+(\.\d+)?$/.test(cleaned)) {
    return `${cleaned}:1`;
  }
  return cleaned ?? rawNumber;
}

const PROFILE_SELECT_COLS = `
  p."universityId", p."unitId", p."countryCode", p."nameEn", p."nameZh",
  p."city", p."state", p."controlType",
  p."rankingUsNews", p."rankingUsNewsCategory", p."rankingQs", p."rankingThe",
  p."rankingWsj", p."rankingNiche", p."nicheGrade", p."nicheGradeOrder",
  p."rankingsSummary", p."princetonReviewBadges", p."princetonTopicKeys",
  p."applicants", p."admitted", p."enrolled", p."acceptanceRate",
  p."satReading25", p."satReading75", p."satMath25", p."satMath75", p."satTotal25", p."satTotal75",
  p."actComposite25", p."actComposite75",
  p."tuitionInState", p."tuitionOutOfState", p."roomAndBoard", p."otherExpenses", p."estimatedOutOfStateCoa",
  p."avgNetPrice", p."avgInstitutionalGrant", p."pctReceivingGrant",
  p."avgNeedBasedGrant", p."avgFinancialAidPackage", p."pctNeedMet",
  p."offersMeritAid", p."avgMeritAward",
  p."intlNeedAidAvailable", p."intlMeritAidAvailable", p."intlAidNotAvailable",
  p."intlAvgAward", p."intlAidRecipients",
  p."domesticNeedBlind", p."intlNeedBlind", p."meetsFullNeed", p."noLoanPolicy",
  p."aidDataSources",
  p."gradRate6yr", p."retentionRate", p."undergradEnrollment",
  p."bachelorMajorCount", p."topCipFamilies", p."hasCdsData", p."sourceRelease", p."verificationIds"
`;

const RESOLVED_PROGRAM_TITLE_SQL = `COALESCE(
  NULLIF(m."nameEn", ''),
  CASE WHEN c."title" IS NOT NULL AND c."title" <> '' AND c."title" NOT LIKE 'CIP %' THEN c."title" END,
  pf."displayTitle"
)`;

export interface ExploreWhereFilters {
  country?: string;
  q?: string | null;
  state?: string | string[] | null;
  region?: string | string[] | null;
  control?: string | string[] | null;
  usnCategory?: string | string[] | null;
  cip?: string | null;
  minCoa?: number | null;
  maxCoa?: number | null;
  acceptMin?: number | null;
  acceptMax?: number | null;
  acceptTier?: string | string[] | null;
  satMin?: number | null;
  satMax?: number | null;
  actMin?: number | null;
  actMax?: number | null;
  size?: string | string[] | null;
  nicheGrade?: string | string[] | null;
  gradRateMin?: number | null;
  retentionMin?: number | null;
  rankMax?: number | null;
  rankColumn?: string | null;
  onlyRanked?: boolean | null;
  princetonTopic?: string | string[] | null;
  aidPerspective?: AidPerspective | null;
  aidPolicy?: string | string[] | null;
  meritAid?: boolean | null;
  minNetPrice?: number | null;
  maxNetPrice?: number | null;
  minAvgAid?: number | null;
}

const VALID_RANK_COLUMNS = new Set([
  'rankingUsNews',
  'rankingQs',
  'rankingThe',
  'rankingWsj',
  'rankingNiche',
]);

function resolveActiveRankColumn(
  sortKey?: string | null,
  sortByRules?: readonly ExploreMultiSortRule[]
): string {
  if (sortByRules && sortByRules.length > 0) {
    for (const rule of sortByRules) {
      switch (rule.field) {
        case 'usnews':
          return 'rankingUsNews';
        case 'qs':
          return 'rankingQs';
        case 'the':
          return 'rankingThe';
        case 'wsj':
          return 'rankingWsj';
        case 'niche':
        case 'nicheGrade':
          return 'rankingNiche';
      }
    }
  }
  switch (sortKey) {
    case 'qs_asc':
      return 'rankingQs';
    case 'the_asc':
      return 'rankingThe';
    case 'wsj_asc':
      return 'rankingWsj';
    case 'niche_asc':
    case 'niche_grade_asc':
      return 'rankingNiche';
    default:
      return 'rankingUsNews';
  }
}

const MULTI_SORT_SQL_COL: Readonly<Record<Exclude<ExploreMultiSortField, 'majorRank'>, string>> = {
  usnews: 'p."rankingUsNews"',
  qs: 'p."rankingQs"',
  the: 'p."rankingThe"',
  wsj: 'p."rankingWsj"',
  niche: 'p."rankingNiche"',
  nicheGrade: 'p."nicheGradeOrder"',
  coa: 'p."estimatedOutOfStateCoa"',
  acceptanceRate: 'p."acceptanceRate"',
  sat: 'COALESCE(p."satTotal75", p."satTotal25")',
  act: 'COALESCE(p."actComposite75", p."actComposite25")',
  gradRate6yr: 'p."gradRate6yr"',
  retentionRate: 'p."retentionRate"',
  enrollment: 'p."undergradEnrollment"',
  netPrice: 'p."avgNetPrice"',
  avgGrant: 'COALESCE(p."avgNeedBasedGrant", p."avgInstitutionalGrant")',
  avgIntlAward: 'p."intlAvgAward"',
  avgMeritAward: 'p."avgMeritAward"',
  pctNeedMet: 'p."pctNeedMet"',
};

function buildMultiSortOrderBySql(
  rules: readonly ExploreMultiSortRule[],
  hasMajorJoin: boolean
): string | null {
  const clauses: string[] = [];
  for (const rule of rules) {
    const dirSql = rule.dir === 'desc' ? 'DESC' : 'ASC';
    if (rule.field === 'majorRank') {
      if (hasMajorJoin) {
        clauses.push(`mr."rankInteger" ${dirSql} NULLS LAST`);
      }
      continue;
    }
    const expr = Object.hasOwn(MULTI_SORT_SQL_COL, rule.field)
      ? MULTI_SORT_SQL_COL[rule.field]
      : undefined;
    if (!expr) continue;
    clauses.push(`${expr} ${dirSql} NULLS LAST`);
    if (rule.field === 'nicheGrade') {
      clauses.push('p."rankingNiche" ASC NULLS LAST');
    }
  }
  if (clauses.length === 0) return null;
  clauses.push('p."rankingUsNews" ASC NULLS LAST', 'p."nameEn" ASC');
  return clauses.join(', ');
}

function splitStringList(raw: string | string[] | null | undefined): string[] {
  if (Array.isArray(raw)) {
    return raw.flatMap((item) => String(item).split(',')).map((s) => s.trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

function createEmptyLiveFacets(): ExploreLiveFacets {
  return {
    control: { PUBLIC: 0, PRIVATE_NONPROFIT: 0 },
    usnCategory: { NATIONAL: 0, LIBERAL_ARTS: 0 },
    acceptTier: { ultra: 0, selective: 0, moderate: 0, accessible: 0 },
    size: { tiny: 0, small: 0, medium: 0, large: 0 },
    region: { NORTHEAST: 0, MIDWEST: 0, SOUTH: 0, WEST: 0 },
    states: {},
    nicheGrade: { 'A+': 0, A: 0, 'A-': 0, 'B+': 0 },
    gradRateMin: { '85': 0, '75': 0, '60': 0 },
    retentionMin: { '90': 0, '80': 0 },
    rankMax: { '20': 0, '50': 0, '100': 0 },
    coaMax: { '30000': 0, '45000': 0, '60000': 0, '75000': 0 },
    princetonTopics: {},
    aidPolicy: {
      intl_need_blind: 0,
      intl_need_aid: 0,
      intl_merit_aid: 0,
      dom_need_blind: 0,
      meets_full_need: 0,
      no_loan: 0,
    },
    meritAidCount: 0,
    aidCoverage: {
      netPriceCount: 0,
      cdsAidCount: 0,
      intlAidCount: 0,
      policyVerifiedCount: 0,
    },
  };
}

export interface ExploreWhereResult {
  whereSql: string;
  params: unknown[];
  emptyShortCircuit: boolean;
}

export async function buildExploreWhereClause(
  filters: ExploreWhereFilters,
  getCip2UnitMap: () => Promise<Map<string, string[]>>
): Promise<ExploreWhereResult> {
  const country =
    typeof filters.country === 'string' && filters.country.trim()
      ? filters.country.trim().toUpperCase()
      : 'US';
  const q = typeof filters.q === 'string' ? filters.q.trim().slice(0, 80) : '';
  const cipRaw = typeof filters.cip === 'string' ? filters.cip.trim().slice(0, 64) : '';

  const conditions: string[] = ['p."countryCode" = $1'];
  const params: unknown[] = [country];

  if (q) {
    const simplifiedQ = normalizeSearchQueryToSimplified(q);
    const aliases = Array.from(
      new Set([
        ...resolveSearchAliases(q),
        ...(simplifiedQ && simplifiedQ !== q ? resolveSearchAliases(simplifiedQ) : []),
      ])
    );
    const likeIdx = params.push(`%${escapeIlike(q)}%`);
    const orClauses = [
      `p."nameEn" ILIKE $${likeIdx} ESCAPE '\\'`,
      `p."nameZh" ILIKE $${likeIdx} ESCAPE '\\'`,
      `p."city" ILIKE $${likeIdx} ESCAPE '\\'`,
    ];
    if (simplifiedQ && simplifiedQ !== q) {
      const simplifiedIdx = params.push(`%${escapeIlike(simplifiedQ)}%`);
      orClauses.push(`p."nameZh" ILIKE $${simplifiedIdx} ESCAPE '\\'`);
    }
    if (/^[a-zA-Z]{2}$/.test(q)) {
      const stateIdx = params.push(q.toUpperCase());
      orClauses.push(`p."state" = $${stateIdx}`);
    }
    if (aliases.length > 0) {
      const aliasIdx = params.push(aliases);
      orClauses.push(`p."nameEn" = ANY($${aliasIdx}::text[])`);
    }
    conditions.push(`(${orClauses.join(' OR ')})`);
  }

  const states = splitStringList(filters.state)
    .map((s) => s.toUpperCase())
    .filter((s) => /^[A-Z]{2}$/.test(s));
  if (states.length > 0) {
    const idx = params.push(states);
    conditions.push(`p."state" = ANY($${idx}::text[])`);
  }

  const regions = splitStringList(filters.region)
    .map((r) => r.toUpperCase())
    .filter((r): r is UsCensusRegion => Object.hasOwn(REGION_TO_STATES, r));
  if (regions.length > 0) {
    const regionStates = Array.from(new Set(regions.flatMap((r) => REGION_TO_STATES[r])));
    const idx = params.push(regionStates);
    conditions.push(`p."state" = ANY($${idx}::text[])`);
  }

  const controls = splitStringList(filters.control)
    .map((c) => c.toUpperCase())
    .filter((c) => c === 'PUBLIC' || c === 'PRIVATE_NONPROFIT');
  if (controls.length > 0) {
    const idx = params.push(controls);
    conditions.push(`p."controlType" = ANY($${idx}::text[])`);
  }

  const usnCategories = splitStringList(filters.usnCategory)
    .map((c) => c.toUpperCase())
    .filter((c) => c === 'NATIONAL' || c === 'LIBERAL_ARTS');
  if (usnCategories.length > 0) {
    const idx = params.push(usnCategories);
    conditions.push(`p."rankingUsNewsCategory" = ANY($${idx}::text[])`);
  }

  if (cipRaw) {
    if (/^\d{2}$/.test(cipRaw)) {
      const cipMap = await getCip2UnitMap();
      const unitIds = cipMap.get(cipRaw) ?? [];
      if (unitIds.length === 0) {
        return { whereSql: 'FALSE', params: [], emptyShortCircuit: true };
      }
      const idx = params.push(unitIds);
      conditions.push(`p."unitId" = ANY($${idx}::text[])`);
    } else {
      const matchedCip2 = findMatchingCip2Codes(cipRaw);
      const simplifiedCip = normalizeSearchQueryToSimplified(cipRaw);
      const likeIdx = params.push(`%${escapeIlike(cipRaw)}%`);
      const simplifiedLikeClause =
        simplifiedCip && simplifiedCip !== cipRaw
          ? `OR m."nameZh" ILIKE $${params.push(`%${escapeIlike(simplifiedCip)}%`)} ESCAPE '\\'`
          : '';
      const subParts = [
        `EXISTS (
          SELECT 1 FROM "InstitutionProgramField" pf
          LEFT JOIN "CipCode" c ON c."code" = pf."cipCode"
          LEFT JOIN "Major" m ON m.id = pf."standardMajorId"
          WHERE pf."unitId" = p."unitId"
            AND pf."degreeLevel" = 'BACHELOR'
            AND pf."cipCode" <> '99'
            AND (
              pf."displayTitle" ILIKE $${likeIdx} ESCAPE '\\'
              OR (c."title" IS NOT NULL AND c."title" NOT LIKE 'CIP %' AND c."title" ILIKE $${likeIdx} ESCAPE '\\')
              OR m."nameEn" ILIKE $${likeIdx} ESCAPE '\\'
              OR m."nameZh" ILIKE $${likeIdx} ESCAPE '\\'
              ${simplifiedLikeClause}
            )
        )`,
      ];
      if (matchedCip2.length > 0) {
        const cipMap = await getCip2UnitMap();
        const unionUnits = Array.from(new Set(matchedCip2.flatMap((c) => cipMap.get(c) ?? [])));
        if (unionUnits.length > 0) {
          const unitArrIdx = params.push(unionUnits);
          subParts.push(`p."unitId" = ANY($${unitArrIdx}::text[])`);
        }
      }
      conditions.push(`(${subParts.join(' OR ')})`);
    }
  }

  if (typeof filters.minCoa === 'number' && Number.isFinite(filters.minCoa) && filters.minCoa > 0) {
    const idx = params.push(Math.round(filters.minCoa));
    conditions.push(`p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" >= $${idx}`);
  }

  if (typeof filters.maxCoa === 'number' && Number.isFinite(filters.maxCoa) && filters.maxCoa > 0) {
    const idx = params.push(Math.round(filters.maxCoa));
    conditions.push(`p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" <= $${idx}`);
  }

  const acceptTiers = splitStringList(filters.acceptTier).map((v) => v.toLowerCase());
  const acceptTierClauses: string[] = [];
  if (acceptTiers.includes('ultra')) {
    acceptTierClauses.push(`(p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" <= 0.15)`);
  }
  if (acceptTiers.includes('selective')) {
    acceptTierClauses.push(`(p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" > 0.15 AND p."acceptanceRate" <= 0.30)`);
  }
  if (acceptTiers.includes('moderate')) {
    acceptTierClauses.push(`(p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" > 0.30 AND p."acceptanceRate" <= 0.50)`);
  }
  if (acceptTiers.includes('accessible')) {
    acceptTierClauses.push(`(p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" > 0.50)`);
  }
  if (acceptTierClauses.length > 0) {
    conditions.push(`(${acceptTierClauses.join(' OR ')})`);
  }

  if (typeof filters.acceptMin === 'number' && Number.isFinite(filters.acceptMin)) {
    const normalized = filters.acceptMin > 1 ? filters.acceptMin / 100 : filters.acceptMin;
    const idx = params.push(normalized);
    conditions.push(`p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" >= $${idx}`);
  }

  if (typeof filters.acceptMax === 'number' && Number.isFinite(filters.acceptMax)) {
    const normalized = filters.acceptMax > 1 ? filters.acceptMax / 100 : filters.acceptMax;
    const idx = params.push(normalized);
    conditions.push(`p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" <= $${idx}`);
  }

  if (typeof filters.satMin === 'number' && Number.isFinite(filters.satMin)) {
    const idx = params.push(Math.round(filters.satMin));
    conditions.push(`p."satTotal75" IS NOT NULL AND p."satTotal75" >= $${idx}`);
  }

  if (typeof filters.satMax === 'number' && Number.isFinite(filters.satMax)) {
    const idx = params.push(Math.round(filters.satMax));
    conditions.push(`p."satTotal25" IS NOT NULL AND p."satTotal25" <= $${idx}`);
  }

  if (typeof filters.actMin === 'number' && Number.isFinite(filters.actMin)) {
    const idx = params.push(Math.round(filters.actMin));
    conditions.push(`p."actComposite75" IS NOT NULL AND p."actComposite75" >= $${idx}`);
  }

  if (typeof filters.actMax === 'number' && Number.isFinite(filters.actMax)) {
    const idx = params.push(Math.round(filters.actMax));
    conditions.push(`p."actComposite25" IS NOT NULL AND p."actComposite25" <= $${idx}`);
  }

  const sizeBuckets = splitStringList(filters.size).map((v) => v.toLowerCase());
  const sizeClauses: string[] = [];
  if (sizeBuckets.includes('tiny')) {
    sizeClauses.push(`(p."undergradEnrollment" IS NOT NULL AND p."undergradEnrollment" < 2000)`);
  }
  if (sizeBuckets.includes('small')) {
    sizeClauses.push(`(p."undergradEnrollment" IS NOT NULL AND p."undergradEnrollment" >= 2000 AND p."undergradEnrollment" < 5000)`);
  }
  if (sizeBuckets.includes('medium')) {
    sizeClauses.push(`(p."undergradEnrollment" IS NOT NULL AND p."undergradEnrollment" >= 5000 AND p."undergradEnrollment" < 15000)`);
  }
  if (sizeBuckets.includes('large')) {
    sizeClauses.push(`(p."undergradEnrollment" IS NOT NULL AND p."undergradEnrollment" >= 15000)`);
  }
  if (sizeClauses.length > 0) {
    conditions.push(`(${sizeClauses.join(' OR ')})`);
  }

  const nicheGrades = splitStringList(filters.nicheGrade)
    .map((g) => g.toUpperCase())
    .filter((g) => g === 'A+' || g === 'A' || g === 'A-' || g === 'B+');
  if (nicheGrades.length > 0) {
    const idx = params.push(nicheGrades);
    conditions.push(`p."nicheGrade" = ANY($${idx}::text[])`);
  }

  if (typeof filters.gradRateMin === 'number' && Number.isFinite(filters.gradRateMin) && filters.gradRateMin > 0) {
    const normalized = filters.gradRateMin > 1 ? filters.gradRateMin / 100 : filters.gradRateMin;
    const idx = params.push(normalized);
    conditions.push(`p."gradRate6yr" IS NOT NULL AND p."gradRate6yr" >= $${idx}`);
  }

  if (typeof filters.retentionMin === 'number' && Number.isFinite(filters.retentionMin) && filters.retentionMin > 0) {
    const normalized = filters.retentionMin > 1 ? filters.retentionMin / 100 : filters.retentionMin;
    const idx = params.push(normalized);
    conditions.push(`p."retentionRate" IS NOT NULL AND p."retentionRate" >= $${idx}`);
  }

  if (typeof filters.rankMax === 'number' && Number.isFinite(filters.rankMax) && filters.rankMax > 0) {
    const col =
      filters.rankColumn && VALID_RANK_COLUMNS.has(filters.rankColumn)
        ? filters.rankColumn
        : 'rankingUsNews';
    const idx = params.push(Math.round(filters.rankMax));
    conditions.push(`p."${col}" IS NOT NULL AND p."${col}" <= $${idx}`);
  }

  if (filters.onlyRanked === true) {
    conditions.push(`p."rankingUsNews" IS NOT NULL`);
  }

  const princetonTopics = splitStringList(filters.princetonTopic);
  if (princetonTopics.length > 0) {
    const idx = params.push(princetonTopics);
    conditions.push(`p."princetonTopicKeys" && $${idx}::text[]`);
  }

  const aidPolicies = splitStringList(filters.aidPolicy).map((v) => v.toLowerCase());
  const aidPolicyClauses: string[] = [];
  if (aidPolicies.includes('intl_need_blind')) {
    aidPolicyClauses.push(`p."intlNeedBlind" = true`);
  }
  if (aidPolicies.includes('intl_need_aid')) {
    aidPolicyClauses.push(`p."intlNeedAidAvailable" = true`);
  }
  if (aidPolicies.includes('intl_merit_aid')) {
    aidPolicyClauses.push(`p."intlMeritAidAvailable" = true`);
  }
  if (aidPolicies.includes('dom_need_blind')) {
    aidPolicyClauses.push(`p."domesticNeedBlind" = true`);
  }
  if (aidPolicies.includes('meets_full_need')) {
    aidPolicyClauses.push(`p."meetsFullNeed" = true`);
  }
  if (aidPolicies.includes('no_loan')) {
    aidPolicyClauses.push(`p."noLoanPolicy" = true`);
  }
  if (aidPolicyClauses.length > 0) {
    conditions.push(`(${aidPolicyClauses.join(' OR ')})`);
  }

  if (filters.meritAid === true) {
    conditions.push(`p."offersMeritAid" = true`);
  }

  if (
    typeof filters.minNetPrice === 'number' &&
    Number.isFinite(filters.minNetPrice) &&
    filters.minNetPrice > 0
  ) {
    const idx = params.push(Math.round(filters.minNetPrice));
    conditions.push(`p."avgNetPrice" IS NOT NULL AND p."avgNetPrice" >= $${idx}`);
  }

  if (
    typeof filters.maxNetPrice === 'number' &&
    Number.isFinite(filters.maxNetPrice) &&
    filters.maxNetPrice > 0
  ) {
    const idx = params.push(Math.round(filters.maxNetPrice));
    conditions.push(`p."avgNetPrice" IS NOT NULL AND p."avgNetPrice" <= $${idx}`);
  }

  if (
    typeof filters.minAvgAid === 'number' &&
    Number.isFinite(filters.minAvgAid) &&
    filters.minAvgAid > 0
  ) {
    const idx = params.push(Math.round(filters.minAvgAid));
    if (filters.aidPerspective === 'international') {
      conditions.push(`p."intlAvgAward" IS NOT NULL AND p."intlAvgAward" >= $${idx}`);
    } else {
      conditions.push(
        `COALESCE(p."avgNeedBasedGrant", p."avgInstitutionalGrant") IS NOT NULL AND COALESCE(p."avgNeedBasedGrant", p."avgInstitutionalGrant") >= $${idx}`
      );
    }
  }

  return {
    whereSql: conditions.join(' AND '),
    params,
    emptyShortCircuit: false,
  };
}

export type CoaRangeSummary = ExploreFiltersResponse['summary']['coaRange'];

export function buildDynamicCoaThresholds(range: CoaRangeSummary): number[] {
  const round5k = (v: number): number => Math.round(v / 5000) * 5000;
  const ceil5k = (v: number): number => Math.ceil(v / 5000) * 5000;

  const thresholds = new Set<number>();
  const addIfValid = (v: number) => {
    if (Number.isFinite(v) && v >= 10000) {
      thresholds.add(v);
    }
  };

  for (const raw of [range.p25, range.p50, range.p75, range.p90]) {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      addIfValid(round5k(raw));
    }
  }

  const maxCeiled =
    typeof range.max === 'number' && Number.isFinite(range.max) ? ceil5k(range.max) : null;
  if (maxCeiled !== null) {
    addIfValid(maxCeiled);
    if (typeof range.p90 === 'number' && Number.isFinite(range.p90)) {
      const p90Rounded = round5k(range.p90);
      if (maxCeiled - p90Rounded >= 25000) {
        addIfValid(round5k((p90Rounded + maxCeiled) / 2));
      }
    }
  }

  return Array.from(thresholds).sort((a, b) => a - b);
}

function computeDataProvenance(
  profileReleases: string[],
  programReleasesRaw: string[]
): ExploreDataProvenanceSummary {
  const programReleases = splitAndSortReleaseKeys(programReleasesRaw);
  const allReleases = splitAndSortReleaseKeys([...profileReleases, ...programReleases]);
  const allYears = extractReleaseYears(allReleases.join(' '));
  const programReleaseKey = programReleases.length > 0 ? programReleases.join(' + ') : null;
  const programAcademicYear = programReleaseKey ? deriveAcademicYearLabel(programReleaseKey) : null;
  return {
    sourceSystem: 'IPEDS',
    academicYearLabel: allYears.length > 0 ? allYears.join(' / ') : allReleases.join(' + '),
    latestAcademicYear: allYears[allYears.length - 1] ?? '',
    releases: allReleases,
    programReleaseKey,
    programAcademicYear,
  };
}

export function buildCriteriaWhereInput(criteria: ExtractedExploreCriteria): {
  whereFilters: ExploreWhereFilters;
  sortByRules: ExploreMultiSortRule[];
  sortKey: string;
  activeRankColumn: string;
  princetonTopicList: string[];
} {
  const sortByRules = parseSortByParam(criteria.sortBy);
  const rawSort = typeof criteria.sort === 'string' ? criteria.sort.trim() : 'default';
  const sortKey =
    rawSort === 'major_rank_asc'
      ? 'major_rank_asc'
      : Object.hasOwn(SORT_SQL, rawSort)
        ? rawSort
        : 'default';
  const activeRankColumn = resolveActiveRankColumn(sortKey, sortByRules);
  const princetonTopicList = criteria.princetonTopics ?? [];

  const whereFilters: ExploreWhereFilters = {
    country: 'US',
    q: criteria.q ?? undefined,
    state: criteria.states && criteria.states.length > 0 ? criteria.states : undefined,
    region: criteria.regions && criteria.regions.length > 0 ? criteria.regions : undefined,
    control: criteria.control ?? undefined,
    usnCategory:
      criteria.usnCategories && criteria.usnCategories.length > 0
        ? criteria.usnCategories
        : undefined,
    cip: criteria.cip ?? undefined,
    minCoa: criteria.minCoa ?? undefined,
    maxCoa: criteria.maxCoa ?? undefined,
    acceptTier:
      criteria.acceptTiers && criteria.acceptTiers.length > 0
        ? criteria.acceptTiers
        : undefined,
    satMin: criteria.satMin ?? undefined,
    satMax: criteria.satMax ?? undefined,
    actMin: criteria.actMin ?? undefined,
    actMax: criteria.actMax ?? undefined,
    size: criteria.sizes && criteria.sizes.length > 0 ? criteria.sizes : undefined,
    nicheGrade:
      criteria.nicheGrades && criteria.nicheGrades.length > 0
        ? criteria.nicheGrades
        : undefined,
    gradRateMin: criteria.gradRateMin ?? undefined,
    retentionMin: criteria.retentionMin ?? undefined,
    rankMax: criteria.rankMax ?? undefined,
    rankColumn: activeRankColumn,
    onlyRanked: criteria.onlyRanked ?? undefined,
    princetonTopic: princetonTopicList.length > 0 ? princetonTopicList : undefined,
    aidPerspective: criteria.aidPerspective ?? undefined,
    aidPolicy:
      criteria.aidPolicies && criteria.aidPolicies.length > 0
        ? criteria.aidPolicies
        : undefined,
    meritAid: criteria.meritAid ?? undefined,
    minNetPrice: criteria.minNetPrice ?? undefined,
    maxNetPrice: criteria.maxNetPrice ?? undefined,
    minAvgAid: criteria.minAvgAid ?? undefined,
  };

  return { whereFilters, sortByRules, sortKey, activeRankColumn, princetonTopicList };
}

function createEmptyGuidedSplitStats(): GuidedSplitStats {
  return {
    total: 0,
    budget: {
      coaLe50k: 0,
      coaGt50k: 0,
      coaLe60k: 0,
      coaGt60k: 0,
      netPriceLe25k: 0,
      netPriceGt25k: 0,
      netPriceLe35k: 0,
      netPriceGt35k: 0,
    },
    schoolType: {
      publicControl: 0,
      privateControl: 0,
      smallCampus: 0,
      largeCampus: 0,
    },
    selectivityOutcomes: {
      selective: 0,
      accessible: 0,
      accessibleHighGrad: 0,
    },
    majorCluster: {
      topCips: [],
    },
    financialAid: {
      intlNeedAid: 0,
      intlMeritAid: 0,
      intlAnyAid: 0,
      meetsFullNeed: 0,
      domNeedBlind: 0,
      noLoan: 0,
      meritAid: 0,
    },
    rankingTier: {
      top50: 0,
      top100: 0,
      ranked: 0,
      pragmaticHighGrad: 0,
    },
    region: {
      eastWest: 0,
      midwestSouth: 0,
      northeast: 0,
      west: 0,
      midwest: 0,
      south: 0,
    },
    proxies: {
      smallPrivateOrLac: 0,
      highRetention90: 0,
      highGrad85Budget60k: 0,
      generousAid: 0,
      accessibleHighGrad: 0,
      nationalResearch: 0,
      liberalArts: 0,
    },
  };
}

export async function computeGuidedSplitStatsWithPool(
  pool: pg.Pool,
  criteria: ExtractedExploreCriteria,
  getCip2UnitMap: () => Promise<Map<string, string[]>>
): Promise<GuidedSplitStats> {
  const { whereFilters, activeRankColumn } = buildCriteriaWhereInput(criteria);
  const where = await buildExploreWhereClause(whereFilters, getCip2UnitMap);
  if (where.emptyShortCircuit) {
    return createEmptyGuidedSplitStats();
  }

  const safeRankCol = VALID_RANK_COLUMNS.has(activeRankColumn) ? activeRankColumn : 'rankingUsNews';
  const neStates = REGION_TO_STATES.NORTHEAST;
  const wStates = REGION_TO_STATES.WEST;
  const mwStates = REGION_TO_STATES.MIDWEST;
  const sStates = REGION_TO_STATES.SOUTH;
  const eastWestStates = Array.from(new Set([...neStates, ...wStates]));
  const midwestSouthStates = Array.from(new Set([...mwStates, ...sStates]));

  const queryParams: unknown[] = [
    ...where.params,
    eastWestStates,
    midwestSouthStates,
    neStates,
    wStates,
    mwStates,
    sStates,
  ];
  const ewIdx = where.params.length + 1;
  const mwsIdx = where.params.length + 2;
  const neIdx = where.params.length + 3;
  const wIdx = where.params.length + 4;
  const mwIdx = where.params.length + 5;
  const sIdx = where.params.length + 6;

  interface GuidedSplitAggRow {
    total: number;
    coa_le_50k: number;
    coa_gt_50k: number;
    coa_le_60k: number;
    coa_gt_60k: number;
    net_le_25k: number;
    net_gt_25k: number;
    net_le_35k: number;
    net_gt_35k: number;
    c_public: number;
    c_private: number;
    s_small: number;
    s_large: number;
    sel_selective: number;
    sel_accessible: number;
    sel_accessible_high_grad: number;
    aid_intl_need: number;
    aid_intl_merit: number;
    aid_intl_any: number;
    aid_meets_full: number;
    aid_dom_nb: number;
    aid_no_loan: number;
    aid_merit: number;
    rk_50: number;
    rk_100: number;
    rk_ranked: number;
    rk_pragmatic_grad: number;
    reg_ew: number;
    reg_mws: number;
    reg_ne: number;
    reg_w: number;
    reg_mw: number;
    reg_s: number;
    px_small_priv: number;
    px_ret_90: number;
    px_grad85_coa60k: number;
    px_generous_aid: number;
    px_national: number;
    px_lac: number;
    matched_unit_ids: string[] | null;
  }

  const [aggRes, cipMap] = await Promise.all([
    pool.query<GuidedSplitAggRow>(
      `SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" <= 50000)::int AS coa_le_50k,
        COUNT(*) FILTER (WHERE p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" >= 50001)::int AS coa_gt_50k,
        COUNT(*) FILTER (WHERE p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" <= 60000)::int AS coa_le_60k,
        COUNT(*) FILTER (WHERE p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" >= 60001)::int AS coa_gt_60k,
        COUNT(*) FILTER (WHERE p."avgNetPrice" IS NOT NULL AND p."avgNetPrice" <= 25000)::int AS net_le_25k,
        COUNT(*) FILTER (WHERE p."avgNetPrice" IS NOT NULL AND p."avgNetPrice" >= 25001)::int AS net_gt_25k,
        COUNT(*) FILTER (WHERE p."avgNetPrice" IS NOT NULL AND p."avgNetPrice" <= 35000)::int AS net_le_35k,
        COUNT(*) FILTER (WHERE p."avgNetPrice" IS NOT NULL AND p."avgNetPrice" >= 35001)::int AS net_gt_35k,
        COUNT(*) FILTER (WHERE p."controlType" = 'PUBLIC')::int AS c_public,
        COUNT(*) FILTER (WHERE p."controlType" = 'PRIVATE_NONPROFIT')::int AS c_private,
        COUNT(*) FILTER (WHERE p."undergradEnrollment" IS NOT NULL AND p."undergradEnrollment" < 5000)::int AS s_small,
        COUNT(*) FILTER (WHERE p."undergradEnrollment" IS NOT NULL AND p."undergradEnrollment" >= 5000)::int AS s_large,
        COUNT(*) FILTER (WHERE p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" <= 0.30)::int AS sel_selective,
        COUNT(*) FILTER (WHERE p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" > 0.30)::int AS sel_accessible,
        COUNT(*) FILTER (WHERE p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" > 0.30 AND p."gradRate6yr" IS NOT NULL AND p."gradRate6yr" >= 0.75)::int AS sel_accessible_high_grad,
        COUNT(*) FILTER (WHERE p."intlNeedAidAvailable" = true)::int AS aid_intl_need,
        COUNT(*) FILTER (WHERE p."intlMeritAidAvailable" = true)::int AS aid_intl_merit,
        COUNT(*) FILTER (WHERE p."intlNeedAidAvailable" = true OR p."intlMeritAidAvailable" = true)::int AS aid_intl_any,
        COUNT(*) FILTER (WHERE p."meetsFullNeed" = true)::int AS aid_meets_full,
        COUNT(*) FILTER (WHERE p."domesticNeedBlind" = true)::int AS aid_dom_nb,
        COUNT(*) FILTER (WHERE p."noLoanPolicy" = true)::int AS aid_no_loan,
        COUNT(*) FILTER (WHERE p."offersMeritAid" = true)::int AS aid_merit,
        COUNT(*) FILTER (WHERE p."${safeRankCol}" IS NOT NULL AND p."${safeRankCol}" <= 50)::int AS rk_50,
        COUNT(*) FILTER (WHERE p."${safeRankCol}" IS NOT NULL AND p."${safeRankCol}" <= 100)::int AS rk_100,
        COUNT(*) FILTER (WHERE p."rankingUsNews" IS NOT NULL)::int AS rk_ranked,
        COUNT(*) FILTER (WHERE p."gradRate6yr" IS NOT NULL AND p."gradRate6yr" >= 0.75)::int AS rk_pragmatic_grad,
        COUNT(*) FILTER (WHERE p."state" = ANY($${ewIdx}::text[]))::int AS reg_ew,
        COUNT(*) FILTER (WHERE p."state" = ANY($${mwsIdx}::text[]))::int AS reg_mws,
        COUNT(*) FILTER (WHERE p."state" = ANY($${neIdx}::text[]))::int AS reg_ne,
        COUNT(*) FILTER (WHERE p."state" = ANY($${wIdx}::text[]))::int AS reg_w,
        COUNT(*) FILTER (WHERE p."state" = ANY($${mwIdx}::text[]))::int AS reg_mw,
        COUNT(*) FILTER (WHERE p."state" = ANY($${sIdx}::text[]))::int AS reg_s,
        COUNT(*) FILTER (WHERE p."controlType" = 'PRIVATE_NONPROFIT' AND p."undergradEnrollment" IS NOT NULL AND p."undergradEnrollment" < 5000)::int AS px_small_priv,
        COUNT(*) FILTER (WHERE p."retentionRate" IS NOT NULL AND p."retentionRate" >= 0.90)::int AS px_ret_90,
        COUNT(*) FILTER (WHERE p."gradRate6yr" IS NOT NULL AND p."gradRate6yr" >= 0.85 AND p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" <= 60000)::int AS px_grad85_coa60k,
        COUNT(*) FILTER (WHERE p."intlNeedAidAvailable" = true OR p."intlMeritAidAvailable" = true OR p."meetsFullNeed" = true)::int AS px_generous_aid,
        COUNT(*) FILTER (WHERE p."rankingUsNewsCategory" = 'NATIONAL')::int AS px_national,
        COUNT(*) FILTER (WHERE p."rankingUsNewsCategory" = 'LIBERAL_ARTS')::int AS px_lac,
        ARRAY_AGG(p."unitId") FILTER (WHERE p."unitId" IS NOT NULL) AS matched_unit_ids
      FROM "UniversityUndergradProfile" p
      WHERE ${where.whereSql}`,
      queryParams
    ),
    getCip2UnitMap(),
  ]);

  const row = aggRes.rows[0];
  if (!row || Number(row.total ?? 0) <= 0) {
    return createEmptyGuidedSplitStats();
  }

  const unitCountMap = new Map<string, number>();
  for (const uid of row.matched_unit_ids ?? []) {
    if (typeof uid === 'string' && uid.length > 0) {
      unitCountMap.set(uid, (unitCountMap.get(uid) ?? 0) + 1);
    }
  }

  const topCips: Array<{ code: string; count: number }> = [];
  for (const [code, unitIds] of cipMap.entries()) {
    if (!/^\d{2}$/.test(code) || !Object.prototype.hasOwnProperty.call(CIP_2DIGIT_DICTIONARY, code)) {
      continue;
    }
    let cnt = 0;
    const seen = new Set<string>();
    for (const uid of unitIds) {
      if (seen.has(uid)) continue;
      seen.add(uid);
      cnt += unitCountMap.get(uid) ?? 0;
    }
    if (cnt > 0) {
      topCips.push({ code, count: cnt });
    }
  }
  topCips.sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));

  const accessibleHighGrad = Number(row.sel_accessible_high_grad ?? 0);
  return {
    total: Number(row.total ?? 0),
    budget: {
      coaLe50k: Number(row.coa_le_50k ?? 0),
      coaGt50k: Number(row.coa_gt_50k ?? 0),
      coaLe60k: Number(row.coa_le_60k ?? 0),
      coaGt60k: Number(row.coa_gt_60k ?? 0),
      netPriceLe25k: Number(row.net_le_25k ?? 0),
      netPriceGt25k: Number(row.net_gt_25k ?? 0),
      netPriceLe35k: Number(row.net_le_35k ?? 0),
      netPriceGt35k: Number(row.net_gt_35k ?? 0),
    },
    schoolType: {
      publicControl: Number(row.c_public ?? 0),
      privateControl: Number(row.c_private ?? 0),
      smallCampus: Number(row.s_small ?? 0),
      largeCampus: Number(row.s_large ?? 0),
    },
    selectivityOutcomes: {
      selective: Number(row.sel_selective ?? 0),
      accessible: Number(row.sel_accessible ?? 0),
      accessibleHighGrad,
    },
    majorCluster: {
      topCips: topCips.slice(0, 15),
    },
    financialAid: {
      intlNeedAid: Number(row.aid_intl_need ?? 0),
      intlMeritAid: Number(row.aid_intl_merit ?? 0),
      intlAnyAid: Number(row.aid_intl_any ?? 0),
      meetsFullNeed: Number(row.aid_meets_full ?? 0),
      domNeedBlind: Number(row.aid_dom_nb ?? 0),
      noLoan: Number(row.aid_no_loan ?? 0),
      meritAid: Number(row.aid_merit ?? 0),
    },
    rankingTier: {
      top50: Number(row.rk_50 ?? 0),
      top100: Number(row.rk_100 ?? 0),
      ranked: Number(row.rk_ranked ?? 0),
      pragmaticHighGrad: Number(row.rk_pragmatic_grad ?? 0),
    },
    region: {
      eastWest: Number(row.reg_ew ?? 0),
      midwestSouth: Number(row.reg_mws ?? 0),
      northeast: Number(row.reg_ne ?? 0),
      west: Number(row.reg_w ?? 0),
      midwest: Number(row.reg_mw ?? 0),
      south: Number(row.reg_s ?? 0),
    },
    proxies: {
      smallPrivateOrLac: Number(row.px_small_priv ?? 0),
      highRetention90: Number(row.px_ret_90 ?? 0),
      highGrad85Budget60k: Number(row.px_grad85_coa60k ?? 0),
      generousAid: Number(row.px_generous_aid ?? 0),
      accessibleHighGrad,
      nationalResearch: Number(row.px_national ?? 0),
      liberalArts: Number(row.px_lac ?? 0),
    },
  };
}

export interface ExploreRouterOptions {
  writePool?: pg.Pool;
  isAuthenticated?: (req: express.Request) => Promise<boolean>;
  resolveSessionUser?: (req: express.Request) => Promise<{ id: string; role: string } | null>;
  quotaManager?: ExploreQuotaManager;
}

export function createExploreRouter(
  _prisma: PrismaClient,
  pool: pg.Pool,
  options: ExploreRouterOptions = {},
): express.Router {
  const router = express.Router();
  const writePool = options.writePool ?? pool;
  const activeQuotaManager = options.quotaManager ?? defaultExploreQuotaManager;

  // Prevent search engines from indexing raw JSON catalog APIs (PRD-603)
  router.use((_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  let filtersCache: { expiresAt: number; data: ExploreFiltersResponse } | null = null;
  let filtersInFlight: Promise<ExploreFiltersResponse> | null = null;
  let catalogContextCache: { expiresAt: number; data: ExploreCatalogProvenanceContext } | null = null;
  let catalogContextInFlight: Promise<ExploreCatalogProvenanceContext> | null = null;
  let cipUnitMapCache: { expiresAt: number; map: Map<string, string[]> } | null = null;
  let cipUnitMapInFlight: Promise<Map<string, string[]>> | null = null;

  async function resolveActiveExploreUser(
    req: express.Request,
  ): Promise<{ id: string; role: string } | null> {
    if (options.resolveSessionUser) {
      return options.resolveSessionUser(req);
    }
    if (options.isAuthenticated) {
      const ok = await options.isAuthenticated(req);
      return ok ? { id: 'authenticated', role: 'FREE' } : null;
    }
    return null;
  }

  async function getCatalogProvenanceContext(): Promise<ExploreCatalogProvenanceContext> {
    const now = Date.now();
    if (filtersCache && filtersCache.expiresAt > now) {
      const academicYearLabel = filtersCache.data.summary.dataProvenance.academicYearLabel;
      return {
        totalUniversities: filtersCache.data.summary.totalUniversities,
        academicYearLabel,
        ipedsLabel: formatIpedsLabel(academicYearLabel),
      };
    }
    if (catalogContextCache && catalogContextCache.expiresAt > now) {
      return catalogContextCache.data;
    }
    if (catalogContextInFlight) {
      return catalogContextInFlight;
    }

    catalogContextInFlight = (async () => {
      const [countRes, profileReleaseRes, programReleaseRes] = await Promise.all([
        pool.query<{ total: string }>(
          `SELECT COUNT(*)::text AS total
           FROM "UniversityUndergradProfile"
           WHERE "countryCode" = 'US'`
        ),
        pool.query<{ sourceRelease: string }>(
          `SELECT DISTINCT "sourceRelease"
           FROM "UniversityUndergradProfile"
           WHERE "countryCode" = 'US' AND "sourceRelease" IS NOT NULL`
        ),
        pool.query<{ releaseKey: string }>(
          `SELECT DISTINCT "releaseKey"
           FROM "InstitutionProgramField"
           WHERE "sourceSystem" = 'IPEDS' AND "degreeLevel" = 'BACHELOR' AND "releaseKey" IS NOT NULL`
        ),
      ]);

      const provenance = computeDataProvenance(
        profileReleaseRes.rows.map((r) => r.sourceRelease),
        programReleaseRes.rows.map((r) => r.releaseKey)
      );
      const context: ExploreCatalogProvenanceContext = {
        totalUniversities: Number(countRes.rows[0]?.total ?? 0),
        academicYearLabel: provenance.academicYearLabel,
        ipedsLabel: formatIpedsLabel(provenance.academicYearLabel),
      };
      catalogContextCache = { expiresAt: Date.now() + 5 * 60 * 1000, data: context };
      return context;
    })();

    try {
      return await catalogContextInFlight;
    } finally {
      catalogContextInFlight = null;
    }
  }

  async function getCip2UnitMap(): Promise<Map<string, string[]>> {
    if (cipUnitMapCache && cipUnitMapCache.expiresAt > Date.now()) {
      return cipUnitMapCache.map;
    }
    if (cipUnitMapInFlight) {
      return cipUnitMapInFlight;
    }

    cipUnitMapInFlight = (async () => {
      const res = await pool.query<{ cipCode: string; unitIds: string[] }>(
        `SELECT pf."cipCode", ARRAY_AGG(DISTINCT pf."unitId") AS "unitIds"
         FROM "InstitutionProgramField" pf
         JOIN "UniversityUndergradProfile" p ON p."unitId" = pf."unitId"
         WHERE p."countryCode" = 'US'
           AND pf."degreeLevel" = 'BACHELOR'
           AND LENGTH(pf."cipCode") = 2
           AND pf."cipCode" <> '99'
         GROUP BY pf."cipCode"`
      );
      const map = new Map<string, string[]>();
      for (const row of res.rows) {
        map.set(row.cipCode, row.unitIds ?? []);
      }
      cipUnitMapCache = { expiresAt: Date.now() + 5 * 60 * 1000, map };
      return map;
    })();

    try {
      return await cipUnitMapInFlight;
    } finally {
      cipUnitMapInFlight = null;
    }
  }

  router.get('/filters', exploreCatalogRateLimiter, async (_req, res) => {
    try {
      if (filtersCache && filtersCache.expiresAt > Date.now()) {
        return res.json(filtersCache.data);
      }

      if (!filtersInFlight) {
        filtersInFlight = (async () => {

      const [
        stateRes,
        controlRes,
        summaryRes,
        cipRes,
        profileReleaseRes,
        programReleaseRes,
        rankingSourcesRes,
        princetonTopicsRes,
        majorRankingSourcesRes,
      ] = await Promise.all([
          pool.query<{ state: string; cnt: string }>(
            `SELECT "state", COUNT(*)::text AS cnt
             FROM "UniversityUndergradProfile"
             WHERE "countryCode" = 'US' AND "state" IS NOT NULL
             GROUP BY "state"
             ORDER BY COUNT(*) DESC, "state" ASC`
          ),
          pool.query<{ controlType: string; cnt: string }>(
            `SELECT "controlType", COUNT(*)::text AS cnt
             FROM "UniversityUndergradProfile"
             WHERE "countryCode" = 'US'
             GROUP BY "controlType"`
          ),
          pool.query<{
            total: string;
            ranked: string;
            rank_min: number | null;
            rank_max: number | null;
            with_accept: string;
            with_sat: string;
            with_coa: string;
            coa_min: number | null;
            coa_p25: number | null;
            coa_p50: number | null;
            coa_p75: number | null;
            coa_p90: number | null;
            coa_max: number | null;
            acc_p25: number | null;
            acc_p50: number | null;
            acc_p75: number | null;
          }>(
            `SELECT
              COUNT(*)::text AS total,
              COUNT("rankingUsNews")::text AS ranked,
              MIN("rankingUsNews")::int AS rank_min,
              MAX("rankingUsNews")::int AS rank_max,
              COUNT("acceptanceRate")::text AS with_accept,
              COUNT("satTotal25")::text AS with_sat,
              COUNT("estimatedOutOfStateCoa")::text AS with_coa,
              MIN("estimatedOutOfStateCoa")::int AS coa_min,
              ROUND(PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY "estimatedOutOfStateCoa"))::int AS coa_p25,
              ROUND(PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY "estimatedOutOfStateCoa"))::int AS coa_p50,
              ROUND(PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY "estimatedOutOfStateCoa"))::int AS coa_p75,
              ROUND(PERCENTILE_CONT(0.90) WITHIN GROUP (ORDER BY "estimatedOutOfStateCoa"))::int AS coa_p90,
              MAX("estimatedOutOfStateCoa")::int AS coa_max,
              ROUND((PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY "acceptanceRate"))::numeric, 4)::float AS acc_p25,
              ROUND((PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY "acceptanceRate"))::numeric, 4)::float AS acc_p50,
              ROUND((PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY "acceptanceRate"))::numeric, 4)::float AS acc_p75
             FROM "UniversityUndergradProfile"
             WHERE "countryCode" = 'US'`
          ),
          pool.query<{ cip2: string; uni_cnt: string; comp_sum: string }>(
            `SELECT
              LEFT(pf."cipCode", 2) AS cip2,
              COUNT(DISTINCT p."universityId")::text AS uni_cnt,
              SUM(CASE WHEN LENGTH(pf."cipCode") = 7 THEN COALESCE(pf."completionsTotal", 0) ELSE 0 END)::text AS comp_sum
             FROM "UniversityUndergradProfile" p
             JOIN "InstitutionProgramField" pf ON pf."unitId" = p."unitId"
             WHERE p."countryCode" = 'US'
               AND pf."degreeLevel" = 'BACHELOR'
               AND LEFT(pf."cipCode", 2) <> '99'
             GROUP BY 1
             ORDER BY COUNT(DISTINCT p."universityId") DESC, 1 ASC`
          ),
          pool.query<{ sourceRelease: string }>(
            `SELECT DISTINCT "sourceRelease"
             FROM "UniversityUndergradProfile"
             WHERE "countryCode" = 'US' AND "sourceRelease" IS NOT NULL`
          ),
          pool.query<{ releaseKey: string }>(
            `SELECT DISTINCT "releaseKey"
             FROM "InstitutionProgramField"
             WHERE "sourceSystem" = 'IPEDS' AND "degreeLevel" = 'BACHELOR' AND "releaseKey" IS NOT NULL`
          ),
          pool.query<{ source: string; cnt: string; latest_year: number | null }>(
            `SELECT l."source", COUNT(DISTINCT l."universityId")::text AS cnt, MAX(l."year")::int AS latest_year
             FROM "UniversityRankingLineage" l
             JOIN "UniversityUndergradProfile" p ON p."universityId" = l."universityId"
             WHERE p."countryCode" = 'US' AND l."isVerified" = true
             GROUP BY l."source"
             ORDER BY l."source" ASC`
          ),
          pool.query<{
            category: string;
            cnt: string;
            latest_year: number | null;
            label_en: string | null;
            label_zh: string | null;
          }>(
            `SELECT
              l."category",
              COUNT(DISTINCT l."universityId")::text AS cnt,
              MAX(l."year")::int AS latest_year,
              MAX(l."metadataJson"->>'listLabelEn') AS label_en,
              MAX(l."metadataJson"->>'listLabelZh') AS label_zh
             FROM "UniversityRankingLineage" l
             JOIN "UniversityUndergradProfile" p ON p."universityId" = l."universityId"
             WHERE p."countryCode" = 'US' AND l."source" = 'PRINCETON_REVIEW' AND l."isVerified" = true
             GROUP BY l."category"
             ORDER BY COUNT(DISTINCT l."universityId") DESC, l."category" ASC`
          ),
          pool.query<{
            source: string;
            cnt: string;
            latest_year: number | null;
            cip_families: string[] | null;
          }>(
            `SELECT
              mr."source",
              COUNT(DISTINCT mr."universityId")::text AS cnt,
              MAX(mr."year")::int AS latest_year,
              ARRAY_AGG(DISTINCT mr."cip2") FILTER (WHERE mr."cip2" IS NOT NULL) AS cip_families
             FROM "MajorRanking" mr
             JOIN "UniversityUndergradProfile" p ON p."universityId" = mr."universityId"
             WHERE p."countryCode" = 'US'
             GROUP BY mr."source"
             ORDER BY mr."source" ASC`
          ),
        ]);

      const controlCounts: Record<ControlType, number> = {
        PUBLIC: 0,
        PRIVATE_NONPROFIT: 0,
      };
      for (const row of controlRes.rows) {
        if (row.controlType === 'PUBLIC' || row.controlType === 'PRIVATE_NONPROFIT') {
          controlCounts[row.controlType] = Number(row.cnt);
        }
      }

      const sum = summaryRes.rows[0];
      const coaRange: CoaRangeSummary = {
        min: sum?.coa_min ?? null,
        p25: sum?.coa_p25 ?? null,
        p50: sum?.coa_p50 ?? null,
        p75: sum?.coa_p75 ?? null,
        p90: sum?.coa_p90 ?? null,
        max: sum?.coa_max ?? null,
      };
      const coaThresholds = buildDynamicCoaThresholds(coaRange);
      const coaOptions: ExploreFilterCoaOption[] =
        coaThresholds.length > 0
          ? (
              await pool.query<{ max_usd: number; cnt: string }>(
                `SELECT t.max_usd, COUNT(p."universityId")::text AS cnt
                 FROM UNNEST($1::int[]) AS t(max_usd)
                 LEFT JOIN "UniversityUndergradProfile" p
                   ON p."countryCode" = 'US'
                  AND p."estimatedOutOfStateCoa" IS NOT NULL
                  AND p."estimatedOutOfStateCoa" <= t.max_usd
                 GROUP BY t.max_usd
                 ORDER BY t.max_usd ASC`,
                [coaThresholds]
              )
            ).rows.map((r) => ({ maxUsd: Number(r.max_usd), count: Number(r.cnt) }))
          : [];

      const dataProvenance = computeDataProvenance(
        profileReleaseRes.rows.map((r) => r.sourceRelease),
        programReleaseRes.rows.map((r) => r.releaseKey)
      );

      const rankingSources: ExploreRankingSourceSummary[] = rankingSourcesRes.rows.map((r) => ({
        source: r.source as InstitutionRankingSource,
        count: Number(r.cnt),
        latestYear: r.latest_year,
      }));

      const princetonTopics: ExplorePrincetonTopicOption[] = princetonTopicsRes.rows.map((r) => {
        const labelEn = r.label_en || r.category;
        return {
          listKey: r.category,
          listLabelEn: labelEn,
          listLabelZh: r.label_zh || getPrincetonTopicLabel(r.category, labelEn, 'zh'),
          count: Number(r.cnt),
          latestYear: r.latest_year,
        };
      });

      const majorRankingSources: ExploreMajorRankingSourceSummary[] = majorRankingSourcesRes.rows.map(
        (r) => ({
          source: r.source as SubjectRankingSource,
          count: Number(r.cnt),
          latestYear: r.latest_year,
          cipFamilies: (r.cip_families ?? []).sort(),
        })
      );

      const payload: ExploreFiltersResponse = {
        states: stateRes.rows.map((r) => ({ code: r.state, count: Number(r.cnt) })),
        cipFamilies: cipRes.rows.map((r) => {
          const label = getCip2Label(r.cip2);
          return {
            code: r.cip2,
            nameEn: label.nameEn,
            nameZh: label.nameZh,
            universityCount: Number(r.uni_cnt),
            completionsTotal: Number(r.comp_sum),
          };
        }),
        controlCounts,
        coaOptions,
        rankingSources,
        princetonTopics,
        majorRankingSources,
        summary: {
          totalUniversities: Number(sum?.total ?? 0),
          rankedCount: Number(sum?.ranked ?? 0),
          rankRange: {
            min: sum?.rank_min ?? null,
            max: sum?.rank_max ?? null,
          },
          withAcceptanceRate: Number(sum?.with_accept ?? 0),
          withSat: Number(sum?.with_sat ?? 0),
          withCoa: Number(sum?.with_coa ?? 0),
          coaRange,
          coaPercentiles: {
            p25: sum?.coa_p25 ?? null,
            p50: sum?.coa_p50 ?? null,
            p75: sum?.coa_p75 ?? null,
          },
          acceptancePercentiles: {
            p25: sum?.acc_p25 ?? null,
            p50: sum?.acc_p50 ?? null,
            p75: sum?.acc_p75 ?? null,
          },
          dataProvenance,
        },
      };

      filtersCache = { expiresAt: Date.now() + 5 * 60 * 1000, data: payload };
      return payload;
        })().finally(() => {
          filtersInFlight = null;
        });
      }

      const payload = await filtersInFlight;
      res.json(payload);
    } catch (err) {
      console.error('[Explore] Failed to load filters:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  async function computeGuidedSplitStats(
    criteria: ExtractedExploreCriteria
  ): Promise<GuidedSplitStats> {
    return computeGuidedSplitStatsWithPool(pool, criteria, getCip2UnitMap);
  }

  async function previewCriteriaMatches(
    criteria: ExtractedExploreCriteria
  ): Promise<DiscoveryPreviewResponse> {
    const { whereFilters, sortByRules, sortKey, princetonTopicList } = buildCriteriaWhereInput(criteria);
    const where = await buildExploreWhereClause(whereFilters, getCip2UnitMap);

    if (where.emptyShortCircuit) {
      return { matchCount: 0, sampleSchools: [] };
    }

    const cip2ForMajorJoin =
      typeof criteria.cip === 'string' && /^\d{2}$/.test(criteria.cip.trim())
        ? criteria.cip.trim()
        : null;
    const majorRankingSource =
      criteria.majorRankingSource && VALID_MAJOR_RANKING_SOURCES.has(criteria.majorRankingSource)
        ? criteria.majorRankingSource
        : null;
    const sortByRequestsMajor = sortByRules.some((r) => r.field === 'majorRank');
    const shouldJoinMajor = Boolean(
      majorRankingSource || ((sortKey === 'major_rank_asc' || sortByRequestsMajor) && cip2ForMajorJoin)
    );

    const sampleParams: unknown[] = [...where.params];
    let majorJoinSql = '';
    if (shouldJoinMajor) {
      const mrConditions: string[] = [];
      if (majorRankingSource) {
        const srcIdx = sampleParams.push(majorRankingSource);
        mrConditions.push(`mr_sub."source" = $${srcIdx}`);
      }
      if (cip2ForMajorJoin) {
        const cipIdx = sampleParams.push(cip2ForMajorJoin);
        mrConditions.push(`mr_sub."cip2" = $${cipIdx}`);
      }
      const catIdx = sampleParams.push('OVERALL');
      mrConditions.push(`mr_sub."category" = $${catIdx}`);

      majorJoinSql = `
        LEFT JOIN (
          SELECT DISTINCT ON (mr_sub."universityId")
            mr_sub."universityId",
            mr_sub."rankInteger"
          FROM "MajorRanking" mr_sub
          WHERE ${mrConditions.join(' AND ')}
          ORDER BY mr_sub."universityId", mr_sub."year" DESC, mr_sub."rankInteger" ASC
        ) mr ON mr."universityId" = p."universityId"
      `;
    }

    let orderBySql: string;
    const multiSortSql =
      sortByRules.length > 0 ? buildMultiSortOrderBySql(sortByRules, shouldJoinMajor) : null;
    if (multiSortSql) {
      orderBySql = multiSortSql;
    } else if (sortKey === 'major_rank_asc' && shouldJoinMajor) {
      orderBySql = 'mr."rankInteger" ASC NULLS LAST, p."rankingUsNews" ASC NULLS LAST, p."nameEn" ASC';
    } else if (princetonTopicList.length > 0 && sortKey === 'default') {
      const topicOrderIdx = sampleParams.push(princetonTopicList);
      orderBySql = `(
        SELECT MIN((elem->>'rank')::int)
        FROM jsonb_array_elements(COALESCE(p."princetonReviewBadges", '[]'::jsonb)) elem
        WHERE elem->>'listKey' = ANY($${topicOrderIdx}::text[])
      ) ASC NULLS LAST, p."rankingUsNews" ASC NULLS LAST, p."nameEn" ASC`;
    } else {
      orderBySql = Object.hasOwn(SORT_SQL, sortKey) ? SORT_SQL[sortKey] : SORT_SQL.default;
    }

    const [countRes, sampleRes] = await Promise.all([
      pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM "UniversityUndergradProfile" p WHERE ${where.whereSql}`,
        where.params
      ),
      pool.query<DiscoverySampleSchool>(
        `SELECT p."universityId", p."nameEn", p."nameZh", p."state", p."controlType",
                p."rankingUsNews", p."acceptanceRate", p."estimatedOutOfStateCoa"
         FROM "UniversityUndergradProfile" p
         ${majorJoinSql}
         WHERE ${where.whereSql}
         ORDER BY ${orderBySql}
         LIMIT 3`,
        sampleParams
      ),
    ]);

    return {
      matchCount: Number(countRes.rows[0]?.total ?? 0),
      sampleSchools: sampleRes.rows.map((row) => ({
        ...row,
        controlType:
          row.controlType === 'PUBLIC' || row.controlType === 'PRIVATE_NONPROFIT'
            ? row.controlType
            : null,
      })),
    };
  }

  async function hydrateVisibleSchools(ids: string[]): Promise<HydratedVisibleSchool[]> {
    if (ids.length === 0) return [];
    const safeIds = Array.from(
      new Set(
        ids
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim().slice(0, 80))
          .filter((id) => id.length > 0)
      )
    ).slice(0, 6);
    if (safeIds.length === 0) return [];

    const res = await pool.query<HydratedVisibleSchool>(
      `SELECT
        p."universityId", p."nameEn", p."nameZh", p."city", p."state", p."controlType",
        p."rankingUsNews", p."rankingUsNewsCategory", p."rankingQs", p."rankingThe",
        p."rankingWsj", p."rankingNiche", p."nicheGrade",
        p."acceptanceRate", p."satTotal25", p."satTotal75", p."actComposite25", p."actComposite75",
        p."tuitionOutOfState", p."estimatedOutOfStateCoa",
        p."avgNetPrice", p."avgInstitutionalGrant", p."avgNeedBasedGrant", p."pctNeedMet",
        p."offersMeritAid", p."avgMeritAward",
        p."intlNeedAidAvailable", p."intlMeritAidAvailable", p."intlAidNotAvailable", p."intlAvgAward",
        p."domesticNeedBlind", p."intlNeedBlind", p."meetsFullNeed", p."noLoanPolicy",
        p."gradRate6yr", p."retentionRate", p."undergradEnrollment", p."bachelorMajorCount"
       FROM "UniversityUndergradProfile" p
       WHERE p."universityId" = ANY($1::text[])
         AND p."countryCode" = 'US'`,
      [safeIds]
    );

    const byId = new Map(res.rows.map((r) => [r.universityId, r]));
    const ordered: HydratedVisibleSchool[] = [];
    for (const id of safeIds) {
      const row = byId.get(id);
      if (!row) continue;
      ordered.push({
        ...row,
        controlType: row.controlType === 'PUBLIC' ? 'PUBLIC' : 'PRIVATE_NONPROFIT',
      });
    }
    return ordered;
  }

  async function computeLiveFacets(
    whereSql: string,
    params: unknown[],
    rankColumn: string,
    aidPolicyBaseWhere?: ExploreWhereResult | null,
    aidCoverageBaseWhere?: ExploreWhereResult | null
  ): Promise<ExploreLiveFacets> {
    const safeRankCol = VALID_RANK_COLUMNS.has(rankColumn) ? rankColumn : 'rankingUsNews';
    const neStates = REGION_TO_STATES.NORTHEAST;
    const mwStates = REGION_TO_STATES.MIDWEST;
    const sStates = REGION_TO_STATES.SOUTH;
    const wStates = REGION_TO_STATES.WEST;

    const scalarParams = [...params, neStates, mwStates, sStates, wStates];
    const neIdx = params.length + 1;
    const mwIdx = params.length + 2;
    const sIdx = params.length + 3;
    const wIdx = params.length + 4;

    const aidPolicySelectSql = `
      COUNT(*) FILTER (WHERE p."intlNeedBlind" = true)::text AS ap_intl_nb,
      COUNT(*) FILTER (WHERE p."intlNeedAidAvailable" = true)::text AS ap_intl_need,
      COUNT(*) FILTER (WHERE p."intlMeritAidAvailable" = true)::text AS ap_intl_merit,
      COUNT(*) FILTER (WHERE p."domesticNeedBlind" = true)::text AS ap_dom_nb,
      COUNT(*) FILTER (WHERE p."meetsFullNeed" = true)::text AS ap_full_need,
      COUNT(*) FILTER (WHERE p."noLoanPolicy" = true)::text AS ap_no_loan
    `;

    const aidCoverageSelectSql = `
      COUNT(*) FILTER (WHERE p."avgNetPrice" IS NOT NULL)::text AS cov_net_price,
      COUNT(*) FILTER (WHERE p."avgNeedBasedGrant" IS NOT NULL OR p."pctNeedMet" IS NOT NULL OR p."offersMeritAid" IS NOT NULL)::text AS cov_cds_aid,
      COUNT(*) FILTER (WHERE p."intlNeedAidAvailable" IS NOT NULL OR p."intlMeritAidAvailable" IS NOT NULL OR p."intlAidNotAvailable" IS NOT NULL OR p."intlAvgAward" IS NOT NULL)::text AS cov_intl_aid,
      COUNT(*) FILTER (WHERE p."intlNeedBlind" IS NOT NULL OR p."domesticNeedBlind" IS NOT NULL OR p."meetsFullNeed" IS NOT NULL OR p."noLoanPolicy" IS NOT NULL)::text AS cov_policy_verified
    `;

    const hasSeparateAidPolicyBase = Boolean(
      aidPolicyBaseWhere && !aidPolicyBaseWhere.emptyShortCircuit && aidPolicyBaseWhere.whereSql !== whereSql
    );
    const hasSeparateAidCoverageBase = Boolean(
      aidCoverageBaseWhere && !aidCoverageBaseWhere.emptyShortCircuit && aidCoverageBaseWhere.whereSql !== whereSql
    );

    const [scalarRes, stateRes, prRes, aidPolicyDisjRes, aidCoverageDisjRes] = await Promise.all([
      pool.query<Record<string, string>>(
        `SELECT
          COUNT(*) FILTER (WHERE p."controlType" = 'PUBLIC')::text AS c_public,
          COUNT(*) FILTER (WHERE p."controlType" = 'PRIVATE_NONPROFIT')::text AS c_private,
          COUNT(*) FILTER (WHERE p."rankingUsNewsCategory" = 'NATIONAL')::text AS u_national,
          COUNT(*) FILTER (WHERE p."rankingUsNewsCategory" = 'LIBERAL_ARTS')::text AS u_lac,
          COUNT(*) FILTER (WHERE p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" <= 0.15)::text AS a_ultra,
          COUNT(*) FILTER (WHERE p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" > 0.15 AND p."acceptanceRate" <= 0.30)::text AS a_selective,
          COUNT(*) FILTER (WHERE p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" > 0.30 AND p."acceptanceRate" <= 0.50)::text AS a_moderate,
          COUNT(*) FILTER (WHERE p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" > 0.50)::text AS a_accessible,
          COUNT(*) FILTER (WHERE p."undergradEnrollment" IS NOT NULL AND p."undergradEnrollment" < 2000)::text AS s_tiny,
          COUNT(*) FILTER (WHERE p."undergradEnrollment" IS NOT NULL AND p."undergradEnrollment" >= 2000 AND p."undergradEnrollment" < 5000)::text AS s_small,
          COUNT(*) FILTER (WHERE p."undergradEnrollment" IS NOT NULL AND p."undergradEnrollment" >= 5000 AND p."undergradEnrollment" < 15000)::text AS s_medium,
          COUNT(*) FILTER (WHERE p."undergradEnrollment" IS NOT NULL AND p."undergradEnrollment" >= 15000)::text AS s_large,
          COUNT(*) FILTER (WHERE p."state" = ANY($${neIdx}::text[]))::text AS r_ne,
          COUNT(*) FILTER (WHERE p."state" = ANY($${mwIdx}::text[]))::text AS r_mw,
          COUNT(*) FILTER (WHERE p."state" = ANY($${sIdx}::text[]))::text AS r_s,
          COUNT(*) FILTER (WHERE p."state" = ANY($${wIdx}::text[]))::text AS r_w,
          COUNT(*) FILTER (WHERE p."nicheGrade" = 'A+')::text AS ng_aplus,
          COUNT(*) FILTER (WHERE p."nicheGrade" = 'A')::text AS ng_a,
          COUNT(*) FILTER (WHERE p."nicheGrade" = 'A-')::text AS ng_aminus,
          COUNT(*) FILTER (WHERE p."nicheGrade" = 'B+')::text AS ng_bplus,
          COUNT(*) FILTER (WHERE p."gradRate6yr" IS NOT NULL AND p."gradRate6yr" >= 0.85)::text AS g_85,
          COUNT(*) FILTER (WHERE p."gradRate6yr" IS NOT NULL AND p."gradRate6yr" >= 0.75)::text AS g_75,
          COUNT(*) FILTER (WHERE p."gradRate6yr" IS NOT NULL AND p."gradRate6yr" >= 0.60)::text AS g_60,
          COUNT(*) FILTER (WHERE p."retentionRate" IS NOT NULL AND p."retentionRate" >= 0.90)::text AS ret_90,
          COUNT(*) FILTER (WHERE p."retentionRate" IS NOT NULL AND p."retentionRate" >= 0.80)::text AS ret_80,
          COUNT(*) FILTER (WHERE p."${safeRankCol}" IS NOT NULL AND p."${safeRankCol}" <= 20)::text AS rk_20,
          COUNT(*) FILTER (WHERE p."${safeRankCol}" IS NOT NULL AND p."${safeRankCol}" <= 50)::text AS rk_50,
          COUNT(*) FILTER (WHERE p."${safeRankCol}" IS NOT NULL AND p."${safeRankCol}" <= 100)::text AS rk_100,
          COUNT(*) FILTER (WHERE p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" <= 30000)::text AS coa_30k,
          COUNT(*) FILTER (WHERE p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" <= 45000)::text AS coa_45k,
          COUNT(*) FILTER (WHERE p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" <= 60000)::text AS coa_60k,
          COUNT(*) FILTER (WHERE p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" <= 75000)::text AS coa_75k,
          COUNT(*) FILTER (WHERE p."offersMeritAid" = true)::text AS f_merit_aid,
          ${aidPolicySelectSql},
          ${aidCoverageSelectSql}
        FROM "UniversityUndergradProfile" p
        WHERE ${whereSql}`,
        scalarParams
      ),
      pool.query<{ state: string; cnt: string }>(
        `SELECT p."state", COUNT(*)::text AS cnt
         FROM "UniversityUndergradProfile" p
         WHERE ${whereSql} AND p."state" IS NOT NULL
         GROUP BY p."state"`,
        params
      ),
      pool.query<{ topic: string; cnt: string }>(
        `SELECT topic, COUNT(*)::text AS cnt
         FROM "UniversityUndergradProfile" p,
              UNNEST(p."princetonTopicKeys") AS topic
         WHERE ${whereSql}
         GROUP BY topic`,
        params
      ),
      hasSeparateAidPolicyBase && aidPolicyBaseWhere
        ? pool.query<Record<string, string>>(
            `SELECT ${aidPolicySelectSql}
             FROM "UniversityUndergradProfile" p
             WHERE ${aidPolicyBaseWhere.whereSql}`,
            aidPolicyBaseWhere.params
          )
        : Promise.resolve(null),
      hasSeparateAidCoverageBase && aidCoverageBaseWhere
        ? pool.query<Record<string, string>>(
            `SELECT ${aidCoverageSelectSql}
             FROM "UniversityUndergradProfile" p
             WHERE ${aidCoverageBaseWhere.whereSql}`,
            aidCoverageBaseWhere.params
          )
        : Promise.resolve(null),
    ]);

    const s = scalarRes.rows[0] ?? {};
    const ap = aidPolicyDisjRes?.rows[0] ?? s;
    const cov = aidCoverageDisjRes?.rows[0] ?? s;
    const states: Record<string, number> = {};
    for (const row of stateRes.rows) {
      states[row.state] = Number(row.cnt);
    }
    const princetonTopics: Record<string, number> = {};
    for (const row of prRes.rows) {
      princetonTopics[row.topic] = Number(row.cnt);
    }

    return {
      control: {
        PUBLIC: Number(s.c_public ?? 0),
        PRIVATE_NONPROFIT: Number(s.c_private ?? 0),
      },
      usnCategory: {
        NATIONAL: Number(s.u_national ?? 0),
        LIBERAL_ARTS: Number(s.u_lac ?? 0),
      },
      acceptTier: {
        ultra: Number(s.a_ultra ?? 0),
        selective: Number(s.a_selective ?? 0),
        moderate: Number(s.a_moderate ?? 0),
        accessible: Number(s.a_accessible ?? 0),
      },
      size: {
        tiny: Number(s.s_tiny ?? 0),
        small: Number(s.s_small ?? 0),
        medium: Number(s.s_medium ?? 0),
        large: Number(s.s_large ?? 0),
      },
      region: {
        NORTHEAST: Number(s.r_ne ?? 0),
        MIDWEST: Number(s.r_mw ?? 0),
        SOUTH: Number(s.r_s ?? 0),
        WEST: Number(s.r_w ?? 0),
      },
      states,
      nicheGrade: {
        'A+': Number(s.ng_aplus ?? 0),
        A: Number(s.ng_a ?? 0),
        'A-': Number(s.ng_aminus ?? 0),
        'B+': Number(s.ng_bplus ?? 0),
      },
      gradRateMin: {
        '85': Number(s.g_85 ?? 0),
        '75': Number(s.g_75 ?? 0),
        '60': Number(s.g_60 ?? 0),
      },
      retentionMin: {
        '90': Number(s.ret_90 ?? 0),
        '80': Number(s.ret_80 ?? 0),
      },
      rankMax: {
        '20': Number(s.rk_20 ?? 0),
        '50': Number(s.rk_50 ?? 0),
        '100': Number(s.rk_100 ?? 0),
      },
      coaMax: {
        '30000': Number(s.coa_30k ?? 0),
        '45000': Number(s.coa_45k ?? 0),
        '60000': Number(s.coa_60k ?? 0),
        '75000': Number(s.coa_75k ?? 0),
      },
      princetonTopics,
      aidPolicy: {
        intl_need_blind: Number(ap.ap_intl_nb ?? 0),
        intl_need_aid: Number(ap.ap_intl_need ?? 0),
        intl_merit_aid: Number(ap.ap_intl_merit ?? 0),
        dom_need_blind: Number(ap.ap_dom_nb ?? 0),
        meets_full_need: Number(ap.ap_full_need ?? 0),
        no_loan: Number(ap.ap_no_loan ?? 0),
      },
      meritAidCount: Number(s.f_merit_aid ?? 0),
      aidCoverage: {
        netPriceCount: Number(cov.cov_net_price ?? 0),
        cdsAidCount: Number(cov.cov_cds_aid ?? 0),
        intlAidCount: Number(cov.cov_intl_aid ?? 0),
        policyVerifiedCount: Number(cov.cov_policy_verified ?? 0),
      },
    };
  }

  async function computeCoaDistribution(
    whereSql: string,
    params: unknown[]
  ): Promise<ExploreCoaDistribution> {
    const step = 1000;
    const binCount = 15;
    const res = await pool.query<{ coa: number }>(
      `SELECT p."estimatedOutOfStateCoa"::int AS coa
       FROM "UniversityUndergradProfile" p
       WHERE ${whereSql} AND p."estimatedOutOfStateCoa" IS NOT NULL`,
      params
    );

    if (res.rows.length === 0) {
      return {
        min: null,
        max: null,
        actualMin: null,
        actualMax: null,
        step,
        bins: [],
      };
    }

    let actualMin = Infinity;
    let actualMax = -Infinity;
    for (const r of res.rows) {
      if (r.coa < actualMin) actualMin = r.coa;
      if (r.coa > actualMax) actualMax = r.coa;
    }

    const sliderMin = Math.floor(actualMin / step) * step;
    const sliderMax = Math.ceil(actualMax / step) * step;

    if (sliderMin >= sliderMax) {
      return {
        min: sliderMin,
        max: sliderMax,
        actualMin,
        actualMax,
        step,
        bins: [{ min: sliderMin, max: sliderMax, count: res.rows.length }],
      };
    }

    const span = sliderMax - sliderMin;
    const binWidth = span / binCount;
    const bins: ExploreCoaHistogramBin[] = Array.from({ length: binCount }, (_, idx) => ({
      min: Math.round(sliderMin + idx * binWidth),
      max: idx === binCount - 1 ? sliderMax : Math.round(sliderMin + (idx + 1) * binWidth),
      count: 0,
    }));

    for (const r of res.rows) {
      const idx = Math.min(binCount - 1, Math.max(0, Math.floor((r.coa - sliderMin) / binWidth)));
      bins[idx].count += 1;
    }

    return {
      min: sliderMin,
      max: sliderMax,
      actualMin,
      actualMax,
      step,
      bins,
    };
  }

  router.get('/universities', exploreCatalogRateLimiter, async (req, res) => {
    try {
      const country = typeof req.query.country === 'string' && req.query.country.trim()
        ? req.query.country.trim().toUpperCase()
        : 'US';
      const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
      const stateRaw = typeof req.query.state === 'string' ? req.query.state.trim() : '';
      const regionRaw = typeof req.query.region === 'string' ? req.query.region.trim() : '';
      const controlRaw = typeof req.query.control === 'string' ? req.query.control.trim() : '';
      const usnCategoryRaw = typeof req.query.usnCategory === 'string' ? req.query.usnCategory.trim() : '';
      const cipRaw = typeof req.query.cip === 'string' ? req.query.cip.trim().slice(0, 64) : '';
      const minCoa = parseOptionalNumber(req.query.minCoa);
      const maxCoa = parseOptionalNumber(req.query.maxCoa);
      const acceptMin = parseOptionalNumber(req.query.acceptMin);
      const acceptMax = parseOptionalNumber(req.query.acceptMax);
      const acceptTierRaw = typeof req.query.acceptTier === 'string' ? req.query.acceptTier.trim() : '';
      const satMin = parseOptionalNumber(req.query.satMin);
      const satMax = parseOptionalNumber(req.query.satMax);
      const actMin = parseOptionalNumber(req.query.actMin);
      const actMax = parseOptionalNumber(req.query.actMax);
      const sizeRaw = typeof req.query.size === 'string' ? req.query.size.trim() : '';
      const nicheGradeRaw = typeof req.query.nicheGrade === 'string' ? req.query.nicheGrade.trim() : '';
      const gradRateMin = parseOptionalNumber(req.query.gradRateMin);
      const retentionMin = parseOptionalNumber(req.query.retentionMin);
      const rankMax = parseOptionalNumber(req.query.rankMax);
      const onlyRanked = req.query.onlyRanked === 'true' || req.query.onlyRanked === '1';
      const princetonTopicRaw =
        typeof req.query.princetonTopic === 'string' ? req.query.princetonTopic.trim() : '';
      const princetonTopicList = splitStringList(princetonTopicRaw);
      const aidPerspectiveRaw =
        typeof req.query.aidPerspective === 'string'
          ? req.query.aidPerspective.trim().toLowerCase()
          : '';
      const aidPerspective: AidPerspective | null =
        aidPerspectiveRaw === 'international' || aidPerspectiveRaw === 'domestic'
          ? aidPerspectiveRaw
          : null;
      const aidPolicyRaw = Array.isArray(req.query.aidPolicy)
        ? req.query.aidPolicy.map((v) => String(v))
        : typeof req.query.aidPolicy === 'string'
          ? req.query.aidPolicy.trim()
          : '';
      const aidPolicyList = splitStringList(aidPolicyRaw);
      const meritAid = req.query.meritAid === '1' || req.query.meritAid === 'true';
      const minNetPrice = parseOptionalNumber(req.query.minNetPrice);
      const maxNetPrice = parseOptionalNumber(req.query.maxNetPrice);
      const minAvgAid = parseOptionalNumber(req.query.minAvgAid);
      const majorRankingSourceRaw =
        typeof req.query.majorRankingSource === 'string'
          ? req.query.majorRankingSource.trim().toUpperCase()
          : '';
      const majorRankingSource = VALID_MAJOR_RANKING_SOURCES.has(
        majorRankingSourceRaw as SubjectRankingSource
      )
        ? (majorRankingSourceRaw as SubjectRankingSource)
        : null;
      const majorCategory =
        typeof req.query.majorCategory === 'string' && req.query.majorCategory.trim()
          ? req.query.majorCategory.trim().toUpperCase()
          : 'OVERALL';
      const rawSort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'default';
      const sortByRaw = typeof req.query.sortBy === 'string' ? req.query.sortBy.trim() : '';
      const sortByRules = parseSortByParam(sortByRaw);
      const sortKey =
        rawSort === 'major_rank_asc'
          ? 'major_rank_asc'
          : Object.hasOwn(SORT_SQL, rawSort)
            ? rawSort
            : 'default';
      const activeRankColumn = resolveActiveRankColumn(sortKey, sortByRules);
      const MAX_AUTH_EXPLORE_PAGE = 100;
      const page = Math.min(
        MAX_AUTH_EXPLORE_PAGE,
        Math.max(1, Math.floor(parseOptionalNumber(req.query.page) ?? 1)),
      );
      const pageSize = Math.min(25, Math.max(1, Math.floor(parseOptionalNumber(req.query.pageSize) ?? 24)));
      if (page > 10) {
        const authedUser = await resolveActiveExploreUser(req);
        if (!authedUser) {
          return res.status(403).json({
            error: 'ANONYMOUS_PAGINATION_LIMIT',
            message: 'Anonymous browsing is limited to the first 10 pages. Please sign in or refine your filters.',
            maxAnonymousPage: 10,
          });
        }
      }
      const bg = parseBackgroundFromQuery(req.query);

      const filterInput: ExploreWhereFilters = {
        country,
        q,
        state: stateRaw,
        region: regionRaw,
        control: controlRaw,
        usnCategory: usnCategoryRaw,
        cip: cipRaw,
        minCoa,
        maxCoa,
        acceptMin,
        acceptMax,
        acceptTier: acceptTierRaw,
        satMin,
        satMax,
        actMin,
        actMax,
        size: sizeRaw,
        nicheGrade: nicheGradeRaw,
        gradRateMin,
        retentionMin,
        rankMax,
        rankColumn: activeRankColumn,
        onlyRanked,
        princetonTopic: princetonTopicList.length > 0 ? princetonTopicList : null,
        aidPerspective,
        aidPolicy: aidPolicyList.length > 0 ? aidPolicyList : null,
        meritAid: meritAid ? true : null,
        minNetPrice,
        maxNetPrice,
        minAvgAid,
      };

      const where = await buildExploreWhereClause(filterInput, getCip2UnitMap);

      if (where.emptyShortCircuit) {
        return res.json({
          items: [],
          pagination: { page, pageSize, total: 0, totalPages: 1 },
          facets: createEmptyLiveFacets(),
        });
      }

      const hasAnyAidFilter = Boolean(
        aidPolicyList.length > 0 ||
          meritAid ||
          minNetPrice !== null ||
          maxNetPrice !== null ||
          minAvgAid !== null
      );

      const [coaBaseWhere, aidPolicyBaseWhere, aidCoverageBaseWhere] = await Promise.all([
        minCoa !== null || maxCoa !== null
          ? buildExploreWhereClause({ ...filterInput, minCoa: null, maxCoa: null }, getCip2UnitMap)
          : Promise.resolve(where),
        aidPolicyList.length > 0
          ? buildExploreWhereClause({ ...filterInput, aidPolicy: null }, getCip2UnitMap)
          : Promise.resolve(where),
        hasAnyAidFilter
          ? buildExploreWhereClause(
              {
                ...filterInput,
                aidPolicy: null,
                meritAid: null,
                minNetPrice: null,
                maxNetPrice: null,
                minAvgAid: null,
              },
              getCip2UnitMap
            )
          : Promise.resolve(where),
      ]);

      const { whereSql, params } = where;
      const offset = (page - 1) * pageSize;

      const [countRes, facets, coaDistribution] = await Promise.all([
        pool.query<{ total: string }>(
          `SELECT COUNT(*)::text AS total FROM "UniversityUndergradProfile" p WHERE ${whereSql}`,
          params
        ),
        computeLiveFacets(whereSql, params, activeRankColumn, aidPolicyBaseWhere, aidCoverageBaseWhere),
        coaBaseWhere.emptyShortCircuit
          ? Promise.resolve({
              min: null,
              max: null,
              actualMin: null,
              actualMax: null,
              step: 1000,
              bins: [],
            })
          : computeCoaDistribution(coaBaseWhere.whereSql, coaBaseWhere.params),
      ]);
      facets.coaDistribution = coaDistribution;
      const total = Number(countRes.rows[0]?.total ?? 0);
      const totalPages = Math.max(1, Math.ceil(total / pageSize));

      const cip2ForMajorJoin = /^\d{2}$/.test(cipRaw) ? cipRaw : null;
      const sortByRequestsMajor = sortByRules.some((r) => r.field === 'majorRank');
      const shouldJoinMajor = Boolean(
        majorRankingSource || ((sortKey === 'major_rank_asc' || sortByRequestsMajor) && cip2ForMajorJoin)
      );

      const queryParams: unknown[] = [...params];
      let majorJoinSql = '';
      let majorSelectSql = '';

      if (shouldJoinMajor) {
        const mrConditions: string[] = [];
        if (majorRankingSource) {
          const srcIdx = queryParams.push(majorRankingSource);
          mrConditions.push(`mr_sub."source" = $${srcIdx}`);
        }
        if (cip2ForMajorJoin) {
          const cipIdx = queryParams.push(cip2ForMajorJoin);
          mrConditions.push(`mr_sub."cip2" = $${cipIdx}`);
        }
        const catIdx = queryParams.push(majorCategory);
        mrConditions.push(`mr_sub."category" = $${catIdx}`);

        majorJoinSql = `
          LEFT JOIN (
            SELECT DISTINCT ON (mr_sub."universityId")
              mr_sub."universityId",
              mr_sub."source",
              mr_sub."category",
              mr_sub."sourceSubjectName",
              mr_sub."degreeScope",
              mr_sub."cip2",
              mr_sub."standardMajorId",
              mr_sub."rankInteger",
              mr_sub."rankUpper",
              mr_sub."rankDisplay",
              mr_sub."tieCount",
              mr_sub."totalRanked",
              mr_sub."year",
              mr_sub."snapshotDate",
              mr_sub."verificationId"
            FROM "MajorRanking" mr_sub
            WHERE ${mrConditions.join(' AND ')}
            ORDER BY mr_sub."universityId", mr_sub."year" DESC, mr_sub."rankInteger" ASC
          ) mr ON mr."universityId" = p."universityId"
        `;
        majorSelectSql = `,
          mr."source" AS "mr_source",
          mr."category" AS "mr_category",
          mr."sourceSubjectName" AS "mr_sourceSubjectName",
          mr."degreeScope" AS "mr_degreeScope",
          mr."cip2" AS "mr_cip2",
          mr."standardMajorId" AS "mr_standardMajorId",
          mr."rankInteger" AS "mr_rankInteger",
          mr."rankUpper" AS "mr_rankUpper",
          mr."rankDisplay" AS "mr_rankDisplay",
          mr."tieCount" AS "mr_tieCount",
          mr."totalRanked" AS "mr_totalRanked",
          mr."year" AS "mr_year",
          mr."snapshotDate" AS "mr_snapshotDate",
          mr."verificationId" AS "mr_verificationId"
        `;
      }

      let orderBySql: string;
      const multiSortSql =
        sortByRules.length > 0 ? buildMultiSortOrderBySql(sortByRules, shouldJoinMajor) : null;
      if (multiSortSql) {
        orderBySql = multiSortSql;
      } else if (sortKey === 'major_rank_asc' && shouldJoinMajor) {
        orderBySql = 'mr."rankInteger" ASC NULLS LAST, p."rankingUsNews" ASC NULLS LAST, p."nameEn" ASC';
      } else if (princetonTopicList.length > 0 && sortKey === 'default') {
        const topicOrderIdx = queryParams.push(princetonTopicList);
        orderBySql = `(
          SELECT MIN((elem->>'rank')::int)
          FROM jsonb_array_elements(COALESCE(p."princetonReviewBadges", '[]'::jsonb)) elem
          WHERE elem->>'listKey' = ANY($${topicOrderIdx}::text[])
        ) ASC NULLS LAST, p."rankingUsNews" ASC NULLS LAST, p."nameEn" ASC`;
      } else {
        orderBySql = Object.hasOwn(SORT_SQL, sortKey) ? SORT_SQL[sortKey] : SORT_SQL.default;
      }

      const limitIdx = queryParams.push(pageSize);
      const offsetIdx = queryParams.push(offset);

      type ProfileWithOptionalMajorRow = ProfileDbRow & {
        mr_source?: string | null;
        mr_category?: string | null;
        mr_sourceSubjectName?: string | null;
        mr_degreeScope?: string | null;
        mr_cip2?: string | null;
        mr_standardMajorId?: string | null;
        mr_rankInteger?: number | null;
        mr_rankUpper?: number | null;
        mr_rankDisplay?: string | null;
        mr_tieCount?: number | null;
        mr_totalRanked?: number | null;
        mr_year?: number | null;
        mr_snapshotDate?: Date | string | null;
        mr_verificationId?: string | null;
      };

      const rowsRes = await pool.query<ProfileWithOptionalMajorRow>(
        `SELECT ${PROFILE_SELECT_COLS}${majorSelectSql}
         FROM "UniversityUndergradProfile" p
         ${majorJoinSql}
         WHERE ${whereSql}
         ORDER BY ${orderBySql}
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        queryParams
      );

      res.json({
        items: rowsRes.rows.map((r) => {
          const matchedMajorRanking: MajorRankingItem | null | undefined = shouldJoinMajor
            ? r.mr_source && r.mr_rankInteger != null && r.mr_year != null && r.mr_verificationId
              ? mapMajorRankingRow({
                  universityId: r.universityId,
                  source: r.mr_source,
                  category: r.mr_category ?? 'OVERALL',
                  sourceSubjectName: r.mr_sourceSubjectName ?? '',
                  degreeScope: r.mr_degreeScope ?? 'UNDERGRAD',
                  cip2: r.mr_cip2 ?? null,
                  standardMajorId: r.mr_standardMajorId ?? null,
                  rankInteger: r.mr_rankInteger,
                  rankUpper: r.mr_rankUpper ?? null,
                  rankDisplay: r.mr_rankDisplay ?? null,
                  tieCount: r.mr_tieCount ?? 0,
                  totalRanked: r.mr_totalRanked ?? null,
                  year: r.mr_year,
                  snapshotDate: r.mr_snapshotDate ?? null,
                  verificationId: r.mr_verificationId,
                })
              : null
            : undefined;
          return mapProfileRow(r, bg, matchedMajorRanking);
        }),
        pagination: { page, pageSize, total, totalPages },
        facets,
      });
    } catch (err) {
      console.error('[Explore] Failed to query universities:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  router.get('/universities/:universityId', exploreCatalogRateLimiter, async (req, res) => {
    try {
      const { universityId } = req.params;
      const bg = parseBackgroundFromQuery(req.query);

      const profileRes = await pool.query<ProfileDbRow>(
        `SELECT ${PROFILE_SELECT_COLS}
         FROM "UniversityUndergradProfile" p
         WHERE p."universityId" = $1`,
        [universityId]
      );

      const profileRow = profileRes.rows[0];
      if (!profileRow) {
        return res.status(404).json({ error: 'NOT_FOUND' });
      }

      const programs: ExploreProgramItem[] = [];
      let programReleaseKey: string | null = null;
      let programAcademicYear: string | null = null;
      if (profileRow.unitId) {
        const programRes = await pool.query<{
          cipCode: string;
          displayTitle: string;
          completionsTotal: number | null;
          standardMajorId: string | null;
          standardMajorName: string | null;
          standardMajorNameZh: string | null;
          releaseKey: string | null;
        }>(
          `SELECT
            pf."cipCode",
            ${RESOLVED_PROGRAM_TITLE_SQL} AS "displayTitle",
            pf."completionsTotal",
            pf."standardMajorId",
            m."nameEn" AS "standardMajorName",
            m."nameZh" AS "standardMajorNameZh",
            pf."releaseKey"
           FROM "InstitutionProgramField" pf
           LEFT JOIN "CipCode" c ON c."code" = pf."cipCode"
           LEFT JOIN "Major" m ON m.id = pf."standardMajorId"
           WHERE pf."unitId" = $1
             AND pf."degreeLevel" = 'BACHELOR'
             AND LEFT(pf."cipCode", 2) <> '99'
           ORDER BY pf."completionsTotal" DESC NULLS LAST, "displayTitle" ASC`,
          [profileRow.unitId]
        );

        const sixDigitRows = programRes.rows.filter((r) => r.cipCode.length === 7);
        const chosenRows = sixDigitRows.length > 0 ? sixDigitRows : programRes.rows;

        const progReleases = splitAndSortReleaseKeys(
          chosenRows
            .map((r) => r.releaseKey)
            .filter((rk): rk is string => typeof rk === 'string' && rk.trim().length > 0)
        );
        if (progReleases.length > 0) {
          programReleaseKey = progReleases.join(' + ');
          programAcademicYear = deriveAcademicYearLabel(programReleaseKey);
        }

        for (const r of chosenRows) {
          const family = getCip2Label(r.cipCode);
          programs.push({
            cipCode: r.cipCode,
            cip2: family.code,
            displayTitle: r.displayTitle,
            familyNameEn: family.nameEn,
            familyNameZh: family.nameZh,
            completionsTotal: r.completionsTotal,
            standardMajorId: r.standardMajorId,
            standardMajorName: r.standardMajorName,
            standardMajorNameZh: r.standardMajorNameZh,
          });
        }
      }

      const cdsHighlights: CdsHighlight[] = [];
      if (profileRow.hasCdsData && profileRow.unitId) {
        const cdsCode = Object.hasOwn(UNIT_ID_TO_CDS_CODE, profileRow.unitId)
          ? UNIT_ID_TO_CDS_CODE[profileRow.unitId]
          : undefined;
        if (cdsCode) {
          const targetPaths = CDS_HIGHLIGHT_META.map((m) => m.path);
          const cdsRes = await pool.query<{
            canonical_path: string;
            value_text: string | null;
            value_number: string | null;
            academic_year: string;
          }>(
            `SELECT v.canonical_path, v.value_text, v.value_number::text AS value_number, d.academic_year
             FROM cds_values v
             JOIN cds_documents d ON d.id = v.document_id
             JOIN institutions i ON i.id = d.institution_id
             WHERE i.code = $1
               AND v.canonical_path = ANY($2::text[])`,
            [cdsCode, targetPaths]
          );

          const byPath = new Map(cdsRes.rows.map((r) => [r.canonical_path, r]));
          for (const meta of CDS_HIGHLIGHT_META) {
            const hit = byPath.get(meta.path);
            if (!hit) continue;
            const formatted = formatCdsValue(meta.path, hit.value_text, hit.value_number);
            if (!formatted) continue;
            cdsHighlights.push({
              section: meta.section,
              path: meta.path,
              labelEn: meta.labelEn,
              labelZh: meta.labelZh,
              value: formatted,
              academicYear: hit.academic_year,
            });
          }
        }
      }

      const [lineageRes, majorRankingRes] = await Promise.all([
        pool.query<LineageDbRow>(
          `SELECT
            "universityId", "source", "category", "year", "rankInteger", "rankUpper",
            "rankDisplay", "letterGrade", "score", "totalRanked", "tieCount",
            "reviewCount", "isGlobal", "verificationId", "metadataJson"
           FROM "UniversityRankingLineage"
           WHERE "universityId" = $1 AND "isVerified" = true
           ORDER BY "source" ASC, "year" DESC, "rankInteger" ASC`,
          [universityId]
        ),
        pool.query<MajorRankingDbRow>(
          `SELECT
            "universityId", "source", "category", "sourceSubjectName", "degreeScope",
            "cip2", "standardMajorId", "rankInteger", "rankUpper", "rankDisplay",
            "tieCount", "totalRanked", "year", "snapshotDate", "verificationId"
           FROM "MajorRanking"
           WHERE "universityId" = $1
           ORDER BY "source" ASC, "year" DESC,
             CASE WHEN "category" = 'OVERALL' THEN 0 ELSE 1 END,
             "rankInteger" ASC`,
          [universityId]
        ),
      ]);

      const mapped = mapProfileRow(profileRow, bg);
      const detail: ExploreUniversityDetail = {
        ...mapped,
        provenance: {
          ...mapped.provenance,
          programReleaseKey,
          programAcademicYear,
        },
        programs,
        cdsHighlights,
        rankingLineages: lineageRes.rows.map(mapLineageRow),
        majorRankings: majorRankingRes.rows.map(mapMajorRankingRow),
      };
      res.json(detail);
    } catch (err) {
      console.error('[Explore] Failed to load university detail:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  async function hydrateCompareItems(
    uniqueIds: string[],
    bg: StudentBackground | null,
    maxProgramsPerUni = 8,
    intendedCip?: string | null
  ): Promise<ExploreCompareItem[]> {
    if (uniqueIds.length === 0) return [];
    const safeMaxPrograms = Math.max(1, Math.min(20, Math.floor(maxProgramsPerUni)));
    const normalizedCip =
      typeof intendedCip === 'string' && /^\d{2}$/.test(intendedCip.trim())
        ? intendedCip.trim()
        : bg?.intendedCip && /^\d{2}$/.test(bg.intendedCip.trim())
          ? bg.intendedCip.trim()
          : null;

    const [profilesRes, lineagesRes, majorRankingsRes] = await Promise.all([
      pool.query<ProfileDbRow>(
        `SELECT ${PROFILE_SELECT_COLS}
         FROM "UniversityUndergradProfile" p
         WHERE p."universityId" = ANY($1::text[])`,
        [uniqueIds]
      ),
      pool.query<LineageDbRow>(
        `SELECT
          "universityId", "source", "category", "year", "rankInteger", "rankUpper",
          "rankDisplay", "letterGrade", "score", "totalRanked", "tieCount",
          "reviewCount", "isGlobal", "verificationId", "metadataJson"
         FROM "UniversityRankingLineage"
         WHERE "universityId" = ANY($1::text[]) AND "isVerified" = true
         ORDER BY "year" DESC, "rankInteger" ASC`,
        [uniqueIds]
      ),
      pool.query<MajorRankingDbRow>(
        `SELECT
          "universityId", "source", "category", "sourceSubjectName", "degreeScope",
          "cip2", "standardMajorId", "rankInteger", "rankUpper", "rankDisplay",
          "tieCount", "totalRanked", "year", "snapshotDate", "verificationId"
         FROM "MajorRanking"
         WHERE "universityId" = ANY($1::text[])
         ORDER BY "year" DESC,
           CASE WHEN "category" = 'OVERALL' THEN 0 ELSE 1 END,
           "rankInteger" ASC`,
        [uniqueIds]
      ),
    ]);

    const profileById = new Map(profilesRes.rows.map((r) => [r.universityId, r]));
    const unitIds = profilesRes.rows.map((r) => r.unitId).filter((u): u is string => Boolean(u));

    const lineagesByUni = new Map<string, RankingSnapshot[]>();
    for (const r of lineagesRes.rows) {
      const list = lineagesByUni.get(r.universityId) ?? [];
      list.push(mapLineageRow(r));
      lineagesByUni.set(r.universityId, list);
    }

    const majorRankingsByUni = new Map<string, MajorRankingItem[]>();
    for (const r of majorRankingsRes.rows) {
      const list = majorRankingsByUni.get(r.universityId) ?? [];
      list.push(mapMajorRankingRow(r));
      majorRankingsByUni.set(r.universityId, list);
    }

    const programsByUnit = new Map<string, ExploreProgramItem[]>();
    if (unitIds.length > 0) {
      const progRes = await pool.query<{
        unitId: string;
        cipCode: string;
        displayTitle: string;
        completionsTotal: number | null;
        standardMajorId: string | null;
        standardMajorName: string | null;
        standardMajorNameZh: string | null;
      }>(
        `SELECT * FROM (
          SELECT
            pf."unitId",
            pf."cipCode",
            ${RESOLVED_PROGRAM_TITLE_SQL} AS "displayTitle",
            pf."completionsTotal",
            pf."standardMajorId",
            m."nameEn" AS "standardMajorName",
            m."nameZh" AS "standardMajorNameZh",
            ROW_NUMBER() OVER (
              PARTITION BY pf."unitId"
              ORDER BY
                CASE WHEN LENGTH(pf."cipCode") = 7 THEN 0 ELSE 1 END,
                pf."completionsTotal" DESC NULLS LAST,
                ${RESOLVED_PROGRAM_TITLE_SQL} ASC
            ) AS rn
          FROM "InstitutionProgramField" pf
          LEFT JOIN "CipCode" c ON c."code" = pf."cipCode"
          LEFT JOIN "Major" m ON m.id = pf."standardMajorId"
          WHERE pf."unitId" = ANY($1::text[])
            AND pf."degreeLevel" = 'BACHELOR'
            AND LEFT(pf."cipCode", 2) <> '99'
        ) ranked
        WHERE rn <= $2`,
        [unitIds, safeMaxPrograms]
      );

      for (const r of progRes.rows) {
        const family = getCip2Label(r.cipCode);
        const list = programsByUnit.get(r.unitId) ?? [];
        list.push({
          cipCode: r.cipCode,
          cip2: family.code,
          displayTitle: r.displayTitle,
          familyNameEn: family.nameEn,
          familyNameZh: family.nameZh,
          completionsTotal: r.completionsTotal,
          standardMajorId: r.standardMajorId,
          standardMajorName: r.standardMajorName,
          standardMajorNameZh: r.standardMajorNameZh,
        });
        programsByUnit.set(r.unitId, list);
      }
    }

    const items: ExploreCompareItem[] = [];
    for (const id of uniqueIds) {
      const row = profileById.get(id);
      if (!row) continue;
      const mapped = mapProfileRow(row, bg);
      const rawMajorRankings = majorRankingsByUni.get(id) ?? [];
      const sortedMajorRankings = normalizedCip
        ? [...rawMajorRankings].sort((a, b) => {
            const aMatch = a.cip2 === normalizedCip ? 0 : 1;
            const bMatch = b.cip2 === normalizedCip ? 0 : 1;
            if (aMatch !== bMatch) return aMatch - bMatch;
            return a.rankInteger - b.rankInteger;
          })
        : rawMajorRankings;

      const overallSnapshots =
        lineagesByUni.get(id) ??
        (mapped.rankingsSummary
          ? (Object.values(mapped.rankingsSummary).filter(Boolean) as RankingSnapshot[])
          : []);

      const divergences = detectRankingDivergences({
        overallSnapshots,
        majorRankings: sortedMajorRankings,
        targetCip: normalizedCip,
      });

      items.push({
        ...mapped,
        topPrograms: row.unitId ? programsByUnit.get(row.unitId) ?? [] : [],
        majorRankings: sortedMajorRankings,
        divergences,
      });
    }
    return items;
  }

  const MAX_COMPARE_SCHOOLS = 6;
  const SHORTLIST_TTL_MS = 90 * 24 * 60 * 60 * 1000;
  const SHORTLIST_VIEW_DEDUPE_MS = 10 * 60 * 1000;
  const shortlistViewDedupe = new Map<string, number>();
  const pendingShortlistViews = new Map<string, number>();
  let shortlistFlushTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleShortlistViewFlush(): void {
    if (shortlistFlushTimer) return;
    shortlistFlushTimer = setTimeout(() => {
      shortlistFlushTimer = null;
      if (pendingShortlistViews.size === 0) return;
      const entries = Array.from(pendingShortlistViews.entries());
      pendingShortlistViews.clear();
      for (const [tok, delta] of entries) {
        if (delta <= 0) continue;
        void writePool
          .query(
            `UPDATE "SharedShortlistSnapshot"
             SET "viewCount" = "viewCount" + $2
             WHERE "token" = $1 AND "revokedAt" IS NULL`,
            [tok, delta]
          )
          .catch((err) => {
            console.warn('[Explore] Async shortlist viewCount flush failed:', err);
          });
      }
    }, 50);
    if (typeof shortlistFlushTimer.unref === 'function') {
      shortlistFlushTimer.unref();
    }
  }

  async function shouldRecordShortlistView(token: string, clientIpKey: string): Promise<boolean> {
    const redis = getSecurityRedis();
    if (redis) {
      try {
        const res = await redis.set(
          `explore:shortlist:view:${token}:${clientIpKey}`,
          '1',
          'EX',
          Math.floor(SHORTLIST_VIEW_DEDUPE_MS / 1000),
          'NX'
        );
        return res === 'OK';
      } catch {
        // Fall back to bounded in-memory dedupe when Redis is unreachable.
      }
    }
    const now = Date.now();
    const dedupeKey = `${token}:${clientIpKey}`;
    const existingExpiry = shortlistViewDedupe.get(dedupeKey);
    if (existingExpiry && existingExpiry > now) {
      return false;
    }
    if (shortlistViewDedupe.size >= 5000) {
      for (const [k, exp] of shortlistViewDedupe.entries()) {
        if (exp <= now || shortlistViewDedupe.size >= 4500) {
          shortlistViewDedupe.delete(k);
        }
        if (shortlistViewDedupe.size < 4500) break;
      }
    }
    shortlistViewDedupe.set(dedupeKey, now + SHORTLIST_VIEW_DEDUPE_MS);
    return true;
  }

  function readRequestCookie(req: express.Request, name: string): string | null {
    const rawCookie = req.headers.cookie;
    if (!rawCookie || typeof rawCookie !== 'string') return null;
    for (const part of rawCookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      if (part.slice(0, idx).trim() === name) {
        const rawVal = part.slice(idx + 1).trim();
        try {
          return decodeURIComponent(rawVal);
        } catch {
          return rawVal;
        }
      }
    }
    return null;
  }

  function getFeedbackCookieSecret(): string {
    return process.env.BETTER_AUTH_SECRET?.trim() || 'dev-shortlist-feedback-secret';
  }

  function signFeedbackActorId(actorId: string): string {
    const mac = crypto
      .createHmac('sha256', getFeedbackCookieSecret())
      .update(actorId)
      .digest('hex')
      .slice(0, 32);
    return `${actorId}.${mac}`;
  }

  function verifyFeedbackActorCookie(raw: string | null): string | null {
    if (!raw || typeof raw !== 'string') return null;
    const dotIdx = raw.lastIndexOf('.');
    if (dotIdx <= 0) return null;
    const actorId = raw.slice(0, dotIdx);
    const sig = raw.slice(dotIdx + 1);
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(actorId) || !/^[a-f0-9]{32}$/.test(sig)) {
      return null;
    }
    const expected = crypto
      .createHmac('sha256', getFeedbackCookieSecret())
      .update(actorId)
      .digest('hex')
      .slice(0, 32);
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    return actorId;
  }

  router.get('/compare', exploreCatalogRateLimiter, async (req, res) => {
    try {
      const idsRaw = typeof req.query.ids === 'string' ? req.query.ids : '';
      const uniqueIds = Array.from(
        new Set(
          idsRaw
            .split(',')
            .map((id) => id.trim().slice(0, 80))
            .filter((id) => id.length > 0)
        )
      ).slice(0, MAX_COMPARE_SCHOOLS);

      if (uniqueIds.length === 0) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'At least one universityId is required in ids' });
      }

      const bg = parseBackgroundFromQuery(req.query);
      const intendedCip =
        typeof req.query.intendedCip === 'string' ? req.query.intendedCip.trim().slice(0, 20) : null;
      const items = await hydrateCompareItems(uniqueIds, bg, MAX_COMPARE_SCHOOLS, intendedCip);
      res.json({ items });
    } catch (err) {
      console.error('[Explore] Failed to compare universities (GET):', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  router.post('/compare', exploreCatalogRateLimiter, async (req, res) => {
    try {
      const body = req.body as {
        universityIds?: unknown;
        background?: StudentBackground;
        intendedCip?: unknown;
      };
      if (!Array.isArray(body?.universityIds)) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'universityIds must be an array' });
      }

      const uniqueIds = Array.from(
        new Set(
          body.universityIds
            .filter((id): id is string => typeof id === 'string')
            .map((id) => id.trim().slice(0, 80))
            .filter((id) => id.length > 0)
        )
      ).slice(0, MAX_COMPARE_SCHOOLS);

      if (uniqueIds.length === 0) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'At least one universityId is required' });
      }

      const bg: StudentBackground | null =
        body.background &&
        (body.background.sat != null || body.background.act != null || body.background.annualBudgetUsd != null)
          ? {
              sat: parseOptionalNumber(body.background.sat),
              act: parseOptionalNumber(body.background.act),
              annualBudgetUsd: parseOptionalNumber(body.background.annualBudgetUsd),
              intendedCip:
                typeof body.background.intendedCip === 'string'
                  ? body.background.intendedCip.trim().slice(0, 20)
                  : null,
              sensitivity: parseSensitivity(body.background.sensitivity),
            }
          : null;

      const intendedCip =
        typeof body.intendedCip === 'string'
          ? body.intendedCip.trim().slice(0, 20)
          : typeof body.background?.intendedCip === 'string'
            ? body.background.intendedCip.trim().slice(0, 20)
            : null;

      const items = await hydrateCompareItems(uniqueIds, bg, MAX_COMPARE_SCHOOLS, intendedCip);
      res.json({ items });
    } catch (err) {
      console.error('[Explore] Failed to compare universities:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  router.post('/shortlists/share', exploreWriteRateLimiter, requireAltcha, async (req, res) => {
    try {
      const body = req.body as Partial<CreateSharedShortlistRequest> | null;
      if (!body || !Array.isArray(body.items)) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'items must be a non-empty array' });
      }

      const sanitizedItems = sanitizeShortlistItems(body.items);
      if (sanitizedItems.length === 0) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'At least one valid universityId is required' });
      }

      const candidateIds = sanitizedItems.map((item) => item.universityId);
      const existingRes = await pool.query<{ universityId: string }>(
        `SELECT "universityId" FROM "UniversityUndergradProfile" WHERE "universityId" = ANY($1::text[])`,
        [candidateIds]
      );
      const existingSet = new Set(existingRes.rows.map((r) => r.universityId));
      const validItems = sanitizedItems.filter((item) => existingSet.has(item.universityId));

      if (validItems.length === 0) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'No valid universities found in items' });
      }

      const rawTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 80) : '';
      const title = rawTitle.length > 0 ? rawTitle : '美国本科选校讨论单';
      const rawSummary = typeof body.familySummary === 'string' ? body.familySummary.trim().slice(0, 500) : '';
      const familySummary = rawSummary.length > 0 ? rawSummary : null;
      const background = sanitizeShortlistBackground(body.background);

      const creatorUser = await resolveActiveExploreUser(req);
      const creatorUserId = creatorUser?.id ?? null;

      const id = crypto.randomUUID();
      const token = crypto.randomBytes(16).toString('base64url');
      const revokeSecret = crypto.randomBytes(16).toString('base64url');
      const revokeTokenHash = crypto.createHash('sha256').update(revokeSecret).digest('hex');
      const expiresAt = new Date(Date.now() + SHORTLIST_TTL_MS);

      const insertRes = await writePool.query<{ createdAt: Date | string }>(
        `INSERT INTO "SharedShortlistSnapshot"
           ("id", "token", "title", "familySummary", "backgroundJson", "itemsJson", "creatorUserId", "revokeTokenHash", "expiresAt")
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)
         RETURNING "createdAt"`,
        [
          id,
          token,
          title,
          familySummary,
          background ? JSON.stringify(background) : null,
          JSON.stringify(validItems),
          creatorUserId,
          revokeTokenHash,
          expiresAt,
        ]
      );

      res.cookie(`cf_shortlist_revoke_${token}`, revokeSecret, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/api/explore/shortlists',
        maxAge: SHORTLIST_TTL_MS,
      });

      const createdAtRaw = insertRes.rows[0]?.createdAt;
      const createdAt =
        createdAtRaw instanceof Date ? createdAtRaw.toISOString() : String(createdAtRaw ?? new Date().toISOString());

      const response: CreateSharedShortlistResponse = {
        token,
        sharePath: `/share/${token}`,
        title,
        itemCount: validItems.length,
        createdAt,
      };
      res.status(201).json(response);
    } catch (err) {
      console.error('[Explore] Failed to create shared shortlist:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  const parseReactionKind = (raw: unknown): FamilyReactionKind | null => {
    if (raw === 'LIKE' || raw === 'QUESTION' || raw === 'OVER_BUDGET') {
      return raw;
    }
    return null;
  };

  const isSafeRecordKey = (key: string): boolean =>
    key !== '__proto__' && key !== 'constructor' && key !== 'prototype';

  const sanitizeAuthorName = (raw: unknown): string => {
    if (typeof raw !== 'string') return '';
    return raw
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 24);
  };

  const sanitizeFeedbackCommentBody = (raw: unknown): string => {
    if (typeof raw !== 'string') return '';
    return raw
      .replace(/https?:\/\/\S+/gi, '[link removed]')
      .replace(/\bIPEDS\b/gi, 'Dept. of Ed. Data')
      .replace(/\r\n?/g, '\n')
      .trim()
      .slice(0, 240);
  };

  const sanitizeSharedShortlistFeedback = (raw: unknown): SharedShortlistFeedback => {
    const empty: SharedShortlistFeedback = {
      reactionsByUniversity: {},
      comments: [],
    };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return empty;
    }
    const obj = raw as Record<string, unknown>;
    const rawReactions =
      obj.reactionsByUniversity &&
      typeof obj.reactionsByUniversity === 'object' &&
      !Array.isArray(obj.reactionsByUniversity)
        ? (obj.reactionsByUniversity as Record<string, unknown>)
        : {};

    const reactionsByUniversity: Record<string, FamilyReactionEntry[]> = {};
    for (const [uniId, list] of Object.entries(rawReactions)) {
      const cleanUniId = typeof uniId === 'string' ? uniId.trim().slice(0, 80) : '';
      if (!cleanUniId || !isSafeRecordKey(cleanUniId) || !Array.isArray(list)) continue;
      const cleanedEntries: FamilyReactionEntry[] = [];
      for (const entry of list) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const rec = entry as Record<string, unknown>;
        const authorName = sanitizeAuthorName(rec.authorName);
        const reaction = parseReactionKind(rec.reaction);
        if (!authorName || !reaction) continue;
        const clientId =
          typeof rec.clientId === 'string' && rec.clientId.trim()
            ? rec.clientId.trim().slice(0, 64)
            : authorName;
        const updatedAt =
          typeof rec.updatedAt === 'string' && rec.updatedAt.trim()
            ? rec.updatedAt.trim().slice(0, 64)
            : new Date().toISOString();
        cleanedEntries.push({ authorName, clientId, reaction, updatedAt });
        if (cleanedEntries.length >= 80) break;
      }
      if (cleanedEntries.length > 0) {
        reactionsByUniversity[cleanUniId] = cleanedEntries;
      }
    }

    const comments: FamilyCommentEntry[] = [];
    if (Array.isArray(obj.comments)) {
      for (const entry of obj.comments) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const rec = entry as Record<string, unknown>;
        const authorName = sanitizeAuthorName(rec.authorName);
        const body = sanitizeFeedbackCommentBody(rec.body);
        if (!authorName || !body) continue;
        const id =
          typeof rec.id === 'string' && rec.id.trim()
            ? rec.id.trim().slice(0, 64)
            : crypto.randomUUID();
        const universityId =
          typeof rec.universityId === 'string' && rec.universityId.trim()
            ? rec.universityId.trim().slice(0, 80)
            : null;
        const createdAt =
          typeof rec.createdAt === 'string' && rec.createdAt.trim()
            ? rec.createdAt.trim().slice(0, 64)
            : new Date().toISOString();
        comments.push({ id, universityId, authorName, body, createdAt });
        if (comments.length >= 100) break;
      }
    }

    return { reactionsByUniversity, comments };
  };

  router.get('/shortlists/:token', exploreCatalogRateLimiter, async (req, res) => {
    try {
      const token = typeof req.params.token === 'string' ? req.params.token.trim() : '';
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(token)) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid share token' });
      }

      const snapRes = await pool.query<{
        token: string;
        title: string;
        familySummary: string | null;
        backgroundJson: unknown;
        itemsJson: unknown;
        feedbackJson: unknown;
        viewCount: number;
        createdAt: Date | string;
      }>(
        `SELECT "token", "title", "familySummary", "backgroundJson", "itemsJson", "feedbackJson", "viewCount", "createdAt"
         FROM "SharedShortlistSnapshot"
         WHERE "token" = $1
           AND "revokedAt" IS NULL
           AND ("expiresAt" IS NULL OR "expiresAt" > NOW())`,
        [token]
      );

      if (snapRes.rows.length === 0) {
        return res.status(404).json({ error: 'NOT_FOUND' });
      }

      const row = snapRes.rows[0];
      const clientIpKey = getClientRateLimitKey(req);
      const countView = await shouldRecordShortlistView(token, clientIpKey);
      if (countView) {
        pendingShortlistViews.set(token, (pendingShortlistViews.get(token) ?? 0) + 1);
        scheduleShortlistViewFlush();
      }

      const bg = sanitizeShortlistBackground(parseJsonSafe(row.backgroundJson));
      const storedItems = sanitizeShortlistItems(parseJsonSafe(row.itemsJson));
      const feedback = sanitizeSharedShortlistFeedback(parseJsonSafe(row.feedbackJson));
      const ids = storedItems.map((item) => item.universityId);
      const hydratedBase = await hydrateCompareItems(ids, bg, 5);
      const metaById = new Map(storedItems.map((item) => [item.universityId, item]));

      const items: SharedShortlistHydratedItem[] = hydratedBase.map((base) => {
        const meta = metaById.get(base.universityId);
        const manualTier = meta?.manualTier ?? null;
        const effectiveTier: AdmissionTier = manualTier ?? base.tierAssessment?.tier ?? 'UNRATED';
        return {
          ...base,
          manualTier,
          effectiveTier,
          note: meta?.note ?? '',
        };
      });

      const { tierSummary, balanceHintsZh, balanceHintsEn } = buildShortlistBalance(items, bg);
      const createdAt = row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt);
      const viewerClientId = verifyFeedbackActorCookie(
        readRequestCookie(req, 'cf_shortlist_fb_actor')
      );

      const response: SharedShortlistResponse = {
        token: row.token,
        title: row.title,
        familySummary: row.familySummary,
        background: bg,
        items,
        tierSummary,
        balanceHintsZh,
        balanceHintsEn,
        feedback,
        ...(viewerClientId ? { viewerClientId } : {}),
        viewCount: row.viewCount + (countView ? 1 : 0),
        createdAt,
      };
      res.json(response);
    } catch (err) {
      console.error('[Explore] Failed to load shared shortlist:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  router.delete('/shortlists/:token', exploreWriteRateLimiter, async (req, res) => {
    try {
      const token = typeof req.params.token === 'string' ? req.params.token.trim() : '';
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(token)) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid share token' });
      }

      const actor = await resolveActiveExploreUser(req);
      const headerSecret = req.get('x-shortlist-revoke-token')?.trim() || '';
      const cookieSecret = readRequestCookie(req, `cf_shortlist_revoke_${token}`) || '';
      const candidateSecret = headerSecret || cookieSecret;

      const snapRes = await pool.query<{
        id: string;
        creatorUserId: string | null;
        revokeTokenHash: string | null;
        revokedAt: Date | string | null;
      }>(
        `SELECT "id", "creatorUserId", "revokeTokenHash", "revokedAt"
         FROM "SharedShortlistSnapshot"
         WHERE "token" = $1`,
        [token]
      );

      if (snapRes.rows.length === 0) {
        return res.status(404).json({ error: 'NOT_FOUND' });
      }

      const row = snapRes.rows[0];
      const isAdmin = actor?.role?.toUpperCase() === 'ADMIN';
      const isCreator = Boolean(actor && row.creatorUserId && actor.id === row.creatorUserId);
      let hasValidRevokeSecret = false;
      if (candidateSecret && row.revokeTokenHash) {
        const candidateHash = crypto.createHash('sha256').update(candidateSecret).digest('hex');
        const a = Buffer.from(candidateHash, 'utf8');
        const b = Buffer.from(row.revokeTokenHash, 'utf8');
        hasValidRevokeSecret = a.length === b.length && crypto.timingSafeEqual(a, b);
      }

      if (!isAdmin && !isCreator && !hasValidRevokeSecret) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }

      if (!row.revokedAt) {
        await writePool.query(
          `UPDATE "SharedShortlistSnapshot"
           SET "revokedAt" = NOW()
           WHERE "id" = $1 AND "revokedAt" IS NULL`,
          [row.id]
        );
      }

      res.clearCookie(`cf_shortlist_revoke_${token}`, {
        path: '/api/explore/shortlists',
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
      });

      res.json({ revoked: true, alreadyRevoked: Boolean(row.revokedAt) });
    } catch (err) {
      console.error('[Explore] Failed to revoke shared shortlist:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  router.post(
    '/shortlists/:token/feedback',
    express.json({ limit: '16kb' }),
    exploreWriteRateLimiter,
    requireAltcha,
    async (req, res) => {
      const token = typeof req.params.token === 'string' ? req.params.token.trim() : '';
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(token)) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid share token' });
      }

      const body = req.body as Partial<SubmitSharedShortlistFeedbackRequest> | null;
      const action = body?.action === 'react' || body?.action === 'comment' ? body.action : null;
      const authorName = sanitizeAuthorName(body?.authorName);
      if (!action || !authorName) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'action and authorName are required',
        });
      }

      const rawUniId =
        typeof body?.universityId === 'string' && body.universityId.trim()
          ? body.universityId.trim().slice(0, 80)
          : null;
      if (rawUniId && !isSafeRecordKey(rawUniId)) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Invalid universityId',
        });
      }
      const reaction = action === 'react' ? parseReactionKind(body?.reaction) : null;
      const commentBody = action === 'comment' ? sanitizeFeedbackCommentBody(body?.body) : '';
      const existingCookieActor = verifyFeedbackActorCookie(
        readRequestCookie(req, 'cf_shortlist_fb_actor')
      );
      const mintedActor = existingCookieActor
        ? null
        : crypto.randomBytes(16).toString('base64url');
      const clientId = existingCookieActor ?? mintedActor!;

      if (action === 'react' && (!rawUniId || !reaction)) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'universityId and valid reaction are required for react action',
        });
      }
      if (action === 'comment' && !commentBody) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Non-empty comment body is required',
        });
      }

      const client = await writePool.connect();
      try {
        await client.query('BEGIN');
        const snapRes = await client.query<{
          itemsJson: unknown;
          feedbackJson: unknown;
        }>(
          `SELECT "itemsJson", "feedbackJson"
           FROM "SharedShortlistSnapshot"
           WHERE "token" = $1
             AND "revokedAt" IS NULL
             AND ("expiresAt" IS NULL OR "expiresAt" > NOW())
           FOR UPDATE`,
          [token]
        );

        if (snapRes.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'NOT_FOUND' });
        }

        const storedItems = sanitizeShortlistItems(parseJsonSafe(snapRes.rows[0].itemsJson));
        const validUniIds = new Set(storedItems.map((i) => i.universityId));
        if (rawUniId && !validUniIds.has(rawUniId)) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: 'VALIDATION_ERROR',
            message: 'universityId is not part of this shared shortlist',
          });
        }

        const feedback = sanitizeSharedShortlistFeedback(parseJsonSafe(snapRes.rows[0].feedbackJson));
        const nowIso = new Date().toISOString();

        if (action === 'react' && rawUniId && reaction) {
          const existingList = Object.hasOwn(feedback.reactionsByUniversity, rawUniId)
            ? feedback.reactionsByUniversity[rawUniId]
            : [];
          const existingIdx = existingList.findIndex(
            (r) => r.clientId === clientId && r.authorName === authorName
          );
          if (existingIdx >= 0 && existingList[existingIdx].reaction === reaction) {
            existingList.splice(existingIdx, 1);
          } else if (existingIdx >= 0) {
            existingList[existingIdx] = {
              authorName,
              clientId,
              reaction,
              updatedAt: nowIso,
            };
          } else {
            existingList.push({
              authorName,
              clientId,
              reaction,
              updatedAt: nowIso,
            });
          }
          if (existingList.length > 0) {
            feedback.reactionsByUniversity[rawUniId] = existingList.slice(-80);
          } else {
            delete feedback.reactionsByUniversity[rawUniId];
          }
        } else if (action === 'comment' && commentBody) {
          feedback.comments.push({
            id: crypto.randomUUID(),
            universityId: rawUniId,
            authorName,
            body: commentBody,
            createdAt: nowIso,
          });
          if (feedback.comments.length > 100) {
            feedback.comments = feedback.comments.slice(-100);
          }
        }

        await client.query(
          `UPDATE "SharedShortlistSnapshot"
           SET "feedbackJson" = $1::jsonb
           WHERE "token" = $2`,
          [JSON.stringify(feedback), token]
        );
        await client.query('COMMIT');
        if (mintedActor) {
          const signed = signFeedbackActorId(mintedActor);
          const secureFlag = process.env.NODE_ENV === 'production' ? '; Secure' : '';
          res.append(
            'Set-Cookie',
            `cf_shortlist_fb_actor=${signed}; Path=/api/explore/shortlists; HttpOnly; SameSite=Lax; Max-Age=7776000${secureFlag}`
          );
        }
        return res.json({ feedback, viewerClientId: clientId });
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[Explore] Failed to update shared shortlist feedback:', err);
        return res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
      } finally {
        client.release();
      }
    }
  );

  router.post(
    '/copilot/draft',
    express.json({ limit: '16kb' }),
    exploreCatalogRateLimiter,
    async (req, res) => {
      try {
        const body = (req.body ?? {}) as Partial<AiShortlistDraftRequest>;
        const criteria = sanitizeCriteria(body.criteria);
        const sanitizedBg = sanitizeShortlistBackground(body.background);
        const sensitivity = parseSensitivity(body.background?.sensitivity);
        const bg: StudentBackground | null = sanitizedBg
          ? sanitizedBg
          : sensitivity
            ? { sat: null, act: null, annualBudgetUsd: null, sensitivity }
            : null;

        const language =
          body.language === 'zh' || body.language === 'zht' || body.language === 'en'
            ? body.language
            : 'zh';
        const aidPerspective: AidPerspective | undefined =
          body.aidPerspective === 'international' || body.aidPerspective === 'domestic'
            ? body.aidPerspective
            : criteria.aidPerspective ?? undefined;
        const excludeUniversityIds = Array.isArray(body.excludeUniversityIds)
          ? body.excludeUniversityIds
              .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
              .map((id) => id.trim())
              .slice(0, 60)
          : [];
        const targetCount =
          typeof body.targetCount === 'number' && Number.isFinite(body.targetCount)
            ? Math.min(9, Math.max(3, Math.round(body.targetCount)))
            : 8;
        const focusTier =
          body.focusTier === 'REACH' || body.focusTier === 'TARGET' || body.focusTier === 'SAFETY'
            ? body.focusTier
            : null;

        const { whereFilters } = buildCriteriaWhereInput(criteria);
        const where = await buildExploreWhereClause(whereFilters, getCip2UnitMap);

        if (where.emptyShortCircuit) {
          const emptyDraft = buildAiShortlistDraft({
            candidates: [],
            candidatePoolTotal: 0,
            background: bg,
            language,
            aidPerspective,
            excludeUniversityIds,
            targetCount,
            focusTier,
          });
          return res.json(emptyDraft);
        }

        const [countRes, candidatesRes] = await Promise.all([
          pool.query<{ total: string }>(
            `SELECT COUNT(*)::text AS total FROM "UniversityUndergradProfile" p WHERE ${where.whereSql}`,
            where.params
          ),
          pool.query<ProfileDbRow>(
            `WITH stratified AS (
              SELECT ${PROFILE_SELECT_COLS},
                ROW_NUMBER() OVER (
                  PARTITION BY CASE
                    WHEN p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" <= 0.22 THEN 1
                    WHEN p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" <= 0.52 THEN 2
                    WHEN p."acceptanceRate" IS NOT NULL AND p."acceptanceRate" > 0.52 THEN 3
                    ELSE 4
                  END
                  ORDER BY
                    p."rankingUsNews" ASC NULLS LAST,
                    p."gradRate6yr" DESC NULLS LAST,
                    p."undergradEnrollment" DESC NULLS LAST,
                    p."nameEn" ASC
                ) AS bucket_rn
              FROM "UniversityUndergradProfile" p
              WHERE ${where.whereSql}
            )
            SELECT * FROM stratified
            WHERE bucket_rn <= 55
            LIMIT 180`,
            where.params
          ),
        ]);

        const candidatePoolTotal = Number(countRes.rows[0]?.total ?? 0);
        const candidates = candidatesRes.rows.map((r) => mapProfileRow(r, bg));
        const draft = buildAiShortlistDraft({
          candidates,
          candidatePoolTotal,
          background: bg,
          language,
          aidPerspective,
          excludeUniversityIds,
          targetCount,
          focusTier,
        });

        return res.json(draft);
      } catch (err) {
        console.error('[Explore] Failed to build AI shortlist draft:', err);
        return res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
      }
    }
  );

  router.post(
    '/chat',
    express.json({ limit: '16kb' }),
    exploreChatRateLimiter,
    requireAltcha,
    async (req, res) => {
      const abortController = new AbortController();
      const handleClientClose = () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };
      res.on('close', handleClientClose);

      try {
        const body = req.body as Partial<DiscoveryChatRequest> | null;
        if (!body || !Array.isArray(body.messages)) {
          return res.status(400).json({
            error: 'VALIDATION_ERROR',
            message: 'messages must be an array',
          });
        }

        const messages = sanitizeDiscoveryMessages(body.messages);
        if (messages.length === 0) {
          return res.status(400).json({
            error: 'VALIDATION_ERROR',
            message: 'At least one non-empty message is required',
          });
        }

        const language =
          body.language === 'zh' || body.language === 'zht' || body.language === 'en'
            ? body.language
            : undefined;
        const surface = body.surface === 'explore' ? 'explore' : 'home';
        const visibleUniversityIds = Array.isArray(body.visibleUniversityIds)
          ? Array.from(
              new Set(
                body.visibleUniversityIds
                  .filter((id): id is string => typeof id === 'string')
                  .map((id) => id.trim().slice(0, 80))
                  .filter((id) => id.length > 0)
              )
            ).slice(0, 6)
          : [];
        const currentCriteria = sanitizeCriteria(body.currentCriteria);
        const rawPrevMatchCount = parseOptionalNumber(body.previousMatchCount);
        const previousMatchCount =
          rawPrevMatchCount !== null && rawPrevMatchCount >= 0
            ? Math.round(rawPrevMatchCount)
            : null;

        const validGuidedAxes = new Set<GuidedSplitAxis>(ALL_GUIDED_SPLIT_AXES);
        const validPillKinds = new Set<DiscoveryPillKind>([
          'split',
          'proxy_split',
          'skip',
          'explain',
          'action',
          'relax',
        ]);
        const parseGuidedAxis = (raw: unknown): GuidedSplitAxis | undefined =>
          typeof raw === 'string' && validGuidedAxes.has(raw as GuidedSplitAxis)
            ? (raw as GuidedSplitAxis)
            : undefined;

        const skippedAxes: GuidedSplitAxis[] | undefined = Array.isArray(body.skippedAxes)
          ? Array.from(
              new Set(
                body.skippedAxes
                  .map((axis) => parseGuidedAxis(axis))
                  .filter((axis): axis is GuidedSplitAxis => axis !== undefined)
              )
            ).slice(0, 7)
          : undefined;
        const activeSplitAxis =
          body.activeSplitAxis === null ? null : parseGuidedAxis(body.activeSplitAxis);
        const rawEffectiveSplitTurns = parseOptionalNumber(body.effectiveSplitTurns);
        const effectiveSplitTurns =
          rawEffectiveSplitTurns !== null && rawEffectiveSplitTurns >= 0
            ? Math.min(50, Math.floor(rawEffectiveSplitTurns))
            : undefined;

        let pillAction: DiscoveryPillActionPayload | undefined;
        if (body.pillAction && typeof body.pillAction === 'object' && !Array.isArray(body.pillAction)) {
          const rawPill = body.pillAction as unknown as Record<string, unknown>;
          if (typeof rawPill.kind === 'string' && validPillKinds.has(rawPill.kind as DiscoveryPillKind)) {
            const id = typeof rawPill.id === 'string' ? rawPill.id.trim().slice(0, 64) : undefined;
            const axis = parseGuidedAxis(rawPill.axis);
            const skipAxis = parseGuidedAxis(rawPill.skipAxis);
            const explainAxis = parseGuidedAxis(rawPill.explainAxis);
            const actionPatch =
              rawPill.actionPatch &&
              typeof rawPill.actionPatch === 'object' &&
              !Array.isArray(rawPill.actionPatch)
                ? sanitizeCriteria(rawPill.actionPatch)
                : undefined;
            const clearFields = Array.isArray(rawPill.clearFields)
              ? rawPill.clearFields
                  .filter((f): f is string => typeof f === 'string')
                  .map((f) => f.trim().slice(0, 48))
                  .filter(Boolean)
                  .slice(0, 20)
              : undefined;
            pillAction = {
              kind: rawPill.kind as DiscoveryPillKind,
              ...(id ? { id } : {}),
              ...(axis ? { axis } : {}),
              ...(actionPatch && Object.keys(actionPatch).length > 0 ? { actionPatch } : {}),
              ...(clearFields && clearFields.length > 0 ? { clearFields } : {}),
              ...(skipAxis ? { skipAxis } : {}),
              ...(explainAxis ? { explainAxis } : {}),
            };
          }
        }

        const activeUser = await resolveActiveExploreUser(req);
        const clientIpKey = getClientRateLimitKey(req);
        const quotaActor = resolveQuotaActorFromUser(activeUser, clientIpKey);
        const quotaGate = {
          reserve: (estimatedUnits: number) => activeQuotaManager.reserve(quotaActor, estimatedUnits),
        };

        const [catalogContext, visibleSchools] = await Promise.all([
          getCatalogProvenanceContext(),
          visibleUniversityIds.length > 0
            ? hydrateVisibleSchools(visibleUniversityIds)
            : Promise.resolve([]),
        ]);
        const response = await handleDiscoveryChat(
          {
            messages,
            currentCriteria,
            previousMatchCount,
            language,
            surface,
            ...(visibleUniversityIds.length > 0 ? { visibleUniversityIds } : {}),
            ...(skippedAxes !== undefined ? { skippedAxes } : {}),
            ...(activeSplitAxis !== undefined ? { activeSplitAxis } : {}),
            ...(pillAction !== undefined ? { pillAction } : {}),
            ...(effectiveSplitTurns !== undefined ? { effectiveSplitTurns } : {}),
          },
          previewCriteriaMatches,
          catalogContext,
          visibleSchools,
          {
            splitStatsFn: computeGuidedSplitStats,
            signal: abortController.signal,
            quotaGate,
            concurrencyLimiter: exploreLlmLimiter,
          }
        );
        res.json(response);
      } catch (err) {
        if (err instanceof ExploreQuotaExceededError) {
          res.setHeader('Retry-After', String(err.retryAfterSeconds));
          return res.status(err.status).json({
            error: err.code,
            code: err.code,
            message: err.message,
            requiresSignIn: err.requiresSignIn,
            retryAfterSeconds: err.retryAfterSeconds,
          });
        }
        if (err instanceof LlmQueueError) {
          if (abortController.signal.aborted || err.code === 'REQUEST_ABORTED') {
            if (!res.headersSent && !res.writableEnded) {
              return res.status(499).end();
            }
            return;
          }
          res.setHeader('Retry-After', '5');
          return res.status(503).json({
            error: 'LLM_BUSY',
            code: err.code,
            message: 'Discovery assistant is currently busy. Please retry shortly.',
          });
        }
        if (abortController.signal.aborted) {
          if (!res.headersSent && !res.writableEnded) {
            return res.status(499).end();
          }
          return;
        }
        console.error('[Explore] Failed to process discovery chat:', err);
        res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
      } finally {
        res.off('close', handleClientClose);
      }
    }
  );

  router.post('/chat/preview', exploreCatalogRateLimiter, async (req, res) => {
    try {
      const rawBody = req.body as Record<string, unknown> | null;
      const rawCriteria =
        rawBody && typeof rawBody === 'object' && 'criteria' in rawBody
          ? rawBody.criteria
          : rawBody;
      const criteria = sanitizeCriteria(rawCriteria);
      const preview = await previewCriteriaMatches(criteria);
      res.json(preview);
    } catch (err) {
      console.error('[Explore] Failed to preview discovery criteria:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  return router;
}
