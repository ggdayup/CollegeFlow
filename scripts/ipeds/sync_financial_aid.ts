/**
 * @intent Idempotent ETL script projecting authoritative financial aid & scholarship metrics onto UniversityUndergradProfile.
 * @constraint Sources strictly limited to IPEDS SFA/COST2 CSVs, PostgreSQL CDS Section H (H2/H2A/H6), and verified data/aid/need_blind_policies.json. Zero fabricated or guessed values.
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '@prisma/client';

const ROOT_DIR = path.resolve(process.cwd());

const IPEDS_SFA_2324 = path.join(ROOT_DIR, 'data/ipeds/2024-25/provisional/sfa2324.csv');
const IPEDS_COST2_NP_2024 = path.join(ROOT_DIR, 'data/ipeds/2024-25/provisional/cost2_2024_netprice.csv');
const IPEDS_SFA_2223_P1 = path.join(ROOT_DIR, 'data/ipeds/2023-24/final/sfa2223_p1.csv');
const IPEDS_SFA_2223_P2 = path.join(ROOT_DIR, 'data/ipeds/2023-24/final/sfa2223_p2.csv');
const POLICY_REGISTRY_PATH = path.join(ROOT_DIR, 'data/aid/need_blind_policies.json');

interface PolicyEntry {
  unitId: string;
  nameEn: string;
  domesticNeedBlind: boolean | null;
  intlNeedBlind: boolean | null;
  meetsFullNeed: boolean | null;
  noLoanPolicy: boolean | null;
  academicYear: string;
  verificationId: string;
  sourceNote: string;
}

interface IpedsAidRecord {
  avgNetPrice: number | null;
  netPriceSource: string | null;
  avgInstitutionalGrant: number | null;
  pctReceivingGrant: number | null;
  sfaSource: string | null;
}

interface CdsAidRecord {
  institutionId: number;
  code: string;
  name: string;
  academicYear: string;
  avgNeedBasedGrant: number | null;
  avgFinancialAidPackage: number | null;
  pctNeedMet: number | null;
  awardedNonNeedGrantCount: number | null;
  firstTimeMeritAvg: number | null;
  allUndergradMeritAvg: number | null;
  firstTimeMeritCount: number | null;
  allUndergradMeritCount: number | null;
  intlNeedAidAvailable: boolean | null;
  intlMeritAidAvailable: boolean | null;
  intlAidNotAvailable: boolean | null;
  intlAvgAward: number | null;
  intlAidRecipients: number | null;
}

/**
 * Explicit verified mapping from CDS institutions.code to IPEDS 6-digit UNITID
 * for institutions whose CDS display name differs from IPEDS HD nameEn.
 */
const CDS_CODE_TO_UNIT_ID: Record<string, string> = {
  princeton: '186131',
  harvard: '166027',
  stanford: '243744',
  yale: '130794',
  jhu: '162928',
  caltech: '110404',
  duke: '198419',
  northwestern: '147767',
  iowa: '153658',
  colorado_boulder: '126614',
  temple: '216339',
  rutgers_camden: '186371',
  penn: '215062',
  chicago: '144050',
  cornell: '190415',
  brown: '217156',
  columbia: '190150',
  dartmouth: '182670',
  ucla: '110662',
  uc_berkeley: '110635',
  vanderbilt: '221999',
  rice: '227757',
  notredame: '152080',
  washu: '179867',
  cmu: '211440',
  michiganann_arbor: '170976',
  emory: '139658',
  georgetown: '131496',
  uva: '234076',
  usc: '123961',
  unc_chapel_hill: '199120',
  uc_san_diego: '110680',
  nyu: '193900',
  florida: '134130',
  ut_austin: '228778',
  uc_irvine: '110653',
  uc_davis: '110644',
  uiuc: '145637',
  georgia_tech: '139755',
  tufts: '168148',
  uc_santa_barbara: '110705',
  wisconsin: '240444',
  boston_university: '164988',
  ohio_state: '204796',
  rochester: '195030',
  umd: '163286',
  wake_forest: '199847',
  uga: '139959',
  lehigh: '213543',
  purdue: '243780',
  case_western: '201645',
  virginia_tech: '233921',
  texas_am: '228723',
  william_and_mary: '231624',
  northeastern: '167358',
  umn: '456959', // University of Minnesota-Rochester (explicitly named in CDS)
  villanova: '216597',
  umass: '166629',
  ncsu: '199193',
  stony_brook: '196097',
  brandeis: '165015',
  tulane: '160755',
  santa_clara: '122931',
  umiami: '135726',
  gwu: '131469',
  penn_state: '214777',
  michigan_state: '171100',
  rpi: '194824',
  pittsburgh: '215293',
  connecticut: '129020',
  indiana_bloomington: '151351',
  stevens_institute_technology: '186867',
  colorado_mines: '126775',
  uc_riverside: '110671',
  buffalo: '196088',
  pepperdine: '121150',
  clemson: '217882',
  illinois_chicago: '145600',
  rutgers_newark: '186399',
  uc_santa_cruz: '110714',
  njit: '185828',
  worcester_polytechnic_institute: '168421',
  marquette: '239105',
  howard: '131520',
  drexel: '212054',
  smu: '228246',
  american: '131159',
  baylor: '223232',
  loyola_marymount: '117946',
  usf: '137351',
  rit: '195003',
  gonzaga: '235316',
};

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        result.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
  }
  result.push(current);
  return result;
}

function readCsvRows(filePath: string): Array<Record<string, string>> {
  if (!fs.existsSync(filePath)) {
    console.warn(`[WARN] Missing CSV file: ${filePath}`);
    return [];
  }
  const raw = fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvLine(lines[i]);
    const rec: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      rec[headers[j]] = (vals[j] ?? '').trim();
    }
    rows.push(rec);
  }
  return rows;
}

function parseIntOrNull(val: string | number | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? Math.round(val) : null;
  }
  const trimmed = val.trim();
  if (!trimmed || trimmed === '.' || trimmed.toLowerCase() === 'null') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function parseFloatOrNull(val: string | number | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  const trimmed = val.trim();
  if (!trimmed || trimmed === '.' || trimmed.toLowerCase() === 'null') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bstreet\b/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\bthe\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function loadIpedsAidMap(controlByUnitId: Map<string, string>): Map<string, IpedsAidRecord> {
  const map = new Map<string, IpedsAidRecord>();

  const ensure = (unitId: string): IpedsAidRecord => {
    let rec = map.get(unitId);
    if (!rec) {
      rec = {
        avgNetPrice: null,
        netPriceSource: null,
        avgInstitutionalGrant: null,
        pctReceivingGrant: null,
        sfaSource: null,
      };
      map.set(unitId, rec);
    }
    return rec;
  };

  // 1. Primary SFA (2023-24 academic year, from 2024-25 provisional release)
  for (const row of readCsvRows(IPEDS_SFA_2324)) {
    const unitId = (row['UNITID'] || row['unitId'] || row['unitid'] || '').trim();
    if (!unitId) continue;
    const igrntA = parseIntOrNull(row['IGRNT_A']);
    const igrntP = parseFloatOrNull(row['IGRNT_P']);
    const agrntP = parseFloatOrNull(row['AGRNT_P']);
    const pct = igrntP ?? agrntP;
    if (igrntA !== null || pct !== null) {
      const rec = ensure(unitId);
      if (igrntA !== null) rec.avgInstitutionalGrant = igrntA;
      if (pct !== null) rec.pctReceivingGrant = pct;
      rec.sfaSource = 'IPEDS-SFA-2023-24';
    }
  }

  // 2. Fallback SFA (2022-23 academic year, from 2023-24 final release)
  for (const row of readCsvRows(IPEDS_SFA_2223_P1)) {
    const unitId = (row['unitId'] || row['UNITID'] || row['unitid'] || '').trim();
    if (!unitId) continue;
    const rec = ensure(unitId);
    const igrntA = parseIntOrNull(row['IGRNT_A']);
    const igrntP = parseFloatOrNull(row['IGRNT_P']);
    const agrntP = parseFloatOrNull(row['AGRNT_P']);
    const pct = igrntP ?? agrntP;
    let updated = false;
    if (rec.avgInstitutionalGrant === null && igrntA !== null) {
      rec.avgInstitutionalGrant = igrntA;
      updated = true;
    }
    if (rec.pctReceivingGrant === null && pct !== null) {
      rec.pctReceivingGrant = pct;
      updated = true;
    }
    if (updated && !rec.sfaSource) {
      rec.sfaSource = 'IPEDS-SFA-2022-23';
    }
  }

  // Helper to pick net price respecting public (NPIST2) vs private (NPGRN2)
  const pickNetPrice = (row: Record<string, string>, unitId: string): number | null => {
    const control = controlByUnitId.get(unitId) ?? '';
    const npist2 = parseIntOrNull(row['NPIST2']);
    const npgrn2 = parseIntOrNull(row['NPGRN2']);
    const npist1 = parseIntOrNull(row['NPIST1']);
    const npgrn1 = parseIntOrNull(row['NPGRN1']);
    const primary = control === 'PUBLIC' ? (npist2 ?? npgrn2) : (npgrn2 ?? npist2);
    if (primary !== null && primary >= 0) return primary;
    const fallback = control === 'PUBLIC' ? (npist1 ?? npgrn1) : (npgrn1 ?? npist1);
    if (fallback !== null && fallback >= 0) return fallback;
    return null;
  };

  // 3. Primary Net Price (2023-24 academic year, from 2024-25 provisional cost2_2024_netprice.csv)
  for (const row of readCsvRows(IPEDS_COST2_NP_2024)) {
    const unitId = (row['unitId'] || row['UNITID'] || row['unitid'] || '').trim();
    if (!unitId) continue;
    const np = pickNetPrice(row, unitId);
    if (np !== null) {
      const rec = ensure(unitId);
      rec.avgNetPrice = np;
      rec.netPriceSource = 'IPEDS-COST2-2023-24';
    }
  }

  // 4. Fallback Net Price (2022-23 academic year, from 2023-24 final sfa2223_p2.csv)
  for (const row of readCsvRows(IPEDS_SFA_2223_P2)) {
    const unitId = (row['unitid'] || row['unitId'] || row['UNITID'] || '').trim();
    if (!unitId) continue;
    const rec = ensure(unitId);
    if (rec.avgNetPrice === null) {
      const np = pickNetPrice(row, unitId);
      if (np !== null) {
        rec.avgNetPrice = np;
        rec.netPriceSource = 'IPEDS-SFA-2022-23';
      }
    }
  }

  return map;
}

async function loadCdsFinancialAid(pool: pg.Pool): Promise<CdsAidRecord[]> {
  const { rows } = await pool.query<{
    institution_id: string;
    code: string;
    name: string;
    academic_year: string;
    canonical_path: string;
    value_number: string | null;
    value_boolean: boolean | null;
  }>(`
    WITH latest_docs AS (
      SELECT DISTINCT ON (institution_id)
        id AS document_id,
        institution_id,
        academic_year
      FROM cds_documents
      ORDER BY institution_id, academic_year DESC, ingested_at DESC
    )
    SELECT
      i.id AS institution_id,
      i.code,
      i.name,
      ld.academic_year,
      v.canonical_path,
      v.value_number,
      v.value_boolean
    FROM latest_docs ld
    JOIN institutions i ON i.id = ld.institution_id
    LEFT JOIN cds_values v
      ON v.document_id = ld.document_id
     AND v.section_code = 'H_FinancialAid'
     AND v.canonical_path IN (
       'H_FinancialAid.h2_need_based_aid.average_need_based_scholarship_grant',
       'H_FinancialAid.h2_need_based_aid.average_financial_aid_package',
       'H_FinancialAid.h2_need_based_aid.percent_need_met',
       'H_FinancialAid.h2_need_based_aid.awarded_non_need_based_scholarship_grant',
       'H_FinancialAid.h2a_non_need_based_aid.first_time_merit_avg',
       'H_FinancialAid.h2a_non_need_based_aid.all_undergrad_merit_avg',
       'H_FinancialAid.h2a_non_need_based_aid.first_time_merit_count',
       'H_FinancialAid.h2a_non_need_based_aid.all_undergrad_merit_count',
       'H_FinancialAid.h6_aid_to_international_undergraduates.need_based_available',
       'H_FinancialAid.h6_aid_to_international_undergraduates.non_need_based_available',
       'H_FinancialAid.h6_aid_to_international_undergraduates.not_available',
       'H_FinancialAid.h6_aid_to_international_undergraduates.average_award',
       'H_FinancialAid.h6_aid_to_international_undergraduates.number_awarded'
     )
    ORDER BY i.id
  `);

  const byInst = new Map<number, CdsAidRecord>();

  for (const r of rows) {
    const instId = Number(r.institution_id);
    let rec = byInst.get(instId);
    if (!rec) {
      rec = {
        institutionId: instId,
        code: r.code,
        name: r.name,
        academicYear: r.academic_year,
        avgNeedBasedGrant: null,
        avgFinancialAidPackage: null,
        pctNeedMet: null,
        awardedNonNeedGrantCount: null,
        firstTimeMeritAvg: null,
        allUndergradMeritAvg: null,
        firstTimeMeritCount: null,
        allUndergradMeritCount: null,
        intlNeedAidAvailable: null,
        intlMeritAidAvailable: null,
        intlAidNotAvailable: null,
        intlAvgAward: null,
        intlAidRecipients: null,
      };
      byInst.set(instId, rec);
    }

    switch (r.canonical_path) {
      case 'H_FinancialAid.h2_need_based_aid.average_need_based_scholarship_grant':
        rec.avgNeedBasedGrant = parseIntOrNull(r.value_number);
        break;
      case 'H_FinancialAid.h2_need_based_aid.average_financial_aid_package':
        rec.avgFinancialAidPackage = parseIntOrNull(r.value_number);
        break;
      case 'H_FinancialAid.h2_need_based_aid.percent_need_met':
        rec.pctNeedMet = parseFloatOrNull(r.value_number);
        break;
      case 'H_FinancialAid.h2_need_based_aid.awarded_non_need_based_scholarship_grant':
        rec.awardedNonNeedGrantCount = parseIntOrNull(r.value_number);
        break;
      case 'H_FinancialAid.h2a_non_need_based_aid.first_time_merit_avg':
        rec.firstTimeMeritAvg = parseIntOrNull(r.value_number);
        break;
      case 'H_FinancialAid.h2a_non_need_based_aid.all_undergrad_merit_avg':
        rec.allUndergradMeritAvg = parseIntOrNull(r.value_number);
        break;
      case 'H_FinancialAid.h2a_non_need_based_aid.first_time_merit_count':
        rec.firstTimeMeritCount = parseIntOrNull(r.value_number);
        break;
      case 'H_FinancialAid.h2a_non_need_based_aid.all_undergrad_merit_count':
        rec.allUndergradMeritCount = parseIntOrNull(r.value_number);
        break;
      case 'H_FinancialAid.h6_aid_to_international_undergraduates.need_based_available':
        rec.intlNeedAidAvailable = r.value_boolean;
        break;
      case 'H_FinancialAid.h6_aid_to_international_undergraduates.non_need_based_available':
        rec.intlMeritAidAvailable = r.value_boolean;
        break;
      case 'H_FinancialAid.h6_aid_to_international_undergraduates.not_available':
        rec.intlAidNotAvailable = r.value_boolean;
        break;
      case 'H_FinancialAid.h6_aid_to_international_undergraduates.average_award':
        rec.intlAvgAward = parseIntOrNull(r.value_number);
        break;
      case 'H_FinancialAid.h6_aid_to_international_undergraduates.number_awarded':
        rec.intlAidRecipients = parseIntOrNull(r.value_number);
        break;
    }
  }

  return Array.from(byInst.values());
}

async function main() {
  const connectionString = (process.env.DATABASE_URL || '').replace(/\?schema=[^&]+/, '');
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }

  const pool = new pg.Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    // 1. Load existing US UniversityUndergradProfile rows
    const profiles = await prisma.universityUndergradProfile.findMany({
      where: { countryCode: 'US' },
      select: {
        id: true,
        unitId: true,
        nameEn: true,
        controlType: true,
        hasCdsData: true,
        verificationIds: true,
      },
    });
    console.log(`[INFO] Loaded ${profiles.length} US UniversityUndergradProfile rows.`);

    const profileByUnitId = new Map<string, (typeof profiles)[number]>();
    const profileByNormName = new Map<string, (typeof profiles)[number]>();
    const controlByUnitId = new Map<string, string>();

    for (const p of profiles) {
      if (p.unitId) {
        profileByUnitId.set(p.unitId, p);
        controlByUnitId.set(p.unitId, p.controlType);
      }
      profileByNormName.set(normalizeName(p.nameEn), p);
    }

    // 2. Load IPEDS SFA & Net Price data
    const ipedsAidMap = loadIpedsAidMap(controlByUnitId);
    console.log(`[INFO] Parsed IPEDS SFA/NetPrice records for ${ipedsAidMap.size} UNITIDs.`);

    // 3. Load CDS Section H records from PostgreSQL and match to unitId
    const cdsRecords = await loadCdsFinancialAid(pool);
    const cdsByUnitId = new Map<string, CdsAidRecord>();
    const unmatchedCds: string[] = [];

    for (const rec of cdsRecords) {
      let matchedUnitId: string | null = CDS_CODE_TO_UNIT_ID[rec.code] ?? null;
      if (matchedUnitId && !profileByUnitId.has(matchedUnitId)) {
        matchedUnitId = null;
      }
      if (!matchedUnitId) {
        const byName = profileByNormName.get(normalizeName(rec.name));
        if (byName?.unitId) {
          matchedUnitId = byName.unitId;
        }
      }
      if (matchedUnitId) {
        cdsByUnitId.set(matchedUnitId, rec);
      } else {
        unmatchedCds.push(`${rec.code} (${rec.name.replace(/\s+/g, ' ').trim()})`);
      }
    }
    console.log(`[INFO] Matched ${cdsByUnitId.size}/${cdsRecords.length} CDS institutions to UniversityUndergradProfile.`);
    if (unmatchedCds.length > 0) {
      console.warn(`[WARN] Unmatched CDS institutions (${unmatchedCds.length}): ${unmatchedCds.join(', ')}`);
    }

    // 4. Load verified Need-Blind / No-Loan policy registry
    const policyRaw = JSON.parse(fs.readFileSync(POLICY_REGISTRY_PATH, 'utf-8')) as {
      institutions: PolicyEntry[];
    };
    const policyByUnitId = new Map<string, PolicyEntry>();
    for (const entry of policyRaw.institutions) {
      if (!profileByUnitId.has(entry.unitId)) {
        console.warn(`[WARN] Policy entry unitId ${entry.unitId} (${entry.nameEn}) not found in UniversityUndergradProfile.`);
        continue;
      }
      policyByUnitId.set(entry.unitId, entry);
    }
    console.log(`[INFO] Loaded ${policyByUnitId.size} verified policy registry entries.`);

    // 5. Batch update UniversityUndergradProfile rows
    let updatedCount = 0;
    const BATCH_SIZE = 100;

    for (let i = 0; i < profiles.length; i += BATCH_SIZE) {
      const batch = profiles.slice(i, i + BATCH_SIZE);
      await prisma.$transaction(
        batch.map((profile) => {
          const unitId = profile.unitId ?? '';
          const ipeds = unitId ? ipedsAidMap.get(unitId) : undefined;
          const cds = unitId ? cdsByUnitId.get(unitId) : undefined;
          const policy = unitId ? policyByUnitId.get(unitId) : undefined;

          // Compute merit aid fields from CDS H2 / H2A
          let offersMeritAid: boolean | null = null;
          let avgMeritAward: number | null = null;
          if (cds) {
            const ftCount = cds.firstTimeMeritCount;
            const allCount = cds.allUndergradMeritCount;
            const h2NonNeedCount = cds.awardedNonNeedGrantCount;
            const hasPositiveMerit =
              (ftCount !== null && ftCount > 0) ||
              (allCount !== null && allCount > 0) ||
              (h2NonNeedCount !== null && h2NonNeedCount > 0);
            const hasExplicitZeroMerit =
              ftCount === 0 || allCount === 0 || h2NonNeedCount === 0;

            if (hasPositiveMerit) {
              offersMeritAid = true;
            } else if (hasExplicitZeroMerit) {
              offersMeritAid = false;
            }

            if (cds.firstTimeMeritAvg !== null && cds.firstTimeMeritAvg > 0) {
              avgMeritAward = cds.firstTimeMeritAvg;
            } else if (cds.allUndergradMeritAvg !== null && cds.allUndergradMeritAvg > 0) {
              avgMeritAward = cds.allUndergradMeritAvg;
            }
          }

          // Compute international avg award (only keep positive amounts; 0 when unavailable -> null)
          let intlAvgAward: number | null = null;
          if (cds?.intlAvgAward !== null && cds?.intlAvgAward !== undefined && cds.intlAvgAward > 0) {
            intlAvgAward = cds.intlAvgAward;
          }

          // Compute policy flags (explicit policy registry takes precedence; meetsFullNeed also derived from CDS pctNeedMet >= 99.5)
          const domesticNeedBlind = policy?.domesticNeedBlind ?? null;
          const intlNeedBlind = policy?.intlNeedBlind ?? null;
          const noLoanPolicy = policy?.noLoanPolicy ?? null;
          let meetsFullNeed = policy?.meetsFullNeed ?? null;
          if (meetsFullNeed === null && cds?.pctNeedMet !== null && cds?.pctNeedMet !== undefined && cds.pctNeedMet >= 99.5) {
            meetsFullNeed = true;
          }

          // Build aidDataSources provenance JSON
          const aidDataSources: Record<string, string> = {};
          if (ipeds?.netPriceSource) aidDataSources.ipedsNetPrice = ipeds.netPriceSource;
          if (ipeds?.sfaSource) aidDataSources.ipedsSfa = ipeds.sfaSource;
          if (cds) {
            const hasAnyCdsH =
              cds.avgNeedBasedGrant !== null ||
              cds.avgFinancialAidPackage !== null ||
              cds.pctNeedMet !== null ||
              offersMeritAid !== null ||
              cds.intlNeedAidAvailable !== null ||
              cds.intlMeritAidAvailable !== null ||
              cds.intlAidNotAvailable !== null;
            if (hasAnyCdsH) {
              aidDataSources.cdsH = `CDS-${cds.academicYear}-H`;
            }
          }
          if (policy) {
            aidDataSources.policyAuditId = policy.verificationId;
          }

          // Merge verificationIds preserving existing entries
          const existingVerif =
            profile.verificationIds && typeof profile.verificationIds === 'object' && !Array.isArray(profile.verificationIds)
              ? { ...(profile.verificationIds as Record<string, unknown>) }
              : {};
          if (ipeds?.sfaSource) existingVerif.ipedsSfa = `${ipeds.sfaSource}-${unitId}`;
          if (ipeds?.netPriceSource) existingVerif.ipedsNetPrice = `${ipeds.netPriceSource}-${unitId}`;
          if (cds && aidDataSources.cdsH) existingVerif.cdsFinancialAid = `${aidDataSources.cdsH}-${cds.code.toUpperCase()}`;
          if (policy) existingVerif.aidPolicy = policy.verificationId;

          const hasCdsData = profile.hasCdsData || Boolean(cds);

          return prisma.universityUndergradProfile.update({
            where: { id: profile.id },
            data: {
              hasCdsData,
              avgNetPrice: ipeds?.avgNetPrice ?? null,
              avgInstitutionalGrant: ipeds?.avgInstitutionalGrant ?? null,
              pctReceivingGrant: ipeds?.pctReceivingGrant ?? null,
              avgNeedBasedGrant: cds?.avgNeedBasedGrant ?? null,
              avgFinancialAidPackage: cds?.avgFinancialAidPackage ?? null,
              pctNeedMet: cds?.pctNeedMet ?? null,
              offersMeritAid,
              avgMeritAward,
              intlNeedAidAvailable: cds?.intlNeedAidAvailable ?? null,
              intlMeritAidAvailable: cds?.intlMeritAidAvailable ?? null,
              intlAidNotAvailable: cds?.intlAidNotAvailable ?? null,
              intlAvgAward,
              intlAidRecipients: cds?.intlAidRecipients ?? null,
              domesticNeedBlind,
              intlNeedBlind,
              meetsFullNeed,
              noLoanPolicy,
              aidDataSources:
                Object.keys(aidDataSources).length > 0
                  ? (aidDataSources as Prisma.InputJsonValue)
                  : Prisma.JsonNull,
              verificationIds: existingVerif as Prisma.InputJsonValue,
            },
          });
        })
      );
      updatedCount += batch.length;
    }

    console.log(`[SUCCESS] Synced financial aid data across ${updatedCount} US UniversityUndergradProfile rows.`);

    // 6. Query exact coverage counts from PostgreSQL
    const coverage = await pool.query(`
      SELECT
        count(*) AS total_us,
        count("avgNetPrice") AS with_avg_net_price,
        count("avgInstitutionalGrant") AS with_avg_inst_grant,
        count("pctReceivingGrant") AS with_pct_receiving_grant,
        count("avgNeedBasedGrant") AS with_cds_need_grant,
        count("avgFinancialAidPackage") AS with_cds_aid_package,
        count("pctNeedMet") AS with_cds_pct_need_met,
        count("offersMeritAid") AS with_merit_flag,
        count(*) FILTER (WHERE "offersMeritAid" = true) AS offers_merit_true,
        count(*) FILTER (WHERE "offersMeritAid" = false) AS offers_merit_false,
        count("avgMeritAward") AS with_avg_merit_award,
        count("intlNeedAidAvailable") AS with_cds_h6_intl_flag,
        count(*) FILTER (WHERE "intlNeedAidAvailable" = true) AS intl_need_aid_true,
        count(*) FILTER (WHERE "intlMeritAidAvailable" = true) AS intl_merit_aid_true,
        count(*) FILTER (WHERE "intlAidNotAvailable" = true) AS intl_aid_not_avail_true,
        count("intlAvgAward") AS with_intl_avg_award,
        count("intlAidRecipients") AS with_intl_recipients,
        count(*) FILTER (WHERE "intlNeedBlind" = true) AS intl_need_blind_true,
        count(*) FILTER (WHERE "domesticNeedBlind" = true) AS domestic_need_blind_true,
        count(*) FILTER (WHERE "meetsFullNeed" = true) AS meets_full_need_true,
        count(*) FILTER (WHERE "noLoanPolicy" = true) AS no_loan_policy_true,
        count(*) FILTER (WHERE "hasCdsData" = true) AS has_cds_data_true
      FROM "UniversityUndergradProfile"
      WHERE "countryCode" = 'US'
    `);

    console.log('\n=== PostgreSQL Financial Aid Coverage Report ===');
    console.table(coverage.rows[0]);

    // Sanity check sample rows
    const samples = await pool.query(`
      SELECT "unitId", "nameEn", "avgNetPrice", "avgInstitutionalGrant", "pctReceivingGrant",
             "avgNeedBasedGrant", "pctNeedMet", "offersMeritAid", "avgMeritAward",
             "intlNeedAidAvailable", "intlAvgAward", "intlNeedBlind", "domesticNeedBlind",
             "meetsFullNeed", "noLoanPolicy", "hasCdsData"
      FROM "UniversityUndergradProfile"
      WHERE "unitId" IN ('166027', '130794', '243744', '110635', '221999', '123961')
      ORDER BY "nameEn"
    `);
    console.log('\n=== Sample Institutions Sanity Check ===');
    for (const row of samples.rows) {
      console.log(JSON.stringify(row));
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[FATAL] sync_financial_aid failed:', err);
  process.exit(1);
});
