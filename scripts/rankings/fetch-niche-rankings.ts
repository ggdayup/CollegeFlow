import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {
  validateRankingManifest,
  type InstitutionRankingEntry,
  type InstitutionRankingManifest,
  type SubjectRankingEntry,
  type SubjectRankingManifest,
} from './schema.ts';

const TARGET_YEAR = 2026;
const DELAY_MS = 1000;
const USER_AGENT =
  'CollegeFlowDataAudit/1.0 (https://github.com/collegeflow; research)';

const INSTITUTION_OUT = path.resolve(process.cwd(), 'data/rankings/niche/2026.json');
const SUBJECT_OUT = path.resolve(process.cwd(), 'data/rankings/subjects/niche_major/2026.json');

const NICHE_MAJOR_LISTS: ReadonlyArray<{
  slug: string;
  category: string;
  sourceSubjectName: string;
  cip2: string;
}> = [
  { slug: 'best-colleges-for-computer-science', category: 'CS', sourceSubjectName: 'Computer Science', cip2: '11' },
  { slug: 'best-colleges-for-business', category: 'BUSINESS', sourceSubjectName: 'Business', cip2: '52' },
  { slug: 'best-colleges-for-engineering', category: 'ENGINEERING', sourceSubjectName: 'Engineering', cip2: '14' },
  { slug: 'best-colleges-for-economics', category: 'ECONOMICS', sourceSubjectName: 'Economics', cip2: '45' },
  { slug: 'best-colleges-for-biology', category: 'BIOLOGY', sourceSubjectName: 'Biology', cip2: '26' },
  { slug: 'best-colleges-for-psychology', category: 'PSYCHOLOGY', sourceSubjectName: 'Psychology', cip2: '42' },
  { slug: 'best-colleges-for-nursing', category: 'NURSING', sourceSubjectName: 'Nursing', cip2: '51' },
];

interface NicheEntity {
  name?: string;
  alternates?: { ipeds?: string | number };
  grades?: Array<{ label?: string; value?: string }>;
  reviewCount?: number;
  badge?: { ordinal?: number };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractPreloadedEntities(html: string): NicheEntity[] {
  const marker = 'window.__PRELOADED_STATE__';
  const start = html.indexOf(marker);
  if (start === -1) return [];
  const eqIdx = html.indexOf('=', start);
  if (eqIdx === -1) return [];
  const scriptEnd = html.indexOf('</script>', eqIdx);
  if (scriptEnd === -1) return [];

  const expr = html.slice(eqIdx + 1, scriptEnd).trim().replace(/;$/, '');
  const sandbox: Record<string, unknown> = {};
  const state = vm.runInNewContext(`(${expr})`, sandbox, { timeout: 1500 }) as Record<string, unknown>;

  const search = state?.search as Record<string, unknown> | undefined;
  const entities = (search?.entities ?? search?.results ?? []) as NicheEntity[];
  return Array.isArray(entities) ? entities : [];
}

async function fetchNichePage(url: string): Promise<NicheEntity[] | null> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    console.warn(`[Niche] Aborting cleanly: ${url} failed/timed out (${err instanceof Error ? err.message : String(err)}; no bypass attempted).`);
    return null;
  }
  if (!res.ok) {
    console.warn(`[Niche] Aborting cleanly: ${url} returned HTTP ${res.status} (gated/blocked; no bypass attempted).`);
    return null;
  }
  const html = await res.text();
  if (/captcha|verify you are human|perimeterx|cloudflare/i.test(html) && !html.includes('__PRELOADED_STATE__')) {
    console.warn(`[Niche] Aborting cleanly: ${url} returned bot/CAPTCHA challenge (no bypass attempted).`);
    return null;
  }
  return extractPreloadedEntities(html);
}

async function main() {
  const instEntries: InstitutionRankingEntry[] = [];
  let seq = 0;

  for (let page = 1; page <= 4; page++) {
    if (page > 1) await sleep(DELAY_MS);
    const url = `https://www.niche.com/colleges/search/best-colleges/?page=${page}`;
    const entities = await fetchNichePage(url);
    if (entities === null) {
      return;
    }
    for (const entity of entities) {
      const nameEn = entity.name?.trim();
      const rank = entity.badge?.ordinal ?? seq + 1;
      if (!nameEn || !Number.isInteger(rank) || rank <= 0) continue;
      seq++;
      const unitId = entity.alternates?.ipeds != null ? String(entity.alternates.ipeds).trim() : undefined;
      const overallGrade = entity.grades?.[0]?.value?.trim() || null;
      instEntries.push({
        source: 'NICHE',
        year: TARGET_YEAR,
        category: 'BEST_COLLEGES',
        ...(unitId ? { unitId } : {}),
        nameEn,
        rankInteger: rank,
        rankDisplay: overallGrade ? `${overallGrade} · #${rank}` : `#${rank}`,
        letterGrade: overallGrade,
        reviewCount: typeof entity.reviewCount === 'number' ? entity.reviewCount : null,
        isGlobal: false,
        verificationId: `NICHE-${TARGET_YEAR}-COL-${String(seq).padStart(3, '0')}`,
        sourceUrl: url,
      });
    }
  }

  if (instEntries.length > 0) {
    const instManifest: InstitutionRankingManifest = {
      kind: 'INSTITUTION',
      source: 'NICHE',
      year: TARGET_YEAR,
      generatedAt: new Date().toISOString(),
      sourceUrl: 'https://www.niche.com/colleges/search/best-colleges/',
      entries: instEntries,
    };
    validateRankingManifest(instManifest, 'data/rankings/niche/2026.json');
    await fs.mkdir(path.dirname(INSTITUTION_OUT), { recursive: true });
    await fs.writeFile(INSTITUTION_OUT, `${JSON.stringify(instManifest, null, 2)}\n`, 'utf8');
    console.log(`[Niche] Wrote ${instEntries.length} institution entries to ${INSTITUTION_OUT}`);
  }

  const subjectEntries: SubjectRankingEntry[] = [];
  let subSeq = 0;
  for (const list of NICHE_MAJOR_LISTS) {
    for (let page = 1; page <= 2; page++) {
      await sleep(DELAY_MS);
      const url = `https://www.niche.com/colleges/search/${list.slug}/?page=${page}`;
      const entities = await fetchNichePage(url);
      if (entities === null) {
        return;
      }
      for (let idx = 0; idx < entities.length; idx++) {
        const entity = entities[idx];
        const nameEn = entity.name?.trim();
        const rank = entity.badge?.ordinal ?? (page - 1) * 25 + idx + 1;
        if (!nameEn || !Number.isInteger(rank) || rank <= 0) continue;
        subSeq++;
        const unitId = entity.alternates?.ipeds != null ? String(entity.alternates.ipeds).trim() : undefined;
        subjectEntries.push({
          source: 'NICHE_MAJOR',
          year: TARGET_YEAR,
          category: list.category,
          sourceSubjectName: list.sourceSubjectName,
          degreeScope: 'UNDERGRAD',
          cip2: list.cip2,
          ...(unitId ? { unitId } : {}),
          nameEn,
          rankInteger: rank,
          rankDisplay: `#${rank}`,
          verificationId: `NICHE-${TARGET_YEAR}-MAJ-${String(subSeq).padStart(3, '0')}`,
          sourceUrl: url,
        });
      }
    }
  }

  if (subjectEntries.length > 0) {
    const subManifest: SubjectRankingManifest = {
      kind: 'SUBJECT',
      source: 'NICHE_MAJOR',
      year: TARGET_YEAR,
      generatedAt: new Date().toISOString(),
      sourceUrl: 'https://www.niche.com/colleges/rankings/',
      entries: subjectEntries,
    };
    validateRankingManifest(subManifest, 'data/rankings/subjects/niche_major/2026.json');
    await fs.mkdir(path.dirname(SUBJECT_OUT), { recursive: true });
    await fs.writeFile(SUBJECT_OUT, `${JSON.stringify(subManifest, null, 2)}\n`, 'utf8');
    console.log(`[Niche] Wrote ${subjectEntries.length} subject entries to ${SUBJECT_OUT}`);
  }
}

main().catch((err) => {
  console.error('[Niche] Fatal error:', err);
  process.exit(1);
});
