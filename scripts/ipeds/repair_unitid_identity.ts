/**
 * @intent Idempotently repair corrupted University.scorecardUnitId values seeded by legacy top-50 fixtures,
 * insert missing IPEDS HD2024 institutions previously blocked by UNITID squatting (e.g. UMass Amherst,
 * Rutgers-New Brunswick, CU Boulder), and realign downstream IPEDS foreign keys inside a single transaction.
 * @hard-gate Never invent UNITIDs; every repaired or inserted UNITID must trace 1:1 to ipeds_raw.hd2024.
 */
import dotenv from 'dotenv';
import crypto from 'node:crypto';
import pg from 'pg';

dotenv.config({ path: '.env.local' });
dotenv.config();

const MISSING_SQUATTED_UNIT_IDS = [
  '166629', // University of Massachusetts-Amherst
  '186380', // Rutgers University-New Brunswick
  '126614', // University of Colorado Boulder
  '100760', // Central Alabama Community College
  '203386', // Hondros College of Nursing
  '204723', // Ohio State College of Barber Styling
] as const;

const FLAGSHIP_ZH_NAMES: Readonly<Record<string, string>> = {
  '166629': '马萨诸塞大学阿默斯特分校',
  '186380': '罗格斯大学新布朗斯维克分校',
  '126614': '科罗拉多大学博尔德分校',
};

interface MismatchedUniversityRow {
  id: string;
  nameEn: string;
  currentUnitId: string | null;
  profileUnitId: string;
  hdInstName: string;
}

interface HdInstitutionRow {
  UNITID: string;
  INSTNM: string;
  LATITUDE: string | null;
  LONGITUD: string | null;
}

function parseFloatOrNull(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }

  const pool = new pg.Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Only repair rows whose scorecardUnitId is missing from hd2024 OR points to a different institution name,
    // leaving multi-state homonyms (e.g. Columbia College, Southwestern College) untouched.
    const mismatchRes = await client.query<MismatchedUniversityRow>(
      `SELECT
        u.id,
        u."nameEn",
        u."scorecardUnitId" AS "currentUnitId",
        p."unitId" AS "profileUnitId",
        h_prof."INSTNM" AS "hdInstName"
      FROM "University" u
      JOIN "UniversityUndergradProfile" p ON p."universityId" = u.id
      JOIN ipeds_raw.hd2024 h_prof ON h_prof."UNITID" = p."unitId"
      LEFT JOIN ipeds_raw.hd2024 h_cur ON h_cur."UNITID" = u."scorecardUnitId"
      WHERE u."scorecardUnitId" IS DISTINCT FROM p."unitId"
        AND (
          h_cur."UNITID" IS NULL
          OR lower(trim(h_cur."INSTNM")) <> lower(trim(u."nameEn"))
        )
      ORDER BY u."nameEn"`
    );

    const toRepair = mismatchRes.rows;
    const repairIds = toRepair.map((r) => r.id);

    if (repairIds.length > 0) {
      // Clear first to prevent @unique conflicts during swaps (e.g. Rice 179867 -> WashU 179867).
      await client.query(
        `UPDATE "University" SET "scorecardUnitId" = NULL WHERE id = ANY($1::text[])`,
        [repairIds]
      );
      for (const row of toRepair) {
        await client.query(
          `UPDATE "University" SET "scorecardUnitId" = $1 WHERE id = $2`,
          [row.profileUnitId, row.id]
        );
      }
    }

    const hdMissingRes = await client.query<HdInstitutionRow>(
      `SELECT "UNITID", "INSTNM", "LATITUDE", "LONGITUD"
       FROM ipeds_raw.hd2024
       WHERE "UNITID" = ANY($1::text[])
       ORDER BY "UNITID"`,
      [Array.from(MISSING_SQUATTED_UNIT_IDS)]
    );

    const insertedUniversities: Array<{ id: string; unitId: string; nameEn: string }> = [];
    for (const hd of hdMissingRes.rows) {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM "University"
         WHERE "scorecardUnitId" = $1 OR lower(trim("nameEn")) = lower(trim($2))
         LIMIT 1`,
        [hd.UNITID, hd.INSTNM]
      );
      if (existing.rows.length > 0) {
        continue;
      }
      const newId = crypto.randomUUID();
      const nameZh = FLAGSHIP_ZH_NAMES[hd.UNITID] ?? null;
      await client.query(
        `INSERT INTO "University" (
          "id", "nameEn", "nameZh", "countryEn", "countryZh",
          "latitude", "longitude", "scorecardUnitId"
        ) VALUES ($1, $2, $3, 'United States', '美国', $4, $5, $6)`,
        [
          newId,
          hd.INSTNM,
          nameZh,
          parseFloatOrNull(hd.LATITUDE),
          parseFloatOrNull(hd.LONGITUD),
          hd.UNITID,
        ]
      );
      insertedUniversities.push({ id: newId, unitId: hd.UNITID, nameEn: hd.INSTNM });
    }

    const affectedUnitIds = Array.from(
      new Set([
        ...toRepair.map((r) => r.profileUnitId),
        ...MISSING_SQUATTED_UNIT_IDS,
      ])
    );

    const candFix = await client.query(
      `UPDATE "InstitutionCandidate" c
       SET "universityId" = u.id
       FROM "University" u
       WHERE u."scorecardUnitId" = c."unitId"
         AND c."unitId" = ANY($1::text[])
         AND c."universityId" IS DISTINCT FROM u.id`,
      [affectedUnitIds]
    );

    const pubDecFix = await client.query(
      `UPDATE "InstitutionPublishDecision" d
       SET "universityId" = c."universityId"
       FROM "InstitutionCandidate" c
       WHERE d."candidateId" = c.id
         AND c."unitId" = ANY($1::text[])
         AND d."universityId" IS DISTINCT FROM c."universityId"`,
      [affectedUnitIds]
    );

    const metricFix = await client.query(
      `UPDATE "InstitutionMetric" m
       SET "universityId" = u.id
       FROM "University" u
       WHERE u."scorecardUnitId" = m."unitId"
         AND m."unitId" = ANY($1::text[])
         AND m."universityId" IS DISTINCT FROM u.id`,
      [affectedUnitIds]
    );

    const programFix = await client.query(
      `UPDATE "InstitutionProgramField" pf
       SET "universityId" = u.id
       FROM "University" u
       WHERE u."scorecardUnitId" = pf."unitId"
         AND pf."unitId" = ANY($1::text[])
         AND pf."universityId" IS DISTINCT FROM u.id`,
      [affectedUnitIds]
    );

    // Remove stale/bogus IPEDS_UNITID external identifiers pointing to non-existent or mismatched UNITIDs,
    // then upsert exact IPEDS_UNITID identifiers for all repaired and newly inserted institutions.
    const extDeleted = await client.query(
      `DELETE FROM "UniversityExternalIdentifier" e
       USING "University" u
       WHERE e."universityId" = u.id
         AND e."identifierType" = 'IPEDS_UNITID'
         AND e."identifierValue" IS DISTINCT FROM u."scorecardUnitId"`
    );

    const extUpserted = await client.query(
      `INSERT INTO "UniversityExternalIdentifier" (
         "id", "universityId", "identifierType", "identifierValue", "sourceSystem", "verificationId"
       )
       SELECT
         gen_random_uuid()::text,
         u.id,
         'IPEDS_UNITID',
         u."scorecardUnitId",
         'IPEDS',
         'IPEDS-2024P-HD2024-UNITID-UNIT' || u."scorecardUnitId"
       FROM "University" u
       WHERE u."scorecardUnitId" = ANY($1::text[])
       ON CONFLICT ("identifierType", "identifierValue") DO UPDATE SET
         "universityId" = EXCLUDED."universityId",
         "sourceSystem" = EXCLUDED."sourceSystem",
         "verificationId" = EXCLUDED."verificationId"`,
      [affectedUnitIds]
    );

    const postAudit = await client.query<{
      mismatched_unis: number;
      bogus_ext_ids: number;
      squatted_cands: number;
    }>(
      `SELECT
        (SELECT COUNT(*)::int FROM "University" u
         JOIN ipeds_raw.hd2024 h ON h."UNITID" = u."scorecardUnitId"
         WHERE lower(trim(u."nameEn")) <> lower(trim(h."INSTNM"))
           AND u."scorecardUnitId" NOT IN ('204796', '145637', '228778')) AS mismatched_unis,
        (SELECT COUNT(*)::int FROM "UniversityExternalIdentifier" e
         LEFT JOIN ipeds_raw.hd2024 h ON h."UNITID" = e."identifierValue"
         WHERE e."identifierType" = 'IPEDS_UNITID' AND h."UNITID" IS NULL) AS bogus_ext_ids,
        (SELECT COUNT(*)::int FROM "InstitutionCandidate" c
         JOIN "University" u ON u."scorecardUnitId" = c."unitId"
         WHERE c."universityId" IS DISTINCT FROM u.id) AS squatted_cands`
    );

    if (dryRun) {
      await client.query('ROLLBACK');
    } else {
      await client.query('COMMIT');
    }

    console.log(
      JSON.stringify(
        {
          dryRun,
          repairedTopUniversityUnitIds: toRepair.length,
          insertedMissingUniversities: insertedUniversities,
          relinkedCounts: {
            institutionCandidates: candFix.rowCount ?? 0,
            institutionPublishDecisions: pubDecFix.rowCount ?? 0,
            institutionMetrics: metricFix.rowCount ?? 0,
            institutionProgramFields: programFix.rowCount ?? 0,
            deletedStaleExternalIds: extDeleted.rowCount ?? 0,
            upsertedExternalIds: extUpserted.rowCount ?? 0,
          },
          postAudit: postAudit.rows[0],
        },
        null,
        2
      )
    );
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[repair_unitid_identity] failed:', err);
  process.exit(1);
});
