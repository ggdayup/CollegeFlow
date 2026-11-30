/**
 * @intent: Live PostgreSQL zero-drift parity verifier comparing `computeGuidedSplitStatsWithPool` and emitted PRD-313 split/proxy branches against `buildExploreWhereClause`.
 * @hard-gate: Every checked bucket across all 7 axes (international + domestic perspectives), top CIP majors, and all qualitative proxy buckets MUST have 0 drift (`statsCount === whereCount`); exits with code 1 on any drift or missing/unreachable DB.
 */
import dotenv from 'dotenv';
import pg from 'pg';
import type {
  AidPerspective,
  ExtractedExploreCriteria,
  QualitativeAnxietyTag,
} from '../../src/types/explore.ts';
import {
  ALL_GUIDED_SPLIT_AXES,
  buildAxisBranches,
  buildGuidedActionPills,
  type GuidedSplitStats,
} from '../../server/exploreGuidedTree.ts';
import {
  buildCriteriaWhereInput,
  buildExploreWhereClause,
  computeGuidedSplitStatsWithPool,
} from '../../server/exploreRoutes.ts';

dotenv.config({ path: '.env.local', quiet: true });
dotenv.config({ path: '.env', quiet: true });

interface ParityCheckSpec {
  group: string;
  key: string;
  statsCount: number;
  patch: ExtractedExploreCriteria;
}

interface ParityCheckResult {
  group: string;
  key: string;
  statsCount: number;
  whereCount: number;
  drift: number;
  ok: boolean;
}

const ALL_ANXIETIES: readonly QualitativeAnxietyTag[] = [
  'cost_roi',
  'nurturing_small_env',
  'undecided_major',
  'admission_pressure',
  'prestige_vs_fit',
  'safety_location',
];

const PERSPECTIVES: readonly AidPerspective[] = ['international', 'domestic'];

function normalizePgConnectionString(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.searchParams.has('schema')) {
      parsed.searchParams.delete('schema');
      return parsed.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

async function loadCip2UnitMap(pool: pg.Pool): Promise<Map<string, string[]>> {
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
  return map;
}

async function countViaBuildExploreWhereClause(
  pool: pg.Pool,
  criteria: ExtractedExploreCriteria,
  getCip2UnitMap: () => Promise<Map<string, string[]>>
): Promise<number> {
  const { whereFilters } = buildCriteriaWhereInput(criteria);
  const where = await buildExploreWhereClause(whereFilters, getCip2UnitMap);
  if (where.emptyShortCircuit) {
    return 0;
  }
  const res = await pool.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total
     FROM "UniversityUndergradProfile" p
     WHERE ${where.whereSql}`,
    where.params
  );
  return Number(res.rows[0]?.total ?? 0);
}

function buildBucketParitySpecs(stats: GuidedSplitStats): ParityCheckSpec[] {
  const specs: ParityCheckSpec[] = [
    { group: 'pool', key: 'total', statsCount: stats.total, patch: {} },

    { group: 'budget', key: 'coaLe50k', statsCount: stats.budget.coaLe50k, patch: { maxCoa: 50000 } },
    { group: 'budget', key: 'coaGt50k', statsCount: stats.budget.coaGt50k, patch: { minCoa: 50001 } },
    {
      group: 'budget',
      key: 'netPriceLe25k',
      statsCount: stats.budget.netPriceLe25k,
      patch: { maxNetPrice: 25000, aidPerspective: 'domestic' },
    },
    {
      group: 'budget',
      key: 'netPriceGt25k',
      statsCount: stats.budget.netPriceGt25k,
      patch: { minNetPrice: 25001, aidPerspective: 'domestic' },
    },
  ];

  if (typeof stats.budget.coaLe60k === 'number') {
    specs.push({ group: 'budget', key: 'coaLe60k', statsCount: stats.budget.coaLe60k, patch: { maxCoa: 60000 } });
  }
  if (typeof stats.budget.coaGt60k === 'number') {
    specs.push({ group: 'budget', key: 'coaGt60k', statsCount: stats.budget.coaGt60k, patch: { minCoa: 60001 } });
  }
  if (typeof stats.budget.netPriceLe35k === 'number') {
    specs.push({
      group: 'budget',
      key: 'netPriceLe35k',
      statsCount: stats.budget.netPriceLe35k,
      patch: { maxNetPrice: 35000, aidPerspective: 'domestic' },
    });
  }
  if (typeof stats.budget.netPriceGt35k === 'number') {
    specs.push({
      group: 'budget',
      key: 'netPriceGt35k',
      statsCount: stats.budget.netPriceGt35k,
      patch: { minNetPrice: 35001, aidPerspective: 'domestic' },
    });
  }

  specs.push(
    {
      group: 'school_type',
      key: 'publicControl',
      statsCount: stats.schoolType.publicControl,
      patch: { control: 'PUBLIC' },
    },
    {
      group: 'school_type',
      key: 'privateControl',
      statsCount: stats.schoolType.privateControl,
      patch: { control: 'PRIVATE_NONPROFIT' },
    },
    {
      group: 'school_type',
      key: 'smallCampus',
      statsCount: stats.schoolType.smallCampus,
      patch: { sizes: ['tiny', 'small'] },
    },
    {
      group: 'school_type',
      key: 'largeCampus',
      statsCount: stats.schoolType.largeCampus,
      patch: { sizes: ['medium', 'large'] },
    },
    {
      group: 'selectivity_outcomes',
      key: 'selective',
      statsCount: stats.selectivityOutcomes.selective,
      patch: { acceptTiers: ['ultra', 'selective'] },
    },
    {
      group: 'selectivity_outcomes',
      key: 'accessible',
      statsCount: stats.selectivityOutcomes.accessible,
      patch: { acceptTiers: ['moderate', 'accessible'] },
    },
    {
      group: 'selectivity_outcomes',
      key: 'accessibleHighGrad',
      statsCount: stats.selectivityOutcomes.accessibleHighGrad,
      patch: { acceptTiers: ['moderate', 'accessible'], gradRateMin: 0.75 },
    },
    {
      group: 'financial_aid',
      key: 'intlNeedAid',
      statsCount: stats.financialAid.intlNeedAid,
      patch: { aidPerspective: 'international', aidPolicies: ['intl_need_aid'] },
    },
    {
      group: 'financial_aid',
      key: 'intlMeritAid',
      statsCount: stats.financialAid.intlMeritAid,
      patch: { aidPerspective: 'international', aidPolicies: ['intl_merit_aid'] },
    },
    {
      group: 'financial_aid',
      key: 'intlAnyAid',
      statsCount: stats.financialAid.intlAnyAid,
      patch: { aidPerspective: 'international', aidPolicies: ['intl_need_aid', 'intl_merit_aid'] },
    },
    {
      group: 'financial_aid',
      key: 'meetsFullNeed',
      statsCount: stats.financialAid.meetsFullNeed,
      patch: { aidPerspective: 'domestic', aidPolicies: ['meets_full_need'] },
    },
    {
      group: 'financial_aid',
      key: 'domNeedBlind',
      statsCount: stats.financialAid.domNeedBlind,
      patch: { aidPerspective: 'domestic', aidPolicies: ['dom_need_blind'] },
    },
    ...(typeof stats.financialAid.noLoan === 'number'
      ? [
          {
            group: 'financial_aid',
            key: 'noLoan',
            statsCount: stats.financialAid.noLoan,
            patch: { aidPerspective: 'domestic' as const, aidPolicies: ['no_loan' as const] },
          },
        ]
      : []),
    {
      group: 'financial_aid',
      key: 'meritAid',
      statsCount: stats.financialAid.meritAid,
      patch: { meritAid: true },
    },
    {
      group: 'ranking_tier',
      key: 'top50',
      statsCount: stats.rankingTier.top50,
      patch: { rankMax: 50 },
    },
    {
      group: 'ranking_tier',
      key: 'top100',
      statsCount: stats.rankingTier.top100,
      patch: { rankMax: 100 },
    },
    {
      group: 'ranking_tier',
      key: 'ranked',
      statsCount: stats.rankingTier.ranked,
      patch: { onlyRanked: true },
    },
    {
      group: 'ranking_tier',
      key: 'pragmaticHighGrad',
      statsCount: stats.rankingTier.pragmaticHighGrad,
      patch: { gradRateMin: 0.75 },
    },
    {
      group: 'region',
      key: 'eastWest',
      statsCount: stats.region.eastWest,
      patch: { regions: ['NORTHEAST', 'WEST'] },
    },
    {
      group: 'region',
      key: 'midwestSouth',
      statsCount: stats.region.midwestSouth,
      patch: { regions: ['MIDWEST', 'SOUTH'] },
    },
    ...(typeof stats.region.northeast === 'number'
      ? [{ group: 'region', key: 'northeast', statsCount: stats.region.northeast, patch: { regions: ['NORTHEAST' as const] } }]
      : []),
    ...(typeof stats.region.west === 'number'
      ? [{ group: 'region', key: 'west', statsCount: stats.region.west, patch: { regions: ['WEST' as const] } }]
      : []),
    ...(typeof stats.region.midwest === 'number'
      ? [{ group: 'region', key: 'midwest', statsCount: stats.region.midwest, patch: { regions: ['MIDWEST' as const] } }]
      : []),
    ...(typeof stats.region.south === 'number'
      ? [{ group: 'region', key: 'south', statsCount: stats.region.south, patch: { regions: ['SOUTH' as const] } }]
      : []),
    {
      group: 'proxies',
      key: 'smallPrivateOrLac',
      statsCount: stats.proxies.smallPrivateOrLac,
      patch: { control: 'PRIVATE_NONPROFIT', sizes: ['tiny', 'small'] },
    },
    {
      group: 'proxies',
      key: 'highRetention90',
      statsCount: stats.proxies.highRetention90,
      patch: { retentionMin: 0.9 },
    },
    {
      group: 'proxies',
      key: 'highGrad85Budget60k',
      statsCount: stats.proxies.highGrad85Budget60k,
      patch: { gradRateMin: 0.85, maxCoa: 60000 },
    },
    {
      group: 'proxies',
      key: 'generousAid',
      statsCount: stats.proxies.generousAid,
      patch: { aidPolicies: ['intl_need_aid', 'intl_merit_aid', 'meets_full_need'] },
    },
    {
      group: 'proxies',
      key: 'accessibleHighGrad',
      statsCount: stats.proxies.accessibleHighGrad,
      patch: { acceptTiers: ['moderate', 'accessible'], gradRateMin: 0.75 },
    },
    {
      group: 'proxies',
      key: 'nationalResearch',
      statsCount: stats.proxies.nationalResearch,
      patch: { usnCategories: ['NATIONAL'] },
    },
    {
      group: 'proxies',
      key: 'liberalArts',
      statsCount: stats.proxies.liberalArts,
      patch: { usnCategories: ['LIBERAL_ARTS'] },
    }
  );

  for (const cipEntry of stats.majorCluster.topCips) {
    specs.push({
      group: 'major_cluster',
      key: `cip_${cipEntry.code}`,
      statsCount: cipEntry.count,
      patch: { cip: cipEntry.code },
    });
  }

  for (const perspective of PERSPECTIVES) {
    for (const axis of ALL_GUIDED_SPLIT_AXES) {
      const branches = buildAxisBranches(axis, stats, perspective, 'en', false);
      if (!branches) continue;
      for (const branch of branches) {
        specs.push({
          group: `branch:${perspective}:${axis}`,
          key: branch.id,
          statsCount: branch.count,
          patch: branch.actionPatch,
        });
      }
    }
  }

  for (const anxiety of ALL_ANXIETIES) {
    const pills = buildGuidedActionPills({
      criteria: {},
      stats,
      matchCount: stats.total,
      surface: 'home',
      language: 'en',
      effectiveSplitTurns: 0,
      primaryAnxiety: anxiety,
      hasExplicitFilterMutation: false,
    });
    for (const pill of pills) {
      if (pill.kind !== 'proxy_split' || typeof pill.count !== 'number' || !pill.actionPatch) {
        continue;
      }
      specs.push({
        group: `proxy_pill:${anxiety}`,
        key: pill.id,
        statsCount: pill.count,
        patch: pill.actionPatch,
      });
    }
  }

  return specs;
}

function pad(text: string, width: number): string {
  return text.length >= width ? text : text + ' '.repeat(width - text.length);
}

function printSummaryTable(results: ParityCheckResult[]): void {
  const groupW = Math.max(10, ...results.map((r) => r.group.length));
  const keyW = Math.max(12, ...results.map((r) => r.key.length));

  const header = `${pad('GROUP', groupW)}  ${pad('BRANCH / BUCKET', keyW)}  ${pad('STATS', 7)}  ${pad('WHERE', 7)}  ${pad('DRIFT', 6)}  STATUS`;
  console.log(header);
  console.log('-'.repeat(header.length));

  for (const r of results) {
    const status = r.ok ? 'OK' : 'DRIFT';
    console.log(
      `${pad(r.group, groupW)}  ${pad(r.key, keyW)}  ${String(r.statsCount).padStart(7)}  ${String(r.whereCount).padStart(7)}  ${String(r.drift).padStart(6)}  ${status}`
    );
  }
}

async function main(): Promise<void> {
  const rawDbUrl = process.env.DATABASE_EXPLORE_URL || process.env.DATABASE_URL;
  if (!rawDbUrl) {
    console.error(
      '[verify-guided-split-parity] Missing DATABASE_EXPLORE_URL and DATABASE_URL. Configure PostgreSQL in .env.local or .env before running.'
    );
    process.exit(1);
  }

  const pool = new pg.Pool({
    connectionString: normalizePgConnectionString(rawDbUrl),
  });

  try {
    await pool.query('SELECT 1');

    let cachedCipMap: Map<string, string[]> | null = null;
    const getCip2UnitMap = async (): Promise<Map<string, string[]>> => {
      if (!cachedCipMap) {
        cachedCipMap = await loadCip2UnitMap(pool);
      }
      return cachedCipMap;
    };

    const stats = await computeGuidedSplitStatsWithPool(pool, {}, getCip2UnitMap);
    if (stats.total <= 0) {
      console.error(
        '[verify-guided-split-parity] UniversityUndergradProfile returned 0 US rows. Ensure the database is seeded before verifying parity.'
      );
      process.exit(1);
    }

    const specs = buildBucketParitySpecs(stats);
    const results: ParityCheckResult[] = [];

    for (const spec of specs) {
      const whereCount = await countViaBuildExploreWhereClause(pool, spec.patch, getCip2UnitMap);
      const drift = spec.statsCount - whereCount;
      results.push({
        group: spec.group,
        key: spec.key,
        statsCount: spec.statsCount,
        whereCount,
        drift,
        ok: drift === 0,
      });
    }

    printSummaryTable(results);

    const drifted = results.filter((r) => !r.ok);
    console.log(
      `\n[verify-guided-split-parity] Checked ${results.length} live buckets/branches across ${stats.total} US schools: ${results.length - drifted.length} exact (0-drift), ${drifted.length} drifted.`
    );

    if (drifted.length > 0) {
      console.error('[verify-guided-split-parity] FAIL: non-zero parity drift detected.');
      process.exit(1);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[verify-guided-split-parity] Database verification failed: ${message}`);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

main();
