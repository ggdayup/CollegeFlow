import { createRankingsDb } from './db.ts';

async function main() {
  const { pool, prisma } = createRankingsDb();

  try {
    const [
      lineageBySource,
      majorBySource,
      badLineageVerification,
      badLineageRank,
      badMajorVerification,
      badMajorRank,
      profileSummaryCount,
    ] = await Promise.all([
      pool.query<{ source: string; cnt: string; max_year: number }>(
        `SELECT "source", COUNT(*)::text AS cnt, MAX("year")::int AS max_year
         FROM "UniversityRankingLineage"
         GROUP BY "source"
         ORDER BY "source" ASC`
      ),
      pool.query<{ source: string; category: string; cnt: string; max_year: number }>(
        `SELECT "source", "category", COUNT(*)::text AS cnt, MAX("year")::int AS max_year
         FROM "MajorRanking"
         GROUP BY "source", "category"
         ORDER BY "source" ASC, "category" ASC`
      ),
      pool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM "UniversityRankingLineage"
         WHERE "verificationId" IS NULL OR BTRIM("verificationId") = ''`
      ),
      pool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM "UniversityRankingLineage"
         WHERE "rankInteger" <= 0`
      ),
      pool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM "MajorRanking"
         WHERE "verificationId" IS NULL OR BTRIM("verificationId") = ''`
      ),
      pool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM "MajorRanking"
         WHERE "rankInteger" <= 0`
      ),
      pool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM "UniversityUndergradProfile"
         WHERE "rankingsSummary" IS NOT NULL`
      ),
    ]);

    const violations = {
      missingLineageVerificationId: Number(badLineageVerification.rows[0]?.cnt ?? 0),
      invalidLineageRank: Number(badLineageRank.rows[0]?.cnt ?? 0),
      missingMajorVerificationId: Number(badMajorVerification.rows[0]?.cnt ?? 0),
      invalidMajorRank: Number(badMajorRank.rows[0]?.cnt ?? 0),
    };

    console.log('=== Rankings Verification Audit ===');
    console.log('UniversityRankingLineage by source:', lineageBySource.rows);
    console.log('MajorRanking by source/category:', majorBySource.rows);
    console.log('Profiles with rankingsSummary:', Number(profileSummaryCount.rows[0]?.cnt ?? 0));
    console.log('Integrity violations:', violations);

    const totalViolations = Object.values(violations).reduce((sum, n) => sum + n, 0);
    if (totalViolations > 0) {
      console.error(`[Verify] FAILED with ${totalViolations} integrity violation(s).`);
      process.exitCode = 1;
    } else {
      console.log('[Verify] PASSED: 0 missing verificationIds, 0 invalid ranks.');
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[Verify] Fatal error:', err);
  process.exit(1);
});
