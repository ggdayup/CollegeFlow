import fs from 'node:fs/promises';
import path from 'node:path';
import type { SubjectRankingEntry, SubjectRankingManifest } from './schema.ts';
import { validateRankingManifest } from './schema.ts';

const RAW_DIR = path.resolve(process.cwd(), 'data/rankings/raw/csrankings');
const OUT_FILE = path.resolve(process.cwd(), 'data/rankings/subjects/csrankings/2026.json');

const CSRANKINGS_URLS = {
  faculty: 'https://raw.githubusercontent.com/emeryberger/CSrankings/gh-pages/csrankings.csv',
  authorInfo: 'https://raw.githubusercontent.com/emeryberger/CSrankings/gh-pages/generated-author-info.csv',
  countryInfo: 'https://raw.githubusercontent.com/emeryberger/CSrankings/gh-pages/institutions.csv',
} as const;

const YEAR_MIN = 2016;
const YEAR_MAX = 2026;
const TARGET_YEAR = 2026;

const AREA_GROUPS: ReadonlyArray<{
  category: string;
  sourceSubjectName: string;
  areas: readonly string[];
}> = [
  {
    category: 'AI',
    sourceSubjectName: 'Artificial Intelligence',
    areas: ['ai', 'vision', 'mlmining', 'nlp', 'inforet'],
  },
  {
    category: 'SYSTEMS',
    sourceSubjectName: 'Systems',
    areas: ['arch', 'comm', 'sec', 'mod', 'da', 'bed', 'hpc', 'mobile', 'metrics', 'ops', 'plan', 'soft'],
  },
  {
    category: 'THEORY',
    sourceSubjectName: 'Theory',
    areas: ['act', 'crypt', 'log'],
  },
  {
    category: 'INTERDISCIPLINARY',
    sourceSubjectName: 'Interdisciplinary Areas',
    areas: ['bio', 'graph', 'csed', 'ecom', 'chi', 'robotics', 'visualization'],
  },
];

const ALL_AREAS = AREA_GROUPS.flatMap((g) => g.areas);

const VENUE_TO_PARENT_AREA: Readonly<Record<string, string>> = {
  aaai: 'ai',
  ijcai: 'ai',
  cvpr: 'vision',
  eccv: 'vision',
  iccv: 'vision',
  icml: 'mlmining',
  iclr: 'mlmining',
  kdd: 'mlmining',
  nips: 'mlmining',
  acl: 'nlp',
  emnlp: 'nlp',
  naacl: 'nlp',
  sigir: 'inforet',
  www: 'inforet',
  asplos: 'arch',
  isca: 'arch',
  micro: 'arch',
  hpca: 'arch',
  ccs: 'sec',
  oakland: 'sec',
  usenixsec: 'sec',
  ndss: 'sec',
  vldb: 'mod',
  sigmod: 'mod',
  icde: 'mod',
  pods: 'mod',
  dac: 'da',
  iccad: 'da',
  emsoft: 'bed',
  rtas: 'bed',
  rtss: 'bed',
  sc: 'hpc',
  hpdc: 'hpc',
  ics: 'hpc',
  mobicom: 'mobile',
  mobisys: 'mobile',
  sensys: 'mobile',
  imc: 'metrics',
  sigmetrics: 'metrics',
  osdi: 'ops',
  sosp: 'ops',
  eurosys: 'ops',
  fast: 'ops',
  usenixatc: 'ops',
  popl: 'plan',
  pldi: 'plan',
  oopsla: 'plan',
  icfp: 'plan',
  fse: 'soft',
  icse: 'soft',
  ase: 'soft',
  issta: 'soft',
  nsdi: 'comm',
  sigcomm: 'comm',
  siggraph: 'graph',
  'siggraph-asia': 'graph',
  eurographics: 'graph',
  focs: 'act',
  soda: 'act',
  stoc: 'act',
  crypto: 'crypt',
  eurocrypt: 'crypt',
  cav: 'log',
  lics: 'log',
  ismb: 'bio',
  recomb: 'bio',
  ec: 'ecom',
  wine: 'ecom',
  chiconf: 'chi',
  ubicomp: 'chi',
  uist: 'chi',
  icra: 'robotics',
  iros: 'robotics',
  rss: 'robotics',
  vis: 'visualization',
  vr: 'visualization',
  sigcse: 'csed',
};

const NEXT_TIER_VENUES = new Set([
  'ase',
  'issta',
  'icde',
  'pods',
  'hpca',
  'ndss',
  'eurosys',
  'eurographics',
  'fast',
  'usenixatc',
  'icfp',
  'oopsla',
  'kdd',
]);

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function parseCsv(content: string): Array<Record<string, string>> {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.length === 0) return [];
  const headers = parseCsvLine(lines[0]);
  const rows: Array<Record<string, string>> = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    const cols = parseCsvLine(line);
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = cols[j] ?? '';
    }
    rows.push(row);
  }
  return rows;
}

async function fetchOrReadCached(url: string, filename: string, forceRefresh: boolean): Promise<string> {
  await fs.mkdir(RAW_DIR, { recursive: true });
  const localPath = path.join(RAW_DIR, filename);

  if (!forceRefresh) {
    try {
      const existing = await fs.readFile(localPath, 'utf8');
      if (existing.length > 0) {
        return existing;
      }
    } catch {
      // Cache miss; download below.
    }
  }

  console.log(`[CSRankings] Downloading ${url} ...`);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
  }
  const text = await res.text();
  await fs.writeFile(localPath, text, 'utf8');
  return text;
}

function computeGeometricScore(areaCounts: Map<string, number>, areas: readonly string[]): number {
  let logSum = 0;
  let hasAny = false;
  for (const area of areas) {
    const count = areaCounts.get(area) ?? 0;
    if (count > 0) hasAny = true;
    logSum += Math.log(count + 1);
  }
  if (!hasAny) return 0;
  return Math.exp(logSum / areas.length) - 1;
}

function rankInstitutionsForGroup(
  usInstitutions: Set<string>,
  deptAreaCounts: Map<string, Map<string, number>>,
  category: string,
  sourceSubjectName: string,
  areas: readonly string[],
  snapshotDate: string
): SubjectRankingEntry[] {
  const scored: Array<{ nameEn: string; score: number; rounded: number }> = [];

  for (const inst of usInstitutions) {
    const counts = deptAreaCounts.get(inst);
    if (!counts) continue;
    const score = computeGeometricScore(counts, areas);
    const rounded = Math.round(score * 10) / 10;
    if (rounded > 0) {
      scored.push({ nameEn: inst, score, rounded });
    }
  }

  scored.sort((a, b) => {
    if (b.rounded !== a.rounded) return b.rounded - a.rounded;
    if (b.score !== a.score) return b.score - a.score;
    return a.nameEn.localeCompare(b.nameEn);
  });

  const totalRanked = scored.length;
  const entries: SubjectRankingEntry[] = [];

  let i = 0;
  while (i < scored.length) {
    let j = i + 1;
    while (j < scored.length && scored[j].rounded === scored[i].rounded) {
      j++;
    }
    const rank = i + 1;
    const groupSize = j - i;
    const tieCount = groupSize > 1 ? groupSize : 0;
    const rankDisplay = tieCount > 1 ? `#${rank} (Tied)` : `#${rank}`;

    for (let k = i; k < j; k++) {
      const item = scored[k];
      const seq = String(k + 1).padStart(3, '0');
      entries.push({
        source: 'CSRANKINGS',
        year: TARGET_YEAR,
        category,
        sourceSubjectName,
        degreeScope: 'RESEARCH',
        cip2: '11',
        nameEn: item.nameEn,
        rankInteger: rank,
        rankUpper: tieCount > 1 ? rank + groupSize - 1 : null,
        rankDisplay,
        tieCount,
        totalRanked,
        snapshotDate,
        verificationId: `CSR-${TARGET_YEAR}-${category}-${seq}`,
        sourceUrl: 'https://csrankings.org/',
      });
    }
    i = j;
  }

  return entries;
}

async function main() {
  const forceRefresh = process.argv.includes('--refresh');

  const [facultyCsv, authorInfoCsv, countryInfoCsv] = await Promise.all([
    fetchOrReadCached(CSRANKINGS_URLS.faculty, 'csrankings.csv', forceRefresh),
    fetchOrReadCached(CSRANKINGS_URLS.authorInfo, 'generated-author-info.csv', forceRefresh),
    fetchOrReadCached(CSRANKINGS_URLS.countryInfo, 'institutions.csv', forceRefresh),
  ]);

  const facultyRows = parseCsv(facultyCsv);
  const authorRows = parseCsv(authorInfoCsv);
  const countryRows = parseCsv(countryInfoCsv);

  // Institutions in country-info.csv with non-US countryabbrv are non-US;
  // in CSRankings, US institutions are omitted from country-info.csv OR listed with countryabbrv === 'us'.
  const nonUsInstitutions = new Set<string>();
  const explicitUsInstitutions = new Set<string>();
  for (const row of countryRows) {
    const inst = row.institution?.trim();
    const country = row.countryabbrv?.trim().toLowerCase();
    if (!inst) continue;
    if (country === 'us') {
      explicitUsInstitutions.add(inst);
    } else if (country) {
      nonUsInstitutions.add(inst);
    }
  }

  const usInstitutions = new Set<string>(explicitUsInstitutions);
  for (const row of facultyRows) {
    const inst = row.affiliation?.trim();
    if (!inst) continue;
    if (!nonUsInstitutions.has(inst)) {
      usInstitutions.add(inst);
    }
  }

  const deptAreaCounts = new Map<string, Map<string, number>>();
  for (const row of authorRows) {
    const dept = row.dept?.trim();
    const venue = row.area?.trim();
    const year = Number(row.year);
    const adjusted = Number(row.adjustedcount);

    if (!dept || !venue || !usInstitutions.has(dept)) continue;
    if (NEXT_TIER_VENUES.has(venue)) continue;
    const parentArea = VENUE_TO_PARENT_AREA[venue];
    if (!parentArea) continue;
    if (!Number.isFinite(year) || year < YEAR_MIN || year > YEAR_MAX) continue;
    if (!Number.isFinite(adjusted) || adjusted <= 0) continue;

    let areaMap = deptAreaCounts.get(dept);
    if (!areaMap) {
      areaMap = new Map<string, number>();
      deptAreaCounts.set(dept, areaMap);
    }
    areaMap.set(parentArea, (areaMap.get(parentArea) ?? 0) + adjusted);
  }

  const snapshotDate = new Date().toISOString().slice(0, 10);
  const allEntries: SubjectRankingEntry[] = [
    ...rankInstitutionsForGroup(
      usInstitutions,
      deptAreaCounts,
      'OVERALL',
      'Computer Science',
      ALL_AREAS,
      snapshotDate
    ),
    ...AREA_GROUPS.flatMap((group) =>
      rankInstitutionsForGroup(
        usInstitutions,
        deptAreaCounts,
        group.category,
        group.sourceSubjectName,
        group.areas,
        snapshotDate
      )
    ),
  ];

  const manifest: SubjectRankingManifest = {
    kind: 'SUBJECT',
    source: 'CSRANKINGS',
    year: TARGET_YEAR,
    generatedAt: new Date().toISOString(),
    sourceUrl: 'https://github.com/emeryberger/CSrankings',
    entries: allEntries,
  };

  validateRankingManifest(manifest, 'data/rankings/subjects/csrankings/2026.json');

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const overallTop10 = allEntries
    .filter((e) => e.category === 'OVERALL')
    .slice(0, 10)
    .map((e) => `${e.rankDisplay} ${e.nameEn}`);

  console.log(`[CSRankings] Wrote ${allEntries.length} verified entries to ${OUT_FILE}`);
  console.log(`[CSRankings] US institutions evaluated: ${usInstitutions.size}`);
  console.log(`[CSRankings] Overall CS Top 10:\n  ${overallTop10.join('\n  ')}`);
}

main().catch((err) => {
  console.error('[CSRankings] Fatal error:', err);
  process.exit(1);
});
