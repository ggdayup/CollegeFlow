/**
 * @intent Explore API routes (/api/explore/*) serving US undergrad IPEDS filters, search, detail, compare, and conversational discovery (PRD-011, PRD-309).
 * @constraint Share buildExploreWhereClause across /universities and /chat so chat preview counts match /explore totals 1:1.
 */
import crypto from 'node:crypto';
import express from 'express';
import type pg from 'pg';
import type { PrismaClient } from '@prisma/client';
import type {
  AdmissionTier,
  CdsHighlight,
  ControlType,
  CreateSharedShortlistRequest,
  CreateSharedShortlistResponse,
  DiscoveryChatRequest,
  DiscoveryPreviewResponse,
  DiscoverySampleSchool,
  ExploreCompareItem,
  ExploreDataProvenanceSummary,
  ExploreFilterCoaOption,
  ExploreFiltersResponse,
  ExploreProgramItem,
  ExploreUniversityDetail,
  ExploreUniversityItem,
  ExtractedExploreCriteria,
  SharedShortlistHydratedItem,
  SharedShortlistInputItem,
  SharedShortlistResponse,
  StudentBackground,
  TieringSensitivity,
} from '../src/types/explore.ts';
import { CIP_2DIGIT_DICTIONARY, getCip2Label } from '../src/utils/cipDictionary.ts';
import { formatIpedsLabel } from '../src/utils/exploreDisplay.ts';
import { evaluateBudgetFit, evaluateUniversityTier } from '../src/utils/tieringEngine.ts';
import {
  handleDiscoveryChat,
  sanitizeCriteria,
  type ExploreCatalogProvenanceContext,
} from './exploreChat.ts';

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
  rankingQs: number | null;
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
  accept_asc: 'p."acceptanceRate" ASC NULLS LAST, p."rankingUsNews" ASC NULLS LAST, p."nameEn" ASC',
  accept_desc: 'p."acceptanceRate" DESC NULLS LAST, p."nameEn" ASC',
  coa_asc: 'p."estimatedOutOfStateCoa" ASC NULLS LAST, p."nameEn" ASC',
  coa_desc: 'p."estimatedOutOfStateCoa" DESC NULLS LAST, p."nameEn" ASC',
  grad_desc: 'p."gradRate6yr" DESC NULLS LAST, p."rankingUsNews" ASC NULLS LAST, p."nameEn" ASC',
  enrollment_desc: 'p."undergradEnrollment" DESC NULLS LAST, p."nameEn" ASC',
};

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

function mapProfileRow(row: ProfileDbRow, bg?: StudentBackground | null): ExploreUniversityItem {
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
    rankingQs: row.rankingQs,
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
  const direct = UNIVERSITY_SEARCH_ALIASES[normalized];
  if (direct) {
    for (const target of direct) matches.add(target);
  }
  const compact = normalized.replace(/[^a-z0-9]/g, '');
  if (compact !== normalized && UNIVERSITY_SEARCH_ALIASES[compact]) {
    for (const target of UNIVERSITY_SEARCH_ALIASES[compact]) matches.add(target);
  }
  return Array.from(matches);
}

function findMatchingCip2Codes(keyword: string): string[] {
  const q = keyword.trim().toLowerCase();
  return Object.values(CIP_2DIGIT_DICTIONARY)
    .filter((entry) => entry.nameEn.toLowerCase().includes(q) || entry.nameZh.toLowerCase().includes(q))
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
  p."city", p."state", p."controlType", p."rankingUsNews", p."rankingQs",
  p."applicants", p."admitted", p."enrolled", p."acceptanceRate",
  p."satReading25", p."satReading75", p."satMath25", p."satMath75", p."satTotal25", p."satTotal75",
  p."actComposite25", p."actComposite75",
  p."tuitionInState", p."tuitionOutOfState", p."roomAndBoard", p."otherExpenses", p."estimatedOutOfStateCoa",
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
  control?: string | string[] | null;
  cip?: string | null;
  maxCoa?: number | null;
  acceptMin?: number | null;
  acceptMax?: number | null;
  satMin?: number | null;
  satMax?: number | null;
  onlyRanked?: boolean | null;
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
  const q = typeof filters.q === 'string' ? filters.q.trim() : '';
  const cipRaw = typeof filters.cip === 'string' ? filters.cip.trim() : '';

  const conditions: string[] = ['p."countryCode" = $1'];
  const params: unknown[] = [country];

  if (q) {
    const aliases = resolveSearchAliases(q);
    const likeIdx = params.push(`%${q}%`);
    const orClauses = [
      `p."nameEn" ILIKE $${likeIdx}`,
      `p."nameZh" ILIKE $${likeIdx}`,
      `p."city" ILIKE $${likeIdx}`,
    ];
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

  const stateList = Array.isArray(filters.state)
    ? filters.state
    : typeof filters.state === 'string' && filters.state.trim()
      ? filters.state.split(',')
      : [];
  const states = stateList
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^[A-Z]{2}$/.test(s));
  if (states.length > 0) {
    const idx = params.push(states);
    conditions.push(`p."state" = ANY($${idx}::text[])`);
  }

  const controlList = Array.isArray(filters.control)
    ? filters.control
    : typeof filters.control === 'string' && filters.control.trim()
      ? filters.control.split(',')
      : [];
  const controls = controlList
    .map((c) => c.trim().toUpperCase())
    .filter((c) => c === 'PUBLIC' || c === 'PRIVATE_NONPROFIT');
  if (controls.length > 0) {
    const idx = params.push(controls);
    conditions.push(`p."controlType" = ANY($${idx}::text[])`);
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
      const likeIdx = params.push(`%${cipRaw}%`);
      const subParts = [
        `EXISTS (
          SELECT 1 FROM "InstitutionProgramField" pf
          LEFT JOIN "CipCode" c ON c."code" = pf."cipCode"
          LEFT JOIN "Major" m ON m.id = pf."standardMajorId"
          WHERE pf."unitId" = p."unitId"
            AND pf."degreeLevel" = 'BACHELOR'
            AND pf."cipCode" <> '99'
            AND (
              pf."displayTitle" ILIKE $${likeIdx}
              OR (c."title" IS NOT NULL AND c."title" NOT LIKE 'CIP %' AND c."title" ILIKE $${likeIdx})
              OR m."nameEn" ILIKE $${likeIdx}
              OR m."nameZh" ILIKE $${likeIdx}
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

  if (typeof filters.maxCoa === 'number' && Number.isFinite(filters.maxCoa) && filters.maxCoa > 0) {
    const idx = params.push(Math.round(filters.maxCoa));
    conditions.push(`p."estimatedOutOfStateCoa" IS NOT NULL AND p."estimatedOutOfStateCoa" <= $${idx}`);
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

  if (filters.onlyRanked === true) {
    conditions.push(`p."rankingUsNews" IS NOT NULL`);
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

export function createExploreRouter(_prisma: PrismaClient, pool: pg.Pool): express.Router {
  const router = express.Router();

  let filtersCache: { expiresAt: number; data: ExploreFiltersResponse } | null = null;
  let catalogContextCache: { expiresAt: number; data: ExploreCatalogProvenanceContext } | null = null;
  let cipUnitMapCache: { expiresAt: number; map: Map<string, string[]> } | null = null;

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
    catalogContextCache = { expiresAt: now + 5 * 60 * 1000, data: context };
    return context;
  }

  async function getCip2UnitMap(): Promise<Map<string, string[]>> {
    if (cipUnitMapCache && cipUnitMapCache.expiresAt > Date.now()) {
      return cipUnitMapCache.map;
    }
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
  }

  router.get('/filters', async (_req, res) => {
    try {
      if (filtersCache && filtersCache.expiresAt > Date.now()) {
        return res.json(filtersCache.data);
      }

      const [stateRes, controlRes, summaryRes, cipRes, profileReleaseRes, programReleaseRes] =
        await Promise.all([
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
      res.json(payload);
    } catch (err) {
      console.error('[Explore] Failed to load filters:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  async function previewCriteriaMatches(
    criteria: ExtractedExploreCriteria
  ): Promise<DiscoveryPreviewResponse> {
    const where = await buildExploreWhereClause(
      {
        country: 'US',
        q: criteria.q ?? undefined,
        state: criteria.states && criteria.states.length > 0 ? criteria.states : undefined,
        control: criteria.control ?? undefined,
        cip: criteria.cip ?? undefined,
        maxCoa: criteria.maxCoa ?? undefined,
        onlyRanked: criteria.onlyRanked ?? undefined,
      },
      getCip2UnitMap
    );

    if (where.emptyShortCircuit) {
      return { matchCount: 0, sampleSchools: [] };
    }

    const sortKey = criteria.sort && SORT_SQL[criteria.sort] ? criteria.sort : 'default';
    const [countRes, sampleRes] = await Promise.all([
      pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM "UniversityUndergradProfile" p WHERE ${where.whereSql}`,
        where.params
      ),
      pool.query<DiscoverySampleSchool>(
        `SELECT p."universityId", p."nameEn", p."nameZh", p."state", p."controlType",
                p."rankingUsNews", p."acceptanceRate", p."estimatedOutOfStateCoa"
         FROM "UniversityUndergradProfile" p
         WHERE ${where.whereSql}
         ORDER BY ${SORT_SQL[sortKey]}
         LIMIT 3`,
        where.params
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

  router.get('/universities', async (req, res) => {
    try {
      const country = typeof req.query.country === 'string' && req.query.country.trim()
        ? req.query.country.trim().toUpperCase()
        : 'US';
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const stateRaw = typeof req.query.state === 'string' ? req.query.state.trim() : '';
      const controlRaw = typeof req.query.control === 'string' ? req.query.control.trim() : '';
      const cipRaw = typeof req.query.cip === 'string' ? req.query.cip.trim() : '';
      const maxCoa = parseOptionalNumber(req.query.maxCoa);
      const acceptMin = parseOptionalNumber(req.query.acceptMin);
      const acceptMax = parseOptionalNumber(req.query.acceptMax);
      const satMin = parseOptionalNumber(req.query.satMin);
      const satMax = parseOptionalNumber(req.query.satMax);
      const onlyRanked = req.query.onlyRanked === 'true' || req.query.onlyRanked === '1';
      const sortKey = typeof req.query.sort === 'string' && SORT_SQL[req.query.sort] ? req.query.sort : 'default';
      const page = Math.max(1, Math.floor(parseOptionalNumber(req.query.page) ?? 1));
      const pageSize = Math.min(60, Math.max(1, Math.floor(parseOptionalNumber(req.query.pageSize) ?? 24)));
      const bg = parseBackgroundFromQuery(req.query);

      const where = await buildExploreWhereClause(
        {
          country,
          q,
          state: stateRaw,
          control: controlRaw,
          cip: cipRaw,
          maxCoa,
          acceptMin,
          acceptMax,
          satMin,
          satMax,
          onlyRanked,
        },
        getCip2UnitMap
      );

      if (where.emptyShortCircuit) {
        return res.json({ items: [], pagination: { page, pageSize, total: 0, totalPages: 1 } });
      }

      const { whereSql, params } = where;
      const offset = (page - 1) * pageSize;

      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM "UniversityUndergradProfile" p WHERE ${whereSql}`,
        params
      );
      const total = Number(countRes.rows[0]?.total ?? 0);
      const totalPages = Math.max(1, Math.ceil(total / pageSize));

      const limitIdx = params.length + 1;
      const offsetIdx = params.length + 2;
      const rowsRes = await pool.query<ProfileDbRow>(
        `SELECT ${PROFILE_SELECT_COLS}
         FROM "UniversityUndergradProfile" p
         WHERE ${whereSql}
         ORDER BY ${SORT_SQL[sortKey]}
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...params, pageSize, offset]
      );

      res.json({
        items: rowsRes.rows.map((r) => mapProfileRow(r, bg)),
        pagination: { page, pageSize, total, totalPages },
      });
    } catch (err) {
      console.error('[Explore] Failed to query universities:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  router.get('/universities/:universityId', async (req, res) => {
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
        const cdsCode = UNIT_ID_TO_CDS_CODE[profileRow.unitId];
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
    maxProgramsPerUni = 8
  ): Promise<ExploreCompareItem[]> {
    if (uniqueIds.length === 0) return [];
    const safeMaxPrograms = Math.max(1, Math.min(20, Math.floor(maxProgramsPerUni)));

    const profilesRes = await pool.query<ProfileDbRow>(
      `SELECT ${PROFILE_SELECT_COLS}
       FROM "UniversityUndergradProfile" p
       WHERE p."universityId" = ANY($1::text[])`,
      [uniqueIds]
    );

    const profileById = new Map(profilesRes.rows.map((r) => [r.universityId, r]));
    const unitIds = profilesRes.rows.map((r) => r.unitId).filter((u): u is string => Boolean(u));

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
      items.push({
        ...mapProfileRow(row, bg),
        topPrograms: row.unitId ? programsByUnit.get(row.unitId) ?? [] : [],
      });
    }
    return items;
  }

  router.post('/compare', async (req, res) => {
    try {
      const body = req.body as { universityIds?: unknown; background?: StudentBackground };
      if (!Array.isArray(body?.universityIds)) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'universityIds must be an array' });
      }

      const uniqueIds = Array.from(
        new Set(
          body.universityIds
            .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
            .map((id) => id.trim())
        )
      ).slice(0, 12);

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
              sensitivity: parseSensitivity(body.background.sensitivity),
            }
          : null;

      const items = await hydrateCompareItems(uniqueIds, bg, 8);
      res.json({ items });
    } catch (err) {
      console.error('[Explore] Failed to compare universities:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  router.post('/shortlists/share', async (req, res) => {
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

      const id = crypto.randomUUID();
      const token = crypto.randomBytes(8).toString('base64url');

      const insertRes = await pool.query<{ createdAt: Date | string }>(
        `INSERT INTO "SharedShortlistSnapshot" ("id", "token", "title", "familySummary", "backgroundJson", "itemsJson")
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
         RETURNING "createdAt"`,
        [
          id,
          token,
          title,
          familySummary,
          background ? JSON.stringify(background) : null,
          JSON.stringify(validItems),
        ]
      );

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

  router.get('/shortlists/:token', async (req, res) => {
    try {
      const token = typeof req.params.token === 'string' ? req.params.token.trim() : '';
      if (!/^[A-Za-z0-9_-]{6,32}$/.test(token)) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid share token' });
      }

      const snapRes = await pool.query<{
        token: string;
        title: string;
        familySummary: string | null;
        backgroundJson: unknown;
        itemsJson: unknown;
        viewCount: number;
        createdAt: Date | string;
      }>(
        `UPDATE "SharedShortlistSnapshot"
         SET "viewCount" = "viewCount" + 1
         WHERE "token" = $1
         RETURNING "token", "title", "familySummary", "backgroundJson", "itemsJson", "viewCount", "createdAt"`,
        [token]
      );

      if (snapRes.rows.length === 0) {
        return res.status(404).json({ error: 'NOT_FOUND' });
      }

      const row = snapRes.rows[0];
      const bg = sanitizeShortlistBackground(parseJsonSafe(row.backgroundJson));
      const storedItems = sanitizeShortlistItems(parseJsonSafe(row.itemsJson));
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

      const response: SharedShortlistResponse = {
        token: row.token,
        title: row.title,
        familySummary: row.familySummary,
        background: bg,
        items,
        tierSummary,
        balanceHintsZh,
        balanceHintsEn,
        viewCount: row.viewCount,
        createdAt,
      };
      res.json(response);
    } catch (err) {
      console.error('[Explore] Failed to load shared shortlist:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  router.post('/chat', async (req, res) => {
    try {
      const body = req.body as Partial<DiscoveryChatRequest> | null;
      if (!body || !Array.isArray(body.messages)) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'messages must be an array',
        });
      }

      const messages = body.messages
        .filter(
          (m): m is { role: 'user' | 'assistant'; content: string } =>
            Boolean(m) &&
            typeof m === 'object' &&
            (m.role === 'user' || m.role === 'assistant') &&
            typeof m.content === 'string' &&
            m.content.trim().length > 0
        )
        .slice(-20)
        .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 2000) }));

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
      const currentCriteria = sanitizeCriteria(body.currentCriteria);
      const rawPrevMatchCount = parseOptionalNumber(body.previousMatchCount);
      const previousMatchCount =
        rawPrevMatchCount !== null && rawPrevMatchCount >= 0
          ? Math.round(rawPrevMatchCount)
          : null;

      const catalogContext = await getCatalogProvenanceContext();
      const response = await handleDiscoveryChat(
        { messages, currentCriteria, previousMatchCount, language },
        previewCriteriaMatches,
        catalogContext
      );
      res.json(response);
    } catch (err) {
      console.error('[Explore] Failed to process discovery chat:', err);
      res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
    }
  });

  router.post('/chat/preview', async (req, res) => {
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
