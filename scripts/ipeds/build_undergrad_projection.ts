/**
 * @intent Idempotent builder materializing US 4-year undergrad UniversityUndergradProfile rows from IPEDS InstitutionMetric, InstitutionProgramField, and CDS.
 * @constraint Track actual releaseKey provenance per metric/program (supporting multi-year releases like hd2025 + 2024-25) with zero fabricated values.
 */
import 'dotenv/config';
import crypto from 'crypto';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const TARGET_METRIC_KEYS = [
  'hd2025_city',
  'hd2025_stabbr',
  'hd2024_city',
  'hd2024_stabbr',
  'adm2024_applcn',
  'adm2024_admssn',
  'adm2024_enrlt',
  'drvadm2024_dvadm01',
  'adm2024_satvr25',
  'adm2024_satvr75',
  'adm2024_satmt25',
  'adm2024_satmt75',
  'adm2024_actcm25',
  'adm2024_actcm75',
  'cost1_2024_chg2ay3',
  'cost1_2024_tuition2',
  'cost1_2024_chg3ay3',
  'cost1_2024_tuition3',
  'cost1_2024_chg5ay3',
  'cost1_2024_chg6ay3',
  'drvgr2024_grrttot',
  'ef2024d_ret_pcf',
  'drvef2024_efug',
] as const;

const CDS_CODE_TO_UNIT_ID: Record<string, string> = {
  '01_princeton_fusion': '186131',
  '03_harvard': '166027',
  '04_stanford': '243744',
  '05_yale': '130794',
  '18_dartmouth': '182670',
  '20_notredame': '152080',
};

const US_UNIVERSITY_ZH_NAMES: Record<string, string> = {
  'Princeton University': '普林斯顿大学',
  'Massachusetts Institute of Technology': '麻省理工学院',
  'Harvard University': '哈佛大学',
  'Stanford University': '斯坦福大学',
  'Yale University': '耶鲁大学',
  'University of Pennsylvania': '宾夕法尼亚大学',
  'California Institute of Technology': '加州理工学院',
  'Duke University': '杜克大学',
  'Brown University': '布朗大学',
  'Johns Hopkins University': '约翰斯·霍普金斯大学',
  'Northwestern University': '西北大学',
  'Columbia University in the City of New York': '哥伦比亚大学',
  'Cornell University': '康奈尔大学',
  'University of Chicago': '芝加哥大学',
  'Dartmouth College': '达特茅斯学院',
  'University of California-Berkeley': '加州大学伯克利分校',
  'University of California-Los Angeles': '加州大学洛杉矶分校',
  'Rice University': '莱斯大学',
  'Vanderbilt University': '范德堡大学',
  'University of Notre Dame': '圣母大学',
  'University of Michigan-Ann Arbor': '密歇根大学安娜堡分校',
  'Carnegie Mellon University': '卡内基梅隆大学',
  'Emory University': '埃默里大学',
  'Georgetown University': '乔治城大学',
  'University of North Carolina at Chapel Hill': '北卡罗来纳大学教堂山分校',
  'University of Virginia-Main Campus': '弗吉尼亚大学',
  'Washington University in St Louis': '圣路易斯华盛顿大学',
  'University of Southern California': '南加州大学',
  'University of California-San Diego': '加州大学圣地亚哥分校',
  'University of Florida': '佛罗里达大学',
  'New York University': '纽约大学',
  'University of Texas at Austin': '德克萨斯大学奥斯汀分校',
  'Georgia Institute of Technology-Main Campus': '佐治亚理工学院',
  'University of California-Davis': '加州大学戴维斯分校',
  'University of California-Irvine': '加州大学尔湾分校',
  'University of California-Santa Barbara': '加州大学圣塔芭芭拉分校',
  'University of Illinois at Urbana-Champaign': '伊利诺伊大学厄巴纳-香槟分校',
  'University of Wisconsin-Madison': '威斯康星大学麦迪逊分校',
  'Boston College': '波士顿学院',
  'Boston University': '波士顿大学',
  'Tufts University': '塔夫茨大学',
  'University of Washington-Seattle Campus': '华盛顿大学西雅图分校',
  'The Ohio State University-Main Campus': '俄亥俄州立大学',
  'University of Georgia': '佐治亚大学',
  'University of Rochester': '罗切斯特大学',
  'Purdue University-Main Campus': '普渡大学',
  'Case Western Reserve University': '凯斯西储大学',
  'University of Maryland-College Park': '马里兰大学帕克分校',
  'Pennsylvania State University-Main Campus': '宾夕法尼亚州立大学',
  'Northeastern University': '东北大学',
  'Williams College': '威廉姆斯学院',
  'Amherst College': '阿默斯特学院',
  'Swarthmore College': '斯沃斯莫尔学院',
  'Pomona College': '波莫纳学院',
  'Bowdoin College': '鲍登学院',
  'Middlebury College': '明德学院',
  'University of Massachusetts-Amherst': '马萨诸塞大学阿默斯特分校',
  'Rutgers University-New Brunswick': '罗格斯大学新布朗斯维克分校',
  'University of Colorado Boulder': '科罗拉多大学博尔德分校',
  'Yeshiva University': '叶史瓦大学',
};

interface CandidateJoinRow {
  unitId: string;
  universityId: string;
  candName: string;
  candState: string | null;
  candReleaseKey: string;
  control: string;
  eligibilityScore: number | null;
  uniNameEn: string;
  uniNameZh: string | null;
  scorecardUnitId: string | null;
  rankingUsNews: number | null;
  rankingQs: number | null;
}

interface MetricRow {
  unitId: string;
  metricKey: string;
  valueNumeric: number | null;
  valueText: string | null;
  verificationId: string;
  releaseKey: string;
}

interface ProgramRow {
  unitId: string;
  cipCode: string;
  completionsTotal: number | null;
  releaseKey: string;
  sourceTable: string;
}

interface ProgramAggregation {
  bachelorMajorCount: number;
  topCipFamilies: string[];
  releaseKeys: string[];
  primaryReleaseKey: string | null;
  primarySourceTable: string | null;
}

interface ProjectedRow {
  id: string;
  universityId: string;
  unitId: string;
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
  topCipFamilies: string[];
  hasCdsData: boolean;
  sourceRelease: string;
  verificationIds: Record<string, string>;
}

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function round4(val: number): number {
  return Math.round(val * 10000) / 10000;
}

function validInt(val: number | null | undefined, min = 0, max = Number.MAX_SAFE_INTEGER): number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  const rounded = Math.round(val);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function candidateRankScore(row: CandidateJoinRow): number {
  let score = 0;
  if (row.candName.trim().toLowerCase() === row.uniNameEn.trim().toLowerCase()) {
    score += 10000;
  } else if (normalizeName(row.candName) === normalizeName(row.uniNameEn)) {
    score += 5000;
  }
  if (row.scorecardUnitId && row.unitId === row.scorecardUnitId) {
    score += 500;
  }
  score += row.eligibilityScore ?? 0;
  return score;
}

function deduplicateCandidates(rows: CandidateJoinRow[]): CandidateJoinRow[] {
  const bestByUniversity = new Map<string, CandidateJoinRow>();
  for (const row of rows) {
    const existing = bestByUniversity.get(row.universityId);
    if (!existing) {
      bestByUniversity.set(row.universityId, row);
      continue;
    }
    const rowScore = candidateRankScore(row);
    const existingScore = candidateRankScore(existing);
    if (rowScore > existingScore || (rowScore === existingScore && row.unitId < existing.unitId)) {
      bestByUniversity.set(row.universityId, row);
    }
  }
  return Array.from(bestByUniversity.values());
}

async function cleanupTempCdsRecord(pool: pg.Pool): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tempInsts = await client.query<{ id: string }>(
      `SELECT id FROM institutions WHERE LOWER(code) = 'temp' AND LOWER(name) = 'temp'`
    );
    if (tempInsts.rows.length === 0) {
      await client.query('COMMIT');
      return 0;
    }
    const instIds = tempInsts.rows.map((r) => r.id);
    const docs = await client.query<{ id: string }>(
      `SELECT id FROM cds_documents WHERE institution_id = ANY($1::bigint[])`,
      [instIds]
    );
    const docIds = docs.rows.map((r) => r.id);
    if (docIds.length > 0) {
      await client.query(`DELETE FROM cds_values WHERE document_id = ANY($1::bigint[])`, [docIds]);
      await client.query(`DELETE FROM raw_field_mappings WHERE document_id = ANY($1::bigint[])`, [docIds]);
      await client.query(`DELETE FROM cds_import_audit WHERE document_id = ANY($1::bigint[])`, [docIds]);
      await client.query(`DELETE FROM cds_documents WHERE id = ANY($1::bigint[])`, [docIds]);
    }
    const delInst = await client.query(`DELETE FROM institutions WHERE id = ANY($1::bigint[])`, [instIds]);
    await client.query('COMMIT');
    return delInst.rowCount ?? 0;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function loadActiveCdsUnitIds(pool: pg.Pool): Promise<Set<string>> {
  const res = await pool.query<{ code: string }>(
    `SELECT DISTINCT i.code
     FROM cds_documents d
     JOIN institutions i ON i.id = d.institution_id`
  );
  const unitIds = new Set<string>();
  for (const row of res.rows) {
    const mapped = CDS_CODE_TO_UNIT_ID[row.code.toLowerCase()];
    if (mapped) unitIds.add(mapped);
  }
  return unitIds;
}

function extractReleaseStartYear(releaseKey: string): number {
  const match = releaseKey.match(/(?<!\d)(\d{4})(?:-\d{2})?(?!\d)/);
  return match ? Number(match[1]) : 0;
}

function compareReleaseKeysNewestFirst(a: string, b: string): number {
  const yearDiff = extractReleaseStartYear(b) - extractReleaseStartYear(a);
  if (yearDiff !== 0) return yearDiff;
  return a.localeCompare(b);
}

function formatSourceRelease(releaseKeys: Iterable<string>, fallbackReleaseKey: string): string {
  const distinct = new Set<string>();
  for (const raw of releaseKeys) {
    const trimmed = raw.trim();
    if (trimmed) distinct.add(trimmed);
  }
  if (distinct.size === 0) {
    return fallbackReleaseKey.trim();
  }
  return Array.from(distinct).sort(compareReleaseKeysNewestFirst).join(' + ');
}

function aggregatePrograms(rows: ProgramRow[]): Map<string, ProgramAggregation> {
  const byUnit = new Map<string, ProgramRow[]>();
  for (const row of rows) {
    const prefix = row.cipCode.slice(0, 2);
    if (prefix === '99') continue;
    let list = byUnit.get(row.unitId);
    if (!list) {
      list = [];
      byUnit.set(row.unitId, list);
    }
    list.push(row);
  }

  const result = new Map<string, ProgramAggregation>();
  for (const [unitId, unitRows] of byUnit.entries()) {
    const sixDigit = unitRows.filter((r) => r.cipCode.length === 7);
    const granular = sixDigit.length > 0 ? sixDigit : unitRows;

    const distinctCips = new Set<string>();
    const familyStats = new Map<string, { completions: number; count: number }>();
    const releaseKeySet = new Set<string>();
    const sourceTableByRelease = new Map<string, string>();

    for (const r of granular) {
      distinctCips.add(r.cipCode);
      const cip2 = r.cipCode.slice(0, 2);
      const curr = familyStats.get(cip2) ?? { completions: 0, count: 0 };
      curr.completions += r.completionsTotal && r.completionsTotal > 0 ? r.completionsTotal : 0;
      curr.count += 1;
      familyStats.set(cip2, curr);

      const rk = r.releaseKey?.trim();
      if (rk) {
        releaseKeySet.add(rk);
        const st = r.sourceTable?.trim();
        if (st && !sourceTableByRelease.has(rk)) {
          sourceTableByRelease.set(rk, st);
        }
      }
    }

    const topCipFamilies = Array.from(familyStats.entries())
      .sort((a, b) => {
        if (b[1].completions !== a[1].completions) return b[1].completions - a[1].completions;
        if (b[1].count !== a[1].count) return b[1].count - a[1].count;
        return a[0].localeCompare(b[0]);
      })
      .slice(0, 6)
      .map(([cip2]) => cip2);

    const releaseKeys = Array.from(releaseKeySet).sort(compareReleaseKeysNewestFirst);
    const primaryReleaseKey = releaseKeys[0] ?? null;
    const primarySourceTable =
      (primaryReleaseKey ? sourceTableByRelease.get(primaryReleaseKey) : null) ??
      granular.find((r) => r.sourceTable?.trim())?.sourceTable?.trim() ??
      null;

    result.set(unitId, {
      bachelorMajorCount: distinctCips.size,
      topCipFamilies,
      releaseKeys,
      primaryReleaseKey,
      primarySourceTable,
    });
  }
  return result;
}

function buildProjectedRow(
  cand: CandidateJoinRow,
  metrics: Map<string, MetricRow>,
  programAgg: ProgramAggregation | undefined,
  cdsUnitIds: Set<string>
): ProjectedRow {
  const num = (key: string): number | null => metrics.get(key)?.valueNumeric ?? null;
  const txt = (key: string): string | null => {
    const v = metrics.get(key)?.valueText;
    return v && v.trim().length > 0 ? v.trim() : null;
  };
  const vid = (key: string): string | undefined => metrics.get(key)?.verificationId;

  const usedReleaseKeys = new Set<string>();
  const markUsed = (key: string) => {
    const rk = metrics.get(key)?.releaseKey?.trim();
    if (rk) usedReleaseKeys.add(rk);
  };

  const verificationIds: Record<string, string> = {};
  const recordVid = (group: string, keys: string[]) => {
    for (const k of keys) {
      const id = vid(k);
      if (id) {
        verificationIds[group] = id;
        return;
      }
    }
  };

  const city2025 = txt('hd2025_city');
  const city2024 = city2025 === null ? txt('hd2024_city') : null;
  const city = city2025 ?? city2024;
  const cityKey = city2025 !== null ? 'hd2025_city' : city2024 !== null ? 'hd2024_city' : null;
  if (cityKey) markUsed(cityKey);

  const state2025 = txt('hd2025_stabbr');
  const state2024 = state2025 === null ? txt('hd2024_stabbr') : null;
  const state = state2025 ?? state2024 ?? cand.candState;
  const stateKey = state2025 !== null ? 'hd2025_stabbr' : state2024 !== null ? 'hd2024_stabbr' : null;
  if (stateKey) markUsed(stateKey);

  const locationKeys = [cityKey, stateKey].filter((k): k is string => k !== null);
  if (locationKeys.length > 0) recordVid('location', locationKeys);

  const applicants = validInt(num('adm2024_applcn'), 0);
  const admitted = validInt(num('adm2024_admssn'), 0);
  const enrolled = validInt(num('adm2024_enrlt'), 0);
  if (applicants !== null) {
    markUsed('adm2024_applcn');
    recordVid('applicants', ['adm2024_applcn']);
  }
  if (admitted !== null) markUsed('adm2024_admssn');
  if (enrolled !== null) markUsed('adm2024_enrlt');

  let acceptanceRate: number | null = null;
  if (applicants !== null && applicants > 0 && admitted !== null && admitted <= applicants) {
    acceptanceRate = round4(admitted / applicants);
    recordVid('acceptanceRate', ['adm2024_admssn', 'adm2024_applcn']);
  } else {
    const dvadm01 = num('drvadm2024_dvadm01');
    if (dvadm01 !== null && Number.isFinite(dvadm01) && dvadm01 >= 0 && dvadm01 <= 100) {
      acceptanceRate = round4(dvadm01 / 100);
      markUsed('drvadm2024_dvadm01');
      recordVid('acceptanceRate', ['drvadm2024_dvadm01']);
    }
  }

  const satReading25 = validInt(num('adm2024_satvr25'), 200, 800);
  const satReading75 = validInt(num('adm2024_satvr75'), 200, 800);
  const satMath25 = validInt(num('adm2024_satmt25'), 200, 800);
  const satMath75 = validInt(num('adm2024_satmt75'), 200, 800);
  if (satReading25 !== null) markUsed('adm2024_satvr25');
  if (satReading75 !== null) markUsed('adm2024_satvr75');
  if (satMath25 !== null) markUsed('adm2024_satmt25');
  if (satMath75 !== null) markUsed('adm2024_satmt75');
  const satTotal25 = satReading25 !== null && satMath25 !== null ? satReading25 + satMath25 : null;
  const satTotal75 = satReading75 !== null && satMath75 !== null ? satReading75 + satMath75 : null;
  if (satTotal25 !== null || satTotal75 !== null) {
    recordVid('sat', ['adm2024_satmt75', 'adm2024_satvr75', 'adm2024_satmt25', 'adm2024_satvr25']);
  }

  const actComposite25 = validInt(num('adm2024_actcm25'), 1, 36);
  const actComposite75 = validInt(num('adm2024_actcm75'), 1, 36);
  if (actComposite25 !== null) markUsed('adm2024_actcm25');
  if (actComposite75 !== null) markUsed('adm2024_actcm75');
  if (actComposite25 !== null || actComposite75 !== null) {
    recordVid('act', ['adm2024_actcm75', 'adm2024_actcm25']);
  }

  const tuitionInChg = validInt(num('cost1_2024_chg2ay3'), 0);
  const tuitionInFallback = tuitionInChg === null ? validInt(num('cost1_2024_tuition2'), 0) : null;
  const tuitionInState = tuitionInChg ?? tuitionInFallback;
  const tuitionInKey =
    tuitionInChg !== null ? 'cost1_2024_chg2ay3' : tuitionInFallback !== null ? 'cost1_2024_tuition2' : null;
  if (tuitionInKey) {
    markUsed(tuitionInKey);
    recordVid('tuitionInState', [tuitionInKey]);
  }

  const tuitionOutChg = validInt(num('cost1_2024_chg3ay3'), 0);
  const tuitionOutFallback = tuitionOutChg === null ? validInt(num('cost1_2024_tuition3'), 0) : null;
  const tuitionOutOfState = tuitionOutChg ?? tuitionOutFallback;
  const tuitionOutKey =
    tuitionOutChg !== null ? 'cost1_2024_chg3ay3' : tuitionOutFallback !== null ? 'cost1_2024_tuition3' : null;
  if (tuitionOutKey) {
    markUsed(tuitionOutKey);
    recordVid('tuitionOutOfState', [tuitionOutKey]);
  }

  const roomAndBoard = validInt(num('cost1_2024_chg5ay3'), 0);
  if (roomAndBoard !== null) {
    markUsed('cost1_2024_chg5ay3');
    recordVid('roomAndBoard', ['cost1_2024_chg5ay3']);
  }

  const otherExpenses = validInt(num('cost1_2024_chg6ay3'), 0);
  if (otherExpenses !== null) {
    markUsed('cost1_2024_chg6ay3');
    recordVid('otherExpenses', ['cost1_2024_chg6ay3']);
  }

  const estimatedOutOfStateCoa =
    tuitionOutOfState !== null && roomAndBoard !== null
      ? tuitionOutOfState + roomAndBoard + (otherExpenses ?? 0)
      : null;
  if (estimatedOutOfStateCoa !== null) {
    recordVid('coa', [tuitionOutKey ?? 'cost1_2024_chg3ay3', 'cost1_2024_chg5ay3']);
  }

  const rawGrad = num('drvgr2024_grrttot');
  const gradRate6yr =
    rawGrad !== null && Number.isFinite(rawGrad) && rawGrad >= 0 && rawGrad <= 100
      ? round4(rawGrad / 100)
      : null;
  if (gradRate6yr !== null) {
    markUsed('drvgr2024_grrttot');
    recordVid('gradRate6yr', ['drvgr2024_grrttot']);
  }

  const rawRet = num('ef2024d_ret_pcf');
  const retentionRate =
    rawRet !== null && Number.isFinite(rawRet) && rawRet >= 0 && rawRet <= 100
      ? round4(rawRet / 100)
      : null;
  if (retentionRate !== null) {
    markUsed('ef2024d_ret_pcf');
    recordVid('retentionRate', ['ef2024d_ret_pcf']);
  }

  const undergradEnrollment = validInt(num('drvef2024_efug'), 0);
  if (undergradEnrollment !== null) {
    markUsed('drvef2024_efug');
    recordVid('undergradEnrollment', ['drvef2024_efug']);
  }

  const bachelorMajorCount = programAgg?.bachelorMajorCount ?? 0;
  if (programAgg && bachelorMajorCount > 0) {
    for (const rk of programAgg.releaseKeys) {
      usedReleaseKeys.add(rk);
    }
    if (programAgg.primarySourceTable && programAgg.primaryReleaseKey) {
      verificationIds.programs = `${programAgg.primarySourceTable}_${cand.unitId}_BACHELOR_${programAgg.primaryReleaseKey}`;
    }
  }

  const sourceRelease = formatSourceRelease(usedReleaseKeys, cand.candReleaseKey);

  const controlType = cand.control === '1' ? 'PUBLIC' : 'PRIVATE_NONPROFIT';
  const nameZh = cand.uniNameZh ?? US_UNIVERSITY_ZH_NAMES[cand.uniNameEn] ?? null;

  return {
    id: crypto.randomUUID(),
    universityId: cand.universityId,
    unitId: cand.unitId,
    countryCode: 'US',
    nameEn: cand.uniNameEn,
    nameZh,
    city,
    state,
    controlType,
    rankingUsNews: cand.rankingUsNews,
    rankingQs: cand.rankingQs,
    applicants,
    admitted,
    enrolled,
    acceptanceRate,
    satReading25,
    satReading75,
    satMath25,
    satMath75,
    satTotal25,
    satTotal75,
    actComposite25,
    actComposite75,
    tuitionInState,
    tuitionOutOfState,
    roomAndBoard,
    otherExpenses,
    estimatedOutOfStateCoa,
    gradRate6yr,
    retentionRate,
    undergradEnrollment,
    bachelorMajorCount,
    topCipFamilies: programAgg?.topCipFamilies ?? [],
    hasCdsData: cdsUnitIds.has(cand.unitId),
    sourceRelease,
    verificationIds,
  };
}

async function upsertProjectedRows(pool: pg.Pool, rows: ProjectedRow[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const CHUNK_SIZE = 200;
    for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
      const chunk = rows.slice(i, i + CHUNK_SIZE);
      const values: unknown[] = [];
      const tuples: string[] = [];

      for (const r of chunk) {
        const base = values.length;
        values.push(
          r.id,
          r.universityId,
          r.unitId,
          r.countryCode,
          r.nameEn,
          r.nameZh,
          r.city,
          r.state,
          r.controlType,
          r.rankingUsNews,
          r.rankingQs,
          r.applicants,
          r.admitted,
          r.enrolled,
          r.acceptanceRate,
          r.satReading25,
          r.satReading75,
          r.satMath25,
          r.satMath75,
          r.satTotal25,
          r.satTotal75,
          r.actComposite25,
          r.actComposite75,
          r.tuitionInState,
          r.tuitionOutOfState,
          r.roomAndBoard,
          r.otherExpenses,
          r.estimatedOutOfStateCoa,
          r.gradRate6yr,
          r.retentionRate,
          r.undergradEnrollment,
          r.bachelorMajorCount,
          r.topCipFamilies,
          r.hasCdsData,
          r.sourceRelease,
          JSON.stringify(r.verificationIds)
        );
        const placeholders = Array.from({ length: 36 }, (_, idx) => `$${base + idx + 1}`).join(', ');
        tuples.push(`(${placeholders}, NOW())`);
      }

      await client.query(
        `INSERT INTO "UniversityUndergradProfile" (
          "id", "universityId", "unitId", "countryCode", "nameEn", "nameZh",
          "city", "state", "controlType", "rankingUsNews", "rankingQs",
          "applicants", "admitted", "enrolled", "acceptanceRate",
          "satReading25", "satReading75", "satMath25", "satMath75", "satTotal25", "satTotal75",
          "actComposite25", "actComposite75",
          "tuitionInState", "tuitionOutOfState", "roomAndBoard", "otherExpenses", "estimatedOutOfStateCoa",
          "gradRate6yr", "retentionRate", "undergradEnrollment",
          "bachelorMajorCount", "topCipFamilies", "hasCdsData", "sourceRelease", "verificationIds",
          "updatedAt"
        ) VALUES ${tuples.join(',\n')}
        ON CONFLICT ("universityId") DO UPDATE SET
          "unitId" = EXCLUDED."unitId",
          "countryCode" = EXCLUDED."countryCode",
          "nameEn" = EXCLUDED."nameEn",
          "nameZh" = EXCLUDED."nameZh",
          "city" = EXCLUDED."city",
          "state" = EXCLUDED."state",
          "controlType" = EXCLUDED."controlType",
          "rankingUsNews" = EXCLUDED."rankingUsNews",
          "rankingQs" = EXCLUDED."rankingQs",
          "applicants" = EXCLUDED."applicants",
          "admitted" = EXCLUDED."admitted",
          "enrolled" = EXCLUDED."enrolled",
          "acceptanceRate" = EXCLUDED."acceptanceRate",
          "satReading25" = EXCLUDED."satReading25",
          "satReading75" = EXCLUDED."satReading75",
          "satMath25" = EXCLUDED."satMath25",
          "satMath75" = EXCLUDED."satMath75",
          "satTotal25" = EXCLUDED."satTotal25",
          "satTotal75" = EXCLUDED."satTotal75",
          "actComposite25" = EXCLUDED."actComposite25",
          "actComposite75" = EXCLUDED."actComposite75",
          "tuitionInState" = EXCLUDED."tuitionInState",
          "tuitionOutOfState" = EXCLUDED."tuitionOutOfState",
          "roomAndBoard" = EXCLUDED."roomAndBoard",
          "otherExpenses" = EXCLUDED."otherExpenses",
          "estimatedOutOfStateCoa" = EXCLUDED."estimatedOutOfStateCoa",
          "gradRate6yr" = EXCLUDED."gradRate6yr",
          "retentionRate" = EXCLUDED."retentionRate",
          "undergradEnrollment" = EXCLUDED."undergradEnrollment",
          "bachelorMajorCount" = EXCLUDED."bachelorMajorCount",
          "topCipFamilies" = EXCLUDED."topCipFamilies",
          "hasCdsData" = EXCLUDED."hasCdsData",
          "sourceRelease" = EXCLUDED."sourceRelease",
          "verificationIds" = EXCLUDED."verificationIds",
          "updatedAt" = NOW()`,
        values
      );
    }

    const activeUniIds = rows.map((r) => r.universityId);
    await client.query(
      `DELETE FROM "UniversityUndergradProfile"
       WHERE "countryCode" = 'US' AND NOT ("universityId" = ANY($1::text[]))`,
      [activeUniIds]
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const startedAt = Date.now();
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    const cleanedTemp = await cleanupTempCdsRecord(pool);
    const cdsUnitIds = await loadActiveCdsUnitIds(pool);

    const candidateRes = await pool.query<CandidateJoinRow>(
      `SELECT
        ic."unitId",
        ic."universityId",
        ic."nameEn" AS "candName",
        ic."state" AS "candState",
        ic."releaseKey" AS "candReleaseKey",
        ic."control",
        ic."eligibilityScore",
        u."nameEn" AS "uniNameEn",
        u."nameZh" AS "uniNameZh",
        u."scorecardUnitId",
        u."rankingUsNews",
        u."rankingQs"
      FROM "InstitutionCandidate" ic
      JOIN "University" u ON u.id = ic."universityId"
      WHERE ic.level = '1' AND ic.control IN ('1', '2')`
    );

    const candidates = deduplicateCandidates(candidateRes.rows);
    const unitIds = candidates.map((c) => c.unitId);

    const metricRes = await pool.query<MetricRow>(
      `SELECT "unitId", "metricKey", "valueNumeric", "valueText", "verificationId", "releaseKey"
       FROM "InstitutionMetric"
       WHERE "unitId" = ANY($1::text[])
         AND "metricKey" = ANY($2::text[])`,
      [unitIds, Array.from(TARGET_METRIC_KEYS)]
    );

    const metricsByUnit = new Map<string, Map<string, MetricRow>>();
    for (const m of metricRes.rows) {
      let map = metricsByUnit.get(m.unitId);
      if (!map) {
        map = new Map<string, MetricRow>();
        metricsByUnit.set(m.unitId, map);
      }
      map.set(m.metricKey, m);
    }

    const programRes = await pool.query<ProgramRow>(
      `SELECT "unitId", "cipCode", "completionsTotal", "releaseKey", "sourceTable"
       FROM "InstitutionProgramField"
       WHERE "unitId" = ANY($1::text[])
         AND "degreeLevel" = 'BACHELOR'
         AND LEFT("cipCode", 2) <> '99'`,
      [unitIds]
    );
    const programsByUnit = aggregatePrograms(programRes.rows);

    const projectedRows = candidates.map((cand) =>
      buildProjectedRow(
        cand,
        metricsByUnit.get(cand.unitId) ?? new Map<string, MetricRow>(),
        programsByUnit.get(cand.unitId),
        cdsUnitIds
      )
    );

    await upsertProjectedRows(pool, projectedRows);

    const totalInDb = await prisma.universityUndergradProfile.count({ where: { countryCode: 'US' } });
    const withAccept = await prisma.universityUndergradProfile.count({
      where: { countryCode: 'US', acceptanceRate: { not: null } },
    });
    const withSat = await prisma.universityUndergradProfile.count({
      where: { countryCode: 'US', satTotal25: { not: null } },
    });
    const withCoa = await prisma.universityUndergradProfile.count({
      where: { countryCode: 'US', estimatedOutOfStateCoa: { not: null } },
    });
    const withCds = await prisma.universityUndergradProfile.count({
      where: { countryCode: 'US', hasCdsData: true },
    });

    const samples = await prisma.universityUndergradProfile.findMany({
      where: {
        nameEn: {
          in: [
            'Harvard University',
            'University of Michigan-Ann Arbor',
            'Princeton University',
            'University of Chicago',
            'Duke University',
          ],
        },
      },
      orderBy: { nameEn: 'asc' },
    });

    const elapsedMs = Date.now() - startedAt;
    console.log(
      JSON.stringify(
        {
          elapsedMs,
          cleanedTempCdsRecords: cleanedTemp,
          rawCandidateRows: candidateRes.rows.length,
          projectedCount: totalInDb,
          coverage: {
            acceptanceRate: withAccept,
            satTotal: withSat,
            estimatedOutOfStateCoa: withCoa,
            hasCdsData: withCds,
          },
          samples: samples.map((s) => ({
            universityId: s.universityId,
            unitId: s.unitId,
            nameEn: s.nameEn,
            nameZh: s.nameZh,
            city: s.city,
            state: s.state,
            controlType: s.controlType,
            rankingUsNews: s.rankingUsNews,
            applicants: s.applicants,
            admitted: s.admitted,
            acceptanceRate: s.acceptanceRate,
            satTotal25: s.satTotal25,
            satTotal75: s.satTotal75,
            actComposite25: s.actComposite25,
            actComposite75: s.actComposite75,
            tuitionOutOfState: s.tuitionOutOfState,
            roomAndBoard: s.roomAndBoard,
            otherExpenses: s.otherExpenses,
            estimatedOutOfStateCoa: s.estimatedOutOfStateCoa,
            gradRate6yr: s.gradRate6yr,
            retentionRate: s.retentionRate,
            undergradEnrollment: s.undergradEnrollment,
            bachelorMajorCount: s.bachelorMajorCount,
            topCipFamilies: s.topCipFamilies,
            hasCdsData: s.hasCdsData,
            sourceRelease: s.sourceRelease,
            verificationIds: s.verificationIds,
          })),
        },
        null,
        2
      )
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[build_undergrad_projection] failed:', err);
  process.exit(1);
});
