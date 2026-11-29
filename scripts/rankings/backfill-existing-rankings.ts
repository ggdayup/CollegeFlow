import { createRankingsDb } from './db.ts';

const BACKFILL_YEAR = 2026;

async function main() {
  const { pool, prisma } = createRankingsDb();

  try {
    const profiles = await prisma.universityUndergradProfile.findMany({
      where: {
        OR: [{ rankingUsNews: { not: null } }, { rankingQs: { not: null } }],
      },
      select: {
        universityId: true,
        nameEn: true,
        rankingUsNews: true,
        rankingQs: true,
      },
      orderBy: [{ rankingUsNews: 'asc' }, { rankingQs: 'asc' }, { nameEn: 'asc' }],
    });

    let usNewsCount = 0;
    let qsCount = 0;

    for (const profile of profiles) {
      if (profile.rankingUsNews != null && profile.rankingUsNews > 0) {
        usNewsCount++;
        const seq = String(usNewsCount).padStart(3, '0');
        await prisma.universityRankingLineage.upsert({
          where: {
            universityId_year_source_category: {
              universityId: profile.universityId,
              year: BACKFILL_YEAR,
              source: 'US_NEWS',
              category: 'NATIONAL',
            },
          },
          update: {
            rankInteger: profile.rankingUsNews,
            rankDisplay: `#${profile.rankingUsNews}`,
            isGlobal: false,
            isVerified: true,
            verifiedBy: 'backfill-existing-rankings',
            verifiedAt: new Date(),
            verificationId: `USN-${BACKFILL_YEAR}-NAT-${seq}`,
          },
          create: {
            universityId: profile.universityId,
            year: BACKFILL_YEAR,
            source: 'US_NEWS',
            category: 'NATIONAL',
            rankInteger: profile.rankingUsNews,
            rankDisplay: `#${profile.rankingUsNews}`,
            isGlobal: false,
            isVerified: true,
            verifiedBy: 'backfill-existing-rankings',
            verifiedAt: new Date(),
            verificationId: `USN-${BACKFILL_YEAR}-NAT-${seq}`,
          },
        });
      }

      if (profile.rankingQs != null && profile.rankingQs > 0) {
        qsCount++;
        const seq = String(qsCount).padStart(3, '0');
        await prisma.universityRankingLineage.upsert({
          where: {
            universityId_year_source_category: {
              universityId: profile.universityId,
              year: BACKFILL_YEAR,
              source: 'QS',
              category: 'WORLD',
            },
          },
          update: {
            rankInteger: profile.rankingQs,
            rankDisplay: `#${profile.rankingQs}`,
            isGlobal: true,
            isVerified: true,
            verifiedBy: 'backfill-existing-rankings',
            verifiedAt: new Date(),
            verificationId: `QS-${BACKFILL_YEAR}-WUR-${seq}`,
          },
          create: {
            universityId: profile.universityId,
            year: BACKFILL_YEAR,
            source: 'QS',
            category: 'WORLD',
            rankInteger: profile.rankingQs,
            rankDisplay: `#${profile.rankingQs}`,
            isGlobal: true,
            isVerified: true,
            verifiedBy: 'backfill-existing-rankings',
            verifiedAt: new Date(),
            verificationId: `QS-${BACKFILL_YEAR}-WUR-${seq}`,
          },
        });
      }
    }

    console.log(
      `[Backfill] Upserted ${usNewsCount} US_NEWS and ${qsCount} QS verified lineage rows from existing UniversityUndergradProfile records.`
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[Backfill] Fatal error:', err);
  process.exit(1);
});
