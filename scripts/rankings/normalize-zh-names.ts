/**
 * @intent Normalize all Chinese university names in data/rankings/university-zh-names.json and PostgreSQL into pure Mainland Simplified Chinese (`nameZh`) plus TW/HK/MO Traditional (`nameZht`).
 * @hard-gate Supports --dry-run (default) and --apply; constructs PrismaClient via createRankingsDb() (pg.Pool + @prisma/adapter-pg).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRankingsDb } from './db.ts';
import {
  normalizeUniversityNameZh,
  toSimplified,
  toTraditional,
} from '../../src/utils/chineseLocalization.ts';

const CACHE_PATH = path.resolve(process.cwd(), 'data/rankings/university-zh-names.json');

interface ZhCacheEntry {
  nameEn: string;
  nameZh: string;
  wikidataId?: string;
}

async function main() {
  const apply = process.argv.includes('--apply');
  console.log(`[NormalizeZh] Mode: ${apply ? 'APPLY' : 'DRY-RUN'}`);

  // 1. Clean data/rankings/university-zh-names.json
  const rawJson = await fs.readFile(CACHE_PATH, 'utf8');
  const cacheData = JSON.parse(rawJson) as Record<string, ZhCacheEntry>;
  let jsonChanged = 0;
  const jsonDiffs: Array<{ key: string; before: string; after: string }> = [];

  for (const [key, entry] of Object.entries(cacheData)) {
    if (!entry.nameZh) continue;
    const cleaned = normalizeUniversityNameZh(entry.nameZh);
    if (cleaned !== entry.nameZh) {
      jsonChanged++;
      if (jsonDiffs.length < 25) {
        jsonDiffs.push({ key, before: entry.nameZh, after: cleaned });
      }
      if (apply) {
        entry.nameZh = cleaned;
      }
    }
  }

  console.log(`[NormalizeZh] university-zh-names.json: ${Object.keys(cacheData).length} entries, ${jsonChanged} need normalization.`);
  for (const d of jsonDiffs) {
    console.log(`  [JSON] ${d.key}: "${d.before}" -> "${d.after}"`);
  }

  if (apply && jsonChanged > 0) {
    await fs.writeFile(CACHE_PATH, `${JSON.stringify(cacheData, null, 2)}\n`, 'utf8');
    console.log(`[NormalizeZh] Updated ${CACHE_PATH}`);
  }

  // 2. Clean PostgreSQL tables
  const { pool, prisma } = createRankingsDb();
  try {
    const universities = await prisma.university.findMany({
      select: { id: true, nameEn: true, nameZh: true, nameZht: true },
    });

    const uniUpdates: Array<{ id: string; nameZh?: string; nameZht?: string; beforeZh: string | null; afterZh: string | null }> = [];
    for (const u of universities) {
      if (!u.nameZh) continue;
      const cleanedZh = normalizeUniversityNameZh(u.nameZh);
      const expectedZht = toTraditional(cleanedZh);
      if (cleanedZh !== u.nameZh || u.nameZht !== expectedZht) {
        uniUpdates.push({
          id: u.id,
          nameZh: cleanedZh !== u.nameZh ? cleanedZh : undefined,
          nameZht: u.nameZht !== expectedZht ? expectedZht : undefined,
          beforeZh: u.nameZh,
          afterZh: cleanedZh,
        });
      }
    }

    const profiles = await prisma.universityUndergradProfile.findMany({
      where: { nameZh: { not: null } },
      select: { universityId: true, nameZh: true },
    });
    const profileUpdates: Array<{ universityId: string; before: string; after: string }> = [];
    for (const p of profiles) {
      if (!p.nameZh) continue;
      const cleaned = normalizeUniversityNameZh(p.nameZh);
      if (cleaned !== p.nameZh) {
        profileUpdates.push({ universityId: p.universityId, before: p.nameZh, after: cleaned });
      }
    }

    console.log(`[NormalizeZh] PostgreSQL University: ${universities.length} total, ${uniUpdates.length} need nameZh/nameZht update.`);
    console.log(`[NormalizeZh] PostgreSQL UniversityUndergradProfile: ${profiles.length} with nameZh, ${profileUpdates.length} need normalization.`);
    for (const u of uniUpdates.filter((x) => x.nameZh !== undefined).slice(0, 20)) {
      console.log(`  [DB University] "${u.beforeZh}" -> "${u.afterZh}"`);
    }

    // Audit other Chinese columns in DB
    const auditChecks: Array<[string, string]> = [
      ['BroadField', 'nameZh'],
      ['DetailedField', 'nameZh'],
      ['Major', 'nameZh'],
      ['School', 'nameZh'],
      ['MetricDefinition', 'labelZh'],
      ['MetricDefinition', 'descriptionZh'],
      ['University', 'countryZh'],
    ];
    for (const [tbl, col] of auditChecks) {
      const res = await pool.query<{ val: string }>(`SELECT "${col}" AS val FROM "${tbl}" WHERE "${col}" IS NOT NULL`);
      const nonSimp = res.rows.filter((r) => toSimplified(r.val) !== r.val);
      console.log(`[NormalizeZh] Audit ${tbl}.${col}: total=${res.rows.length}, nonSimplified=${nonSimp.length}`);
    }

    if (apply) {
      await prisma.$transaction(async (tx) => {
        for (const u of uniUpdates) {
          await tx.university.update({
            where: { id: u.id },
            data: {
              ...(u.nameZh !== undefined ? { nameZh: u.nameZh } : {}),
              ...(u.nameZht !== undefined ? { nameZht: u.nameZht } : {}),
            },
          });
        }
        for (const p of profileUpdates) {
          await tx.universityUndergradProfile.update({
            where: { universityId: p.universityId },
            data: { nameZh: p.after },
          });
        }
      });
      console.log(`[NormalizeZh] Applied ${uniUpdates.length} University updates and ${profileUpdates.length} UniversityUndergradProfile updates.`);

      // Verify post-apply purity
      const postUni = await pool.query<{ val: string }>(`SELECT "nameZh" AS val FROM "University" WHERE "nameZh" IS NOT NULL`);
      const postProf = await pool.query<{ val: string }>(`SELECT "nameZh" AS val FROM "UniversityUndergradProfile" WHERE "nameZh" IS NOT NULL`);
      const uniDirty = postUni.rows.filter((r) => toSimplified(r.val) !== r.val).length;
      const profDirty = postProf.rows.filter((r) => toSimplified(r.val) !== r.val).length;
      console.log(`[NormalizeZh] Post-apply nonSimplified count -> University.nameZh=${uniDirty}, UniversityUndergradProfile.nameZh=${profDirty}`);
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[NormalizeZh] Fatal error:', err);
  process.exit(1);
});
