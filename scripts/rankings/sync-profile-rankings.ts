import type { Prisma } from '@prisma/client';
import type {
  OrdinalInstitutionRankingSource,
  PrincetonReviewBadge,
  RankingSnapshot,
  UniversityRankingsSummary,
} from '../../src/types/explore.ts';
import { getNicheGradeOrder, getPrincetonTopicLabel } from '../../src/utils/rankingEngine.ts';
import { createRankingsDb } from './db.ts';

const ORDINAL_SOURCES = new Set<OrdinalInstitutionRankingSource>([
  'US_NEWS',
  'QS',
  'THE',
  'WSJ',
  'NICHE',
]);

function formatTopicLabel(listKey: string): string {
  return listKey
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

async function main() {
  const { pool, prisma } = createRankingsDb();

  try {
    const lineages = await prisma.universityRankingLineage.findMany({
      where: { isVerified: true },
      orderBy: [{ year: 'desc' }, { rankInteger: 'asc' }],
    });

    const byUni = new Map<string, typeof lineages>();
    for (const row of lineages) {
      const list = byUni.get(row.universityId) ?? [];
      list.push(row);
      byUni.set(row.universityId, list);
    }

    const profiles = await prisma.universityUndergradProfile.findMany({
      select: { universityId: true },
    });
    const profileSet = new Set(profiles.map((p) => p.universityId));

    let syncedCount = 0;

    for (const [universityId, rows] of byUni.entries()) {
      if (!profileSet.has(universityId)) continue;

      const summary: UniversityRankingsSummary = {};
      const latestByOrdinalSource = new Map<OrdinalInstitutionRankingSource, (typeof rows)[number]>();
      const latestByPrincetonTopic = new Map<string, (typeof rows)[number]>();

      for (const row of rows) {
        if (ORDINAL_SOURCES.has(row.source as OrdinalInstitutionRankingSource)) {
          const src = row.source as OrdinalInstitutionRankingSource;
          const prev = latestByOrdinalSource.get(src);
          if (!prev || row.year > prev.year) {
            latestByOrdinalSource.set(src, row);
          }
        } else if (row.source === 'PRINCETON_REVIEW') {
          const prev = latestByPrincetonTopic.get(row.category);
          if (!prev || row.year > prev.year) {
            latestByPrincetonTopic.set(row.category, row);
          }
        }
      }

      for (const [src, row] of latestByOrdinalSource.entries()) {
        const snap: RankingSnapshot = {
          source: src,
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
        };
        summary[src] = snap;
      }

      const prBadges: PrincetonReviewBadge[] = Array.from(latestByPrincetonTopic.values())
        .sort((a, b) => a.rankInteger - b.rankInteger)
        .map((row) => {
          const meta =
            row.metadataJson && typeof row.metadataJson === 'object' && !Array.isArray(row.metadataJson)
              ? (row.metadataJson as Record<string, unknown>)
              : {};
          const labelEn =
            typeof meta.listLabelEn === 'string' && meta.listLabelEn.trim()
              ? meta.listLabelEn.trim()
              : formatTopicLabel(row.category);
          const labelZh =
            typeof meta.listLabelZh === 'string' && meta.listLabelZh.trim()
              ? meta.listLabelZh.trim()
              : getPrincetonTopicLabel(row.category, labelEn, 'zh');
          return {
            listKey: row.category,
            listLabelEn: labelEn,
            listLabelZh: labelZh,
            rank: row.rankInteger,
            year: row.year,
            verificationId: row.verificationId ?? '',
          };
        });

      const usn = latestByOrdinalSource.get('US_NEWS');
      const qs = latestByOrdinalSource.get('QS');
      const the = latestByOrdinalSource.get('THE');
      const wsj = latestByOrdinalSource.get('WSJ');
      const niche = latestByOrdinalSource.get('NICHE');
      const nicheGrade = niche?.letterGrade ?? null;

      await prisma.universityUndergradProfile.update({
        where: { universityId },
        data: {
          ...(usn ? { rankingUsNews: usn.rankInteger, rankingUsNewsCategory: usn.category } : {}),
          ...(qs ? { rankingQs: qs.rankInteger } : {}),
          rankingThe: the?.rankInteger ?? null,
          rankingWsj: wsj?.rankInteger ?? null,
          rankingNiche: niche?.rankInteger ?? null,
          nicheGrade,
          nicheGradeOrder: getNicheGradeOrder(nicheGrade),
          rankingsSummary:
            Object.keys(summary).length > 0
              ? (summary as unknown as Prisma.InputJsonValue)
              : undefined,
          princetonReviewBadges:
            prBadges.length > 0 ? (prBadges as unknown as Prisma.InputJsonValue) : undefined,
          princetonTopicKeys: prBadges.map((b) => b.listKey),
        },
      });
      syncedCount++;
    }

    console.log(`[Sync] Materialized rankingsSummary into ${syncedCount} UniversityUndergradProfile rows.`);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[Sync] Fatal error:', err);
  process.exit(1);
});
