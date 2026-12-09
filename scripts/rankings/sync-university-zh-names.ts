import fs from 'node:fs/promises';
import path from 'node:path';
import { createRankingsDb } from './db.ts';
import { normalizeUniversityNameZh, toTraditional } from '../../src/utils/chineseLocalization.ts';

const USER_AGENT = 'CollegeFlowDataAudit/1.0 (https://github.com/collegeflow; research)';
const WIKI_BATCH_SIZE = 45;
const WD_BATCH_SIZE = 50;
const BATCH_DELAY_MS = 800;
const CACHE_OUT = path.resolve(process.cwd(), 'data/rankings/university-zh-names.json');

const CJK_REGEX = /[\u4e00-\u9fff]/;

const DB_NAME_TO_WIKI_TITLE: Readonly<Record<string, string>> = {
  'University of California-Berkeley': 'University of California, Berkeley',
  'University of California-Los Angeles': 'University of California, Los Angeles',
  'University of California-San Diego': 'University of California, San Diego',
  'University of California-Davis': 'University of California, Davis',
  'University of California-Irvine': 'University of California, Irvine',
  'University of California-Santa Barbara': 'University of California, Santa Barbara',
  'University of California-Santa Cruz': 'University of California, Santa Cruz',
  'University of California-Riverside': 'University of California, Riverside',
  'University of California-Merced': 'University of California, Merced',
  'University of Illinois at Urbana-Champaign': 'University of Illinois Urbana-Champaign',
  'University of Illinois Chicago': 'University of Illinois Chicago',
  'Georgia Institute of Technology-Main Campus': 'Georgia Institute of Technology',
  'University of Washington-Seattle Campus': 'University of Washington',
  'University of Michigan-Ann Arbor': 'University of Michigan',
  'University of Maryland-College Park': 'University of Maryland, College Park',
  'University of Maryland-Baltimore County': 'University of Maryland, Baltimore County',
  'University of Massachusetts-Amherst': 'University of Massachusetts Amherst',
  'University of Wisconsin-Madison': 'University of Wisconsin–Madison',
  'The Ohio State University-Main Campus': 'Ohio State University',
  'Ohio State University-Main Campus': 'Ohio State University',
  'Pennsylvania State University-Main Campus': 'Pennsylvania State University',
  'Purdue University-Main Campus': 'Purdue University',
  'University of Virginia-Main Campus': 'University of Virginia',
  'University of Minnesota-Twin Cities': 'University of Minnesota',
  'Texas A&M University-College Station': 'Texas A&M University',
  'Virginia Polytechnic Institute and State University': 'Virginia Tech',
  'North Carolina State University at Raleigh': 'North Carolina State University',
  'Columbia University in the City of New York': 'Columbia University',
  'Washington University in St Louis': 'Washington University in St. Louis',
  'University of Pittsburgh-Pittsburgh Campus': 'University of Pittsburgh',
  'Indiana University-Bloomington': 'Indiana University Bloomington',
  'The University of Tennessee-Knoxville': 'University of Tennessee',
  'Arizona State University Campus Immersion': 'Arizona State University',
  'Tulane University of Louisiana': 'Tulane University',
  'Louisiana State University and Agricultural & Mechanical College': 'Louisiana State University',
  'Rutgers University-New Brunswick': 'Rutgers University',
  'University of Nebraska-Lincoln': 'University of Nebraska–Lincoln',
  'University of Missouri-Columbia': 'University of Missouri',
  'University of Oklahoma-Norman Campus': 'University of Oklahoma',
  'University of Cincinnati-Main Campus': 'University of Cincinnati',
  'University of South Carolina-Columbia': 'University of South Carolina',
  'The University of Texas at Austin': 'University of Texas at Austin',
  'The University of Texas at Dallas': 'University of Texas at Dallas',
  'The University of Alabama': 'University of Alabama',
  'Colorado State University-Fort Collins': 'Colorado State University',
  'University of New Mexico-Main Campus': 'University of New Mexico',
  'University of New Hampshire-Main Campus': 'University of New Hampshire',
  'Ohio University-Main Campus': 'Ohio University',
  'Oklahoma State University-Main Campus': 'Oklahoma State University–Stillwater',
  'The University of the South': 'Sewanee: The University of the South',
  'Franklin and Marshall College': 'Franklin & Marshall College',
  'St Olaf College': 'St. Olaf College',
  'CUNY Bernard M Baruch College': 'Baruch College',
  'CUNY Brooklyn College': 'Brooklyn College',
  'CUNY City College': 'City College of New York',
  'CUNY Hunter College': 'Hunter College',
  'CUNY Queens College': 'Queens College, City University of New York',
  'College of Staten Island CUNY': 'College of Staten Island',
  'SUNY at Purchase College': 'Purchase College',
  'Pratt Institute-Main': 'Pratt Institute',
  'Miami University-Oxford': 'Miami University',
  'University of Nevada-Reno': 'University of Nevada, Reno',
  'University of Nevada-Las Vegas': 'University of Nevada, Las Vegas',
  'University of Missouri-Kansas City': 'University of Missouri–Kansas City',
  'University of Wisconsin-Milwaukee': 'University of Wisconsin–Milwaukee',
  'California Polytechnic State University-San Luis Obispo': 'California Polytechnic State University, San Luis Obispo',
  'California State Polytechnic University-Pomona': 'California State Polytechnic University, Pomona',
  'Brigham Young University-Provo': 'Brigham Young University',
  'Brigham Young University-Idaho': 'Brigham Young University–Idaho',
  'Brigham Young University-Hawaii': 'Brigham Young University–Hawaii',
};

function toWikiTitle(nameEn: string): string {
  if (DB_NAME_TO_WIKI_TITLE[nameEn]) {
    return DB_NAME_TO_WIKI_TITLE[nameEn];
  }
  return nameEn
    .replace(/-Main Campus$/i, '')
    .replace(/-Main$/i, '')
    .replace(/-Seattle Campus$/i, '')
    .replace(/-Pittsburgh Campus$/i, '')
    .replace(/^University of California-([A-Za-z ]+)$/, 'University of California, $1')
    .replace(/^California State University-([A-Za-z ]+)$/, 'California State University, $1')
    .replace(/^University of Massachusetts-([A-Za-z ]+)$/, 'University of Massachusetts $1')
    .replace(/^University of Wisconsin-([A-Za-z ]+)$/, 'University of Wisconsin–$1')
    .trim();
}

function cleanZhLabel(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/\s*[（(][^）)]*[）)]\s*$/, '')
    .trim();
  if (!cleaned || !CJK_REGEX.test(cleaned)) {
    return null;
  }
  return normalizeUniversityNameZh(cleaned);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface TargetUni {
  universityId: string;
  unitId: string | null;
  nameEn: string;
  existingZh: string | null;
  wikidataId: string | null;
  wikiTitle: string;
}

async function main() {
  const { pool, prisma } = createRankingsDb();

  try {
    const targetRes = await pool.query<{
      universityId: string;
      unitId: string | null;
      nameEn: string;
      nameZh: string | null;
      wikidataId: string | null;
    }>(
      `SELECT
        p."universityId",
        p."unitId",
        p."nameEn",
        p."nameZh",
        u."wikidataId"
       FROM "UniversityUndergradProfile" p
       JOIN "University" u ON u.id = p."universityId"
       WHERE p."rankingsSummary" IS NOT NULL
          OR EXISTS (SELECT 1 FROM "MajorRanking" mr WHERE mr."universityId" = p."universityId")
       ORDER BY p."rankingUsNews" ASC NULLS LAST, p."nameEn" ASC`
    );

    const allRanked = targetRes.rows;
    const beforeHasZh = allRanked.filter(
      (r) => r.nameZh && r.nameZh.trim() && r.nameZh.trim() !== r.nameEn.trim()
    ).length;

    const missingTargets: TargetUni[] = allRanked
      .filter((r) => !r.nameZh || !r.nameZh.trim() || r.nameZh.trim() === r.nameEn.trim())
      .map((r) => ({
        universityId: r.universityId,
        unitId: r.unitId,
        nameEn: r.nameEn,
        existingZh: r.nameZh,
        wikidataId: r.wikidataId,
        wikiTitle: toWikiTitle(r.nameEn),
      }));

    console.log(
      `[ZhSync] Ranked universities: ${allRanked.length} total, ${beforeHasZh} already have nameZh, ${missingTargets.length} missing.`
    );

    // Pass 1: Wikipedia API (pageprops=wikibase_item + langlinks=zh)
    const byWikiTitleLower = new Map<string, TargetUni[]>();
    for (const t of missingTargets) {
      const k = t.wikiTitle.toLowerCase();
      const list = byWikiTitleLower.get(k) ?? [];
      list.push(t);
      byWikiTitleLower.set(k, list);
    }

    const uniqueWikiTitles = Array.from(new Set(missingTargets.map((t) => t.wikiTitle)));
    const discoveredQidByUniId = new Map<string, string>();
    const zhWikiTitleByUniId = new Map<string, string>();

    for (const t of missingTargets) {
      if (t.wikidataId) {
        discoveredQidByUniId.set(t.universityId, t.wikidataId);
      }
    }

    const wikiBatches = Math.ceil(uniqueWikiTitles.length / WIKI_BATCH_SIZE);
    for (let start = 0; start < uniqueWikiTitles.length; start += WIKI_BATCH_SIZE) {
      if (start > 0) await sleep(BATCH_DELAY_MS);
      const batch = uniqueWikiTitles.slice(start, start + WIKI_BATCH_SIZE);
      const params = new URLSearchParams({
        action: 'query',
        prop: 'pageprops|langlinks',
        ppprop: 'wikibase_item',
        lllang: 'zh',
        lllimit: '500',
        redirects: '1',
        format: 'json',
        formatversion: '2',
        titles: batch.join('|'),
      });
      const url = `https://en.wikipedia.org/w/api.php?${params.toString()}`;
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) {
        throw new Error(`Wikipedia API HTTP ${res.status} on batch ${start}`);
      }

      const data = (await res.json()) as {
        query?: {
          normalized?: Array<{ from: string; to: string }>;
          redirects?: Array<{ from: string; to: string }>;
          pages?: Array<{
            title: string;
            missing?: boolean;
            pageprops?: { wikibase_item?: string };
            langlinks?: Array<{ lang: string; title: string }>;
          }>;
        };
      };

      const reverseMap = new Map<string, string[]>();
      const linkOrigin = (to: string, from: string) => {
        const k = to.toLowerCase();
        const arr = reverseMap.get(k) ?? [];
        arr.push(from.toLowerCase());
        reverseMap.set(k, arr);
      };
      for (const n of data.query?.normalized ?? []) {
        linkOrigin(n.to, n.from);
      }
      for (const r of data.query?.redirects ?? []) {
        const origins = reverseMap.get(r.from.toLowerCase()) ?? [r.from.toLowerCase()];
        for (const o of origins) {
          linkOrigin(r.to, o);
        }
      }

      for (const page of data.query?.pages ?? []) {
        if (page.missing) continue;
        const pageKey = page.title.toLowerCase();
        const originKeys = new Set<string>([pageKey, ...(reverseMap.get(pageKey) ?? [])]);
        const matchedTargets: TargetUni[] = [];
        for (const ok of originKeys) {
          const hits = byWikiTitleLower.get(ok);
          if (hits) matchedTargets.push(...hits);
        }
        if (matchedTargets.length === 0) continue;

        const qid = page.pageprops?.wikibase_item?.trim() || null;
        const zhLink = page.langlinks?.find((l) => l.lang === 'zh')?.title;
        const cleanedZh = cleanZhLabel(zhLink);

        for (const target of matchedTargets) {
          if (qid && !discoveredQidByUniId.has(target.universityId)) {
            discoveredQidByUniId.set(target.universityId, qid);
          }
          if (cleanedZh && !zhWikiTitleByUniId.has(target.universityId)) {
            zhWikiTitleByUniId.set(target.universityId, cleanedZh);
          }
        }
      }

      const batchNum = Math.floor(start / WIKI_BATCH_SIZE) + 1;
      if (batchNum % 5 === 0 || batchNum === wikiBatches) {
        console.log(
          `[ZhSync] Wiki pass ${batchNum}/${wikiBatches}: QIDs=${discoveredQidByUniId.size}, zhwiki=${zhWikiTitleByUniId.size}`
        );
      }
    }

    // Pass 2: Wikidata wbgetentities for Simplified Chinese labels (zh-hans > zh-cn > zh > zh-hant)
    const uniqueQids = Array.from(new Set(discoveredQidByUniId.values()));
    const zhLabelByQid = new Map<string, string>();
    const wdBatches = Math.ceil(uniqueQids.length / WD_BATCH_SIZE);

    for (let start = 0; start < uniqueQids.length; start += WD_BATCH_SIZE) {
      if (start > 0) await sleep(BATCH_DELAY_MS);
      const batch = uniqueQids.slice(start, start + WD_BATCH_SIZE);
      const params = new URLSearchParams({
        action: 'wbgetentities',
        ids: batch.join('|'),
        props: 'labels|sitelinks',
        languages: 'zh-hans|zh-cn|zh|zh-hant',
        sitefilter: 'zhwiki',
        format: 'json',
      });
      const url = `https://www.wikidata.org/w/api.php?${params.toString()}`;
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) {
        throw new Error(`Wikidata API HTTP ${res.status} on batch ${start}`);
      }
      const data = (await res.json()) as {
        entities?: Record<
          string,
          {
            labels?: Record<string, { value?: string }>;
            sitelinks?: { zhwiki?: { title?: string } };
          }
        >;
      };

      for (const [qid, entity] of Object.entries(data.entities ?? {})) {
        const candidates = [
          entity.labels?.['zh-cn']?.value,
          entity.labels?.['zh-hans']?.value,
          entity.labels?.['zh']?.value,
          entity.sitelinks?.zhwiki?.title,
          entity.labels?.['zh-hant']?.value,
        ];
        for (const cand of candidates) {
          const cleaned = cleanZhLabel(cand);
          if (cleaned) {
            zhLabelByQid.set(qid, cleaned);
            break;
          }
        }
      }

      const batchNum = Math.floor(start / WD_BATCH_SIZE) + 1;
      if (batchNum % 5 === 0 || batchNum === wdBatches) {
        console.log(
          `[ZhSync] Wikidata pass ${batchNum}/${wdBatches}: resolved ${zhLabelByQid.size}/${uniqueQids.length} QIDs`
        );
      }
    }

    // Track already-used wikidataIds so we never hit unique constraint on University.wikidataId
    const existingQidsRes = await pool.query<{ wikidataId: string }>(
      `SELECT "wikidataId" FROM "University" WHERE "wikidataId" IS NOT NULL`
    );
    const usedQids = new Set(existingQidsRes.rows.map((r) => r.wikidataId));

    let updatedCount = 0;
    const cacheMap: Record<string, { nameEn: string; nameZh: string; wikidataId?: string }> = {};

    // Preserve existing Chinese names in cache too (normalized to Mainland Simplified)
    for (const row of allRanked) {
      if (row.nameZh && row.nameZh.trim() && row.nameZh.trim() !== row.nameEn.trim()) {
        const key = row.unitId ?? row.nameEn;
        cacheMap[key] = {
          nameEn: row.nameEn,
          nameZh: normalizeUniversityNameZh(row.nameZh),
          ...(row.wikidataId ? { wikidataId: row.wikidataId } : {}),
        };
      }
    }

    for (const target of missingTargets) {
      const qid = discoveredQidByUniId.get(target.universityId);
      const resolvedZh =
        (qid ? zhLabelByQid.get(qid) : null) ?? zhWikiTitleByUniId.get(target.universityId) ?? null;

      if (!resolvedZh) continue;

      const canAssignQid = Boolean(qid && !target.wikidataId && !usedQids.has(qid));
      if (canAssignQid && qid) {
        usedQids.add(qid);
      }

      await prisma.$transaction([
        prisma.university.update({
          where: { id: target.universityId },
          data: {
            nameZh: resolvedZh,
            nameZht: toTraditional(resolvedZh),
            ...(canAssignQid && qid ? { wikidataId: qid } : {}),
          },
        }),
        prisma.universityUndergradProfile.update({
          where: { universityId: target.universityId },
          data: { nameZh: resolvedZh },
        }),
      ]);

      updatedCount++;
      const cacheKey = target.unitId ?? target.nameEn;
      cacheMap[cacheKey] = {
        nameEn: target.nameEn,
        nameZh: resolvedZh,
        ...(qid ? { wikidataId: qid } : {}),
      };
    }

    await fs.mkdir(path.dirname(CACHE_OUT), { recursive: true });
    await fs.writeFile(CACHE_OUT, `${JSON.stringify(cacheMap, null, 2)}\n`, 'utf8');

    const [afterOverallRes, after673Res, sampleRes] = await Promise.all([
      pool.query<{ total: number; has_zh: number }>(
        `SELECT
          COUNT(*)::int AS total,
          COUNT(CASE WHEN p."nameZh" IS NOT NULL AND BTRIM(p."nameZh") <> '' AND p."nameZh" <> p."nameEn" THEN 1 END)::int AS has_zh
         FROM "UniversityUndergradProfile" p
         WHERE p."rankingsSummary" IS NOT NULL
            OR EXISTS (SELECT 1 FROM "MajorRanking" mr WHERE mr."universityId" = p."universityId")`
      ),
      pool.query<{ total: number; has_zh: number }>(
        `SELECT
          COUNT(*)::int AS total,
          COUNT(CASE WHEN p."nameZh" IS NOT NULL AND BTRIM(p."nameZh") <> '' AND p."nameZh" <> p."nameEn" THEN 1 END)::int AS has_zh
         FROM "UniversityUndergradProfile" p
         WHERE p."rankingsSummary" IS NOT NULL`
      ),
      pool.query<{ nameEn: string; nameZh: string | null }>(
        `SELECT "nameEn", "nameZh"
         FROM "UniversityUndergradProfile"
         WHERE "nameEn" IN (
           'Brigham Young University',
           'Brigham Young University-Provo',
           'Claremont McKenna College',
           'Harvey Mudd College',
           'Wellesley College',
           'Williams College',
           'Amherst College',
           'Swarthmore College'
         )
         ORDER BY "nameEn" ASC`
      ),
    ]);

    console.log(`[ZhSync] Updated ${updatedCount} universities in PostgreSQL and saved ${Object.keys(cacheMap).length} entries to data/rankings/university-zh-names.json.`);
    console.log('[ZhSync] Coverage (rankingsSummary IS NOT NULL):', after673Res.rows[0]);
    console.log('[ZhSync] Coverage (all ranked incl. MajorRanking):', afterOverallRes.rows[0]);
    console.log('[ZhSync] Spot checks:', sampleRes.rows);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[ZhSync] Fatal error:', err);
  process.exit(1);
});
