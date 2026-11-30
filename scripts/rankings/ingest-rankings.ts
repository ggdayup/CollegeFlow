/**
 * @intent Idempotently ingest verified multi-source institution and subject ranking manifests into PostgreSQL.
 * @hard-gate Skip non-manifest metadata files (aliases, CIP map, ZH name cache) and never guess unmatched institutions.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Prisma } from '@prisma/client';
import { createRankingsDb } from './db.ts';
import { validateRankingManifest, type RankingManifest } from './schema.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data/rankings');
const ALIAS_FILE = path.join(DATA_DIR, 'institution-aliases.json');
const UNMATCHED_OUT = path.resolve(process.cwd(), 'scratch/unmatched-rankings.json');

export const NON_MANIFEST_FILES: ReadonlySet<string> = new Set([
  'institution-aliases.json',
  'subject-cip-map.json',
  'university-zh-names.json',
]);

interface UnmatchedRecord {
  file: string;
  source: string;
  category: string;
  year: number;
  unitId?: string;
  wikidataId?: string;
  nameEn?: string;
  verificationId: string;
}

export async function collectManifestFiles(dir: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'raw') continue;
      results.push(...(await collectManifestFiles(fullPath)));
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.json') &&
      !NON_MANIFEST_FILES.has(entry.name)
    ) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function normalizeNameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function buildCanonicalKeys(name: string): string[] {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/&/g, ' and ')
    .replace(/\bst\.\s*/g, 'st ')
    .replace(/[–—,-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const keys = new Set<string>();
  if (base) keys.add(base);

  const withoutMainCampus = base.replace(/\s+main campus$/, '').trim();
  if (withoutMainCampus && withoutMainCampus !== base) {
    keys.add(withoutMainCampus);
  }

  const withoutAt = base.replace(/\s+at\s+/g, ' ').replace(/\s+/g, ' ').trim();
  if (withoutAt && withoutAt !== base) {
    keys.add(withoutAt);
  }

  return Array.from(keys);
}

async function loadAliases(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const raw = await fs.readFile(ALIAS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, string>;
    for (const [alias, target] of Object.entries(parsed)) {
      if (alias.trim() && typeof target === 'string' && target.trim()) {
        map.set(normalizeNameKey(alias), target.trim());
      }
    }
  } catch {
    // Alias file is optional.
  }
  return map;
}

async function main() {
  const cliArgs = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
  const files =
    cliArgs.length > 0
      ? cliArgs.map((p) => path.resolve(process.cwd(), p))
      : await collectManifestFiles(DATA_DIR);

  if (files.length === 0) {
    console.log('[Ingest] No manifest files found.');
    return;
  }

  const aliases = await loadAliases();
  const { pool, prisma } = createRankingsDb();

  try {
    const universities = await prisma.university.findMany({
      select: {
        id: true,
        nameEn: true,
        scorecardUnitId: true,
        wikidataId: true,
      },
    });

    const byUnitId = new Map<string, string>();
    const byWikidataId = new Map<string, string>();
    const byNameLower = new Map<string, string>();
    const byCanonicalKey = new Map<string, string | null>();

    for (const u of universities) {
      if (u.scorecardUnitId) byUnitId.set(u.scorecardUnitId.trim(), u.id);
      if (u.wikidataId) byWikidataId.set(u.wikidataId.trim(), u.id);
      byNameLower.set(normalizeNameKey(u.nameEn), u.id);

      for (const cKey of buildCanonicalKeys(u.nameEn)) {
        const existing = byCanonicalKey.get(cKey);
        if (existing === undefined) {
          byCanonicalKey.set(cKey, u.id);
        } else if (existing !== u.id) {
          // Ambiguous canonical key across multiple institutions; disable to prevent guessing.
          byCanonicalKey.set(cKey, null);
        }
      }
    }

    function resolveUniversityId(entry: {
      unitId?: string;
      wikidataId?: string;
      nameEn?: string;
    }): string | null {
      if (entry.unitId) {
        const hit = byUnitId.get(entry.unitId.trim());
        if (hit) return hit;
      }
      if (entry.wikidataId) {
        const hit = byWikidataId.get(entry.wikidataId.trim());
        if (hit) return hit;
      }
      if (entry.nameEn) {
        const key = normalizeNameKey(entry.nameEn);
        const direct = byNameLower.get(key);
        if (direct) return direct;

        const aliasTarget = aliases.get(key);
        if (aliasTarget) {
          if (/^\d{6}$/.test(aliasTarget)) {
            const byUnit = byUnitId.get(aliasTarget);
            if (byUnit) return byUnit;
          }
          const byAliasName = byNameLower.get(normalizeNameKey(aliasTarget));
          if (byAliasName) return byAliasName;
        }

        for (const cKey of buildCanonicalKeys(entry.nameEn)) {
          const hit = byCanonicalKey.get(cKey);
          if (hit) return hit;
        }
      }
      return null;
    }

    let totalEntries = 0;
    let totalMatched = 0;
    let institutionUpserts = 0;
    let subjectUpserts = 0;
    const unmatched: UnmatchedRecord[] = [];

    for (const file of files) {
      const rel = path.relative(process.cwd(), file);
      const raw = JSON.parse(await fs.readFile(file, 'utf8')) as unknown;
      const manifest: RankingManifest = validateRankingManifest(raw, rel);

      let fileMatched = 0;
      let fileUnmatched = 0;

      if (manifest.kind === 'INSTITUTION') {
        for (const entry of manifest.entries) {
          totalEntries++;
          const universityId = resolveUniversityId(entry);
          if (!universityId) {
            fileUnmatched++;
            unmatched.push({
              file: rel,
              source: entry.source,
              category: entry.category,
              year: entry.year,
              unitId: entry.unitId,
              wikidataId: entry.wikidataId,
              nameEn: entry.nameEn,
              verificationId: entry.verificationId,
            });
            continue;
          }

          totalMatched++;
          fileMatched++;

          await prisma.universityRankingLineage.upsert({
            where: {
              universityId_year_source_category: {
                universityId,
                year: entry.year,
                source: entry.source,
                category: entry.category,
              },
            },
            update: {
              rankInteger: entry.rankInteger,
              rankUpper: entry.rankUpper ?? null,
              rankDisplay: entry.rankDisplay ?? null,
              letterGrade: entry.letterGrade ?? null,
              score: entry.score ?? null,
              totalRanked: entry.totalRanked ?? null,
              tieCount: entry.tieCount ?? 0,
              reviewCount: entry.reviewCount ?? null,
              isGlobal: entry.isGlobal ?? (entry.source === 'QS' || entry.source === 'THE'),
              verificationId: entry.verificationId,
              sourceUrl: entry.sourceUrl ?? null,
              metadataJson: (entry.metadataJson ?? undefined) as Prisma.InputJsonValue | undefined,
              isVerified: true,
              verifiedBy: 'ingest-rankings',
              verifiedAt: new Date(),
            },
            create: {
              universityId,
              year: entry.year,
              source: entry.source,
              category: entry.category,
              rankInteger: entry.rankInteger,
              rankUpper: entry.rankUpper ?? null,
              rankDisplay: entry.rankDisplay ?? null,
              letterGrade: entry.letterGrade ?? null,
              score: entry.score ?? null,
              totalRanked: entry.totalRanked ?? null,
              tieCount: entry.tieCount ?? 0,
              reviewCount: entry.reviewCount ?? null,
              isGlobal: entry.isGlobal ?? (entry.source === 'QS' || entry.source === 'THE'),
              verificationId: entry.verificationId,
              sourceUrl: entry.sourceUrl ?? null,
              metadataJson: (entry.metadataJson ?? undefined) as Prisma.InputJsonValue | undefined,
              isVerified: true,
              verifiedBy: 'ingest-rankings',
              verifiedAt: new Date(),
            },
          });
          institutionUpserts++;
        }
      } else {
        for (const entry of manifest.entries) {
          totalEntries++;
          const universityId = resolveUniversityId(entry);
          if (!universityId) {
            fileUnmatched++;
            unmatched.push({
              file: rel,
              source: entry.source,
              category: entry.category,
              year: entry.year,
              unitId: entry.unitId,
              wikidataId: entry.wikidataId,
              nameEn: entry.nameEn,
              verificationId: entry.verificationId,
            });
            continue;
          }

          totalMatched++;
          fileMatched++;

          await prisma.majorRanking.upsert({
            where: {
              universityId_source_category_degreeScope_sourceSubjectName_year: {
                universityId,
                source: entry.source,
                category: entry.category,
                degreeScope: entry.degreeScope,
                sourceSubjectName: entry.sourceSubjectName,
                year: entry.year,
              },
            },
            update: {
              cip2: entry.cip2 ?? null,
              standardMajorId: entry.standardMajorId ?? null,
              rankInteger: entry.rankInteger,
              rankUpper: entry.rankUpper ?? null,
              rankDisplay: entry.rankDisplay ?? null,
              tieCount: entry.tieCount ?? 0,
              totalRanked: entry.totalRanked ?? null,
              snapshotDate: entry.snapshotDate ? new Date(entry.snapshotDate) : null,
              verificationId: entry.verificationId,
              sourceUrl: entry.sourceUrl ?? null,
            },
            create: {
              universityId,
              source: entry.source,
              category: entry.category,
              degreeScope: entry.degreeScope,
              sourceSubjectName: entry.sourceSubjectName,
              year: entry.year,
              cip2: entry.cip2 ?? null,
              standardMajorId: entry.standardMajorId ?? null,
              rankInteger: entry.rankInteger,
              rankUpper: entry.rankUpper ?? null,
              rankDisplay: entry.rankDisplay ?? null,
              tieCount: entry.tieCount ?? 0,
              totalRanked: entry.totalRanked ?? null,
              snapshotDate: entry.snapshotDate ? new Date(entry.snapshotDate) : null,
              verificationId: entry.verificationId,
              sourceUrl: entry.sourceUrl ?? null,
            },
          });
          subjectUpserts++;
        }
      }

      const pct =
        manifest.entries.length > 0
          ? ((fileMatched / manifest.entries.length) * 100).toFixed(1)
          : '0.0';
      console.log(
        `[Ingest] ${rel}: matched ${fileMatched}/${manifest.entries.length} (${pct}%), unmatched ${fileUnmatched}`
      );
    }

    await fs.mkdir(path.dirname(UNMATCHED_OUT), { recursive: true });
    await fs.writeFile(UNMATCHED_OUT, `${JSON.stringify(unmatched, null, 2)}\n`, 'utf8');

    console.log(
      `[Ingest] Summary: ${totalMatched}/${totalEntries} matched, ${institutionUpserts} institution rows upserted, ${subjectUpserts} subject rows upserted, ${unmatched.length} unmatched (written to scratch/unmatched-rankings.json).`
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((err) => {
    console.error('[Ingest] Fatal error:', err);
    process.exit(1);
  });
}
