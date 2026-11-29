import fs from 'node:fs/promises';
import path from 'node:path';
import {
  validateRankingManifest,
  type InstitutionRankingEntry,
  type InstitutionRankingManifest,
} from './schema.ts';

const USER_AGENT = 'CollegeFlowDataAudit/1.0 (https://github.com/collegeflow; research)';
const BATCH_SIZE = 40;
const BATCH_DELAY_MS = 1200;
const TARGET_YEAR = 2026;

const LOCAL_LAC_PATH = path.resolve(
  process.cwd(),
  'data/usnews/usnews_ranking_best_national_college_2026.json'
);

const OUT_FILES = {
  THE: path.resolve(process.cwd(), 'data/rankings/the/2026.json'),
  WSJ: path.resolve(process.cwd(), 'data/rankings/wsj/2026.json'),
  QS: path.resolve(process.cwd(), 'data/rankings/qs/2026.json'),
  USN_NAT: path.resolve(process.cwd(), 'data/rankings/us_news/2026-national.json'),
  USN_LAC: path.resolve(process.cwd(), 'data/rankings/us_news/2026-liberal-arts.json'),
} as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeMatchKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/&/g, ' and ')
    .replace(/[.,–—-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanWikiPageTitle(title: string): string {
  return title.replace(/\s*\([^)]*\)\s*$/, '').trim();
}

function extractInfoboxBlock(wikitext: string): string | null {
  const match = wikitext.match(/\{\{\s*Infobox US university ranking\b/i);
  if (!match || match.index === undefined) return null;

  let depth = 0;
  let i = match.index;
  while (i < wikitext.length - 1) {
    if (wikitext[i] === '{' && wikitext[i + 1] === '{') {
      depth++;
      i += 2;
      continue;
    }
    if (wikitext[i] === '}' && wikitext[i + 1] === '}') {
      depth--;
      i += 2;
      if (depth === 0) {
        return wikitext.slice(match.index, i);
      }
      continue;
    }
    i++;
  }
  return null;
}

function stripWikiMarkup(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref\b[^>]*\/>/gi, '')
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/\[\[[^\]|]*\|([^\]]+)\]\]/g, '$1')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/&ndash;|&mdash;|–|—/g, '-')
    .trim();
}

function parseInfoboxFields(block: string): Record<string, string> {
  const cleaned = block
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref\b[^>]*\/>/gi, '')
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, '');

  const fields: Record<string, string> = {};
  const lines = cleaned.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(1, eqIdx).trim().toUpperCase();
    const val = stripWikiMarkup(trimmed.slice(eqIdx + 1));
    if (key && val) {
      fields[key] = val;
    }
  }
  return fields;
}

interface ParsedRankValue {
  rankInteger: number;
  rankUpper: number | null;
  isTied: boolean;
  rankDisplay: string;
}

function parseRankValue(raw: string | undefined): ParsedRankValue | null {
  if (!raw) return null;
  const text = raw.replace(/,/g, '').trim();
  if (!text) return null;

  const bandMatch = text.match(/^#?\s*(\d{1,4})\s*-\s*(\d{1,4})\b/);
  if (bandMatch) {
    const low = Number(bandMatch[1]);
    const high = Number(bandMatch[2]);
    if (Number.isInteger(low) && low > 0 && Number.isInteger(high) && high >= low) {
      return {
        rankInteger: low,
        rankUpper: high,
        isTied: false,
        rankDisplay: `#${low}-${high}`,
      };
    }
  }

  const plusMatch = text.match(/^#?\s*(\d{1,4})\+/);
  if (plusMatch) {
    const low = Number(plusMatch[1]);
    if (Number.isInteger(low) && low > 0) {
      return {
        rankInteger: low,
        rankUpper: null,
        isTied: false,
        rankDisplay: `#${low}+`,
      };
    }
  }

  const isTied = /^=|^\s*T-|\btie\b|\btied\b|\d+t\b/i.test(text);
  const numMatch = text.match(/^(?:=|T-|#)?\s*(\d{1,4})(?:t\b|\s|\(|$)/i);
  if (numMatch) {
    const rank = Number(numMatch[1]);
    if (Number.isInteger(rank) && rank > 0 && rank <= 3000) {
      return {
        rankInteger: rank,
        rankUpper: null,
        isTied,
        rankDisplay: isTied ? `#${rank} (Tied)` : `#${rank}`,
      };
    }
  }

  return null;
}

interface RawParsedEntry {
  nameEn: string;
  wikidataId?: string;
  parsed: ParsedRankValue;
  sourceUrl: string;
}

function finalizeEntries(
  items: RawParsedEntry[],
  config: {
    source: InstitutionRankingEntry['source'];
    category: string;
    isGlobal: boolean;
    totalRanked: number;
    idPrefix: string;
  }
): InstitutionRankingEntry[] {
  const rankFreq = new Map<number, number>();
  for (const item of items) {
    if (item.parsed.rankUpper == null) {
      rankFreq.set(item.parsed.rankInteger, (rankFreq.get(item.parsed.rankInteger) ?? 0) + 1);
    }
  }

  const sorted = [...items].sort((a, b) => {
    if (a.parsed.rankInteger !== b.parsed.rankInteger) {
      return a.parsed.rankInteger - b.parsed.rankInteger;
    }
    return a.nameEn.localeCompare(b.nameEn);
  });

  return sorted.map((item, idx) => {
    const seq = String(idx + 1).padStart(3, '0');
    const cohortTies =
      item.parsed.rankUpper == null ? (rankFreq.get(item.parsed.rankInteger) ?? 1) : 1;
    const isTied = item.parsed.isTied || cohortTies > 1;
    const tieCount = isTied ? Math.max(cohortTies, 2) : 0;
    const rankDisplay =
      item.parsed.rankUpper != null
        ? item.parsed.rankDisplay
        : isTied
          ? `#${item.parsed.rankInteger} (Tied)`
          : item.parsed.rankDisplay;

    return {
      source: config.source,
      year: TARGET_YEAR,
      category: config.category,
      ...(item.wikidataId ? { wikidataId: item.wikidataId } : {}),
      nameEn: item.nameEn,
      rankInteger: item.parsed.rankInteger,
      rankUpper: item.parsed.rankUpper,
      rankDisplay,
      totalRanked: config.totalRanked,
      tieCount,
      isGlobal: config.isGlobal,
      verificationId: `${config.idPrefix}-${seq}`,
      sourceUrl: item.sourceUrl,
    };
  });
}

async function discoverAllTranscludingTitles(): Promise<string[]> {
  const titles: string[] = [];
  let eicontinue: string | undefined;

  while (true) {
    const params = new URLSearchParams({
      action: 'query',
      list: 'embeddedin',
      eititle: 'Template:Infobox_US_university_ranking',
      einamespace: '0',
      eilimit: '500',
      format: 'json',
      formatversion: '2',
    });
    if (eicontinue) {
      params.set('eicontinue', eicontinue);
    }
    const url = `https://en.wikipedia.org/w/api.php?${params.toString()}`;
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) {
      throw new Error(`Wikipedia embeddedin HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      continue?: { eicontinue?: string };
      query?: { embeddedin?: Array<{ title: string }> };
    };
    for (const item of data.query?.embeddedin ?? []) {
      if (item.title) titles.push(item.title);
    }
    if (!data.continue?.eicontinue) {
      break;
    }
    eicontinue = data.continue.eicontinue;
    await sleep(600);
  }

  return Array.from(new Set(titles));
}

async function loadLocalLiberalArts(): Promise<RawParsedEntry[]> {
  const raw = JSON.parse(await fs.readFile(LOCAL_LAC_PATH, 'utf8')) as {
    sourceUrl?: string;
    data: Array<{ rank: number; name: string }>;
  };
  const sourceUrl =
    raw.sourceUrl ?? 'https://www.usnews.com/best-colleges/rankings/national-liberal-arts-colleges';

  const rankFreq = new Map<number, number>();
  for (const row of raw.data) {
    rankFreq.set(row.rank, (rankFreq.get(row.rank) ?? 0) + 1);
  }

  return raw.data.map((row) => {
    const isTied = (rankFreq.get(row.rank) ?? 1) > 1;
    return {
      nameEn: row.name,
      parsed: {
        rankInteger: row.rank,
        rankUpper: null,
        isTied,
        rankDisplay: isTied ? `#${row.rank} (Tied)` : `#${row.rank}`,
      },
      sourceUrl,
    };
  });
}

async function main() {
  const titles = await discoverAllTranscludingTitles();
  console.log(
    `[Wiki] Discovered ${titles.length} Wikipedia articles transcluding Template:Infobox_US_university_ranking.`
  );

  const localLac = await loadLocalLiberalArts();
  const localLacKeys = new Set(localLac.map((e) => normalizeMatchKey(e.nameEn)));

  const theRaw: RawParsedEntry[] = [];
  const wsjRaw: RawParsedEntry[] = [];
  const qsRaw: RawParsedEntry[] = [];
  const usnNatRaw: RawParsedEntry[] = [];
  const usnLacRaw: RawParsedEntry[] = [...localLac];

  const seenThe = new Set<string>();
  const seenWsj = new Set<string>();
  const seenQs = new Set<string>();
  const seenUsnNat = new Set<string>();
  const seenUsnLac = new Set<string>(localLacKeys);

  const totalBatches = Math.ceil(titles.length / BATCH_SIZE);

  for (let start = 0; start < titles.length; start += BATCH_SIZE) {
    if (start > 0) await sleep(BATCH_DELAY_MS);
    const batch = titles.slice(start, start + BATCH_SIZE);
    const params = new URLSearchParams({
      action: 'query',
      prop: 'revisions|pageprops',
      rvslots: 'main',
      rvprop: 'content',
      ppprop: 'wikibase_item',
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
        pages?: Array<{
          title: string;
          missing?: boolean;
          pageprops?: { wikibase_item?: string };
          revisions?: Array<{ slots?: { main?: { content?: string } } }>;
        }>;
      };
    };

    for (const page of data.query?.pages ?? []) {
      if (page.missing) continue;
      const content = page.revisions?.[0]?.slots?.main?.content;
      if (!content) continue;

      const block = extractInfoboxBlock(content);
      if (!block) continue;

      const fields = parseInfoboxFields(block);
      const nameEn = cleanWikiPageTitle(page.title);
      const wikidataId = page.pageprops?.wikibase_item?.trim() || undefined;
      const wikiUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`;
      const dedupeKey = wikidataId ?? normalizeMatchKey(nameEn);
      const normNameKey = normalizeMatchKey(nameEn);

      const theParsed = parseRankValue(fields.THES_W ?? fields.THE_W);
      if (theParsed && !seenThe.has(dedupeKey)) {
        seenThe.add(dedupeKey);
        theRaw.push({ nameEn, wikidataId, parsed: theParsed, sourceUrl: wikiUrl });
      }

      const wsjParsed = parseRankValue(fields.THE_WSJ ?? fields.WSJ_NU);
      if (wsjParsed && !seenWsj.has(dedupeKey)) {
        seenWsj.add(dedupeKey);
        wsjRaw.push({ nameEn, wikidataId, parsed: wsjParsed, sourceUrl: wikiUrl });
      }

      const qsParsed = parseRankValue(fields.QS_W);
      if (qsParsed && !seenQs.has(dedupeKey)) {
        seenQs.add(dedupeKey);
        qsRaw.push({ nameEn, wikidataId, parsed: qsParsed, sourceUrl: wikiUrl });
      }

      const usnNatParsed = parseRankValue(fields.USNWR_NU);
      if (usnNatParsed && !seenUsnNat.has(dedupeKey)) {
        seenUsnNat.add(dedupeKey);
        usnNatRaw.push({ nameEn, wikidataId, parsed: usnNatParsed, sourceUrl: wikiUrl });
      }

      const usnLacParsed = parseRankValue(fields.USNWR_LA);
      if (usnLacParsed && !seenUsnLac.has(normNameKey) && !seenUsnLac.has(dedupeKey)) {
        seenUsnLac.add(normNameKey);
        seenUsnLac.add(dedupeKey);
        usnLacRaw.push({ nameEn, wikidataId, parsed: usnLacParsed, sourceUrl: wikiUrl });
      }
    }

    const batchNum = Math.floor(start / BATCH_SIZE) + 1;
    if (batchNum % 3 === 0 || batchNum === totalBatches) {
      console.log(
        `[Wiki] Batch ${batchNum}/${totalBatches} (THE=${theRaw.length}, WSJ=${wsjRaw.length}, QS=${qsRaw.length}, USN_NAT=${usnNatRaw.length}, USN_LAC=${usnLacRaw.length})`
      );
    }
  }

  const manifests: Array<{ file: string; manifest: InstitutionRankingManifest }> = [
    {
      file: OUT_FILES.THE,
      manifest: {
        kind: 'INSTITUTION',
        source: 'THE',
        year: TARGET_YEAR,
        generatedAt: new Date().toISOString(),
        sourceUrl: 'https://en.wikipedia.org/wiki/Template:Infobox_US_university_ranking',
        entries: finalizeEntries(theRaw, {
          source: 'THE',
          category: 'WORLD',
          isGlobal: true,
          totalRanked: 2092,
          idPrefix: `THE-${TARGET_YEAR}-WUR`,
        }),
      },
    },
    {
      file: OUT_FILES.WSJ,
      manifest: {
        kind: 'INSTITUTION',
        source: 'WSJ',
        year: TARGET_YEAR,
        generatedAt: new Date().toISOString(),
        sourceUrl: 'https://en.wikipedia.org/wiki/Template:Infobox_US_university_ranking',
        entries: finalizeEntries(wsjRaw, {
          source: 'WSJ',
          category: 'US_COMBINED',
          isGlobal: false,
          totalRanked: 500,
          idPrefix: `WSJ-${TARGET_YEAR}-US`,
        }),
      },
    },
    {
      file: OUT_FILES.QS,
      manifest: {
        kind: 'INSTITUTION',
        source: 'QS',
        year: TARGET_YEAR,
        generatedAt: new Date().toISOString(),
        sourceUrl: 'https://en.wikipedia.org/wiki/Template:Infobox_US_university_ranking',
        entries: finalizeEntries(qsRaw, {
          source: 'QS',
          category: 'WORLD',
          isGlobal: true,
          totalRanked: 1500,
          idPrefix: `QS-${TARGET_YEAR}-WUR`,
        }),
      },
    },
    {
      file: OUT_FILES.USN_NAT,
      manifest: {
        kind: 'INSTITUTION',
        source: 'US_NEWS',
        year: TARGET_YEAR,
        generatedAt: new Date().toISOString(),
        sourceUrl: 'https://en.wikipedia.org/wiki/Template:Infobox_US_university_ranking',
        entries: finalizeEntries(usnNatRaw, {
          source: 'US_NEWS',
          category: 'NATIONAL',
          isGlobal: false,
          totalRanked: 436,
          idPrefix: `USN-${TARGET_YEAR}-NAT`,
        }),
      },
    },
    {
      file: OUT_FILES.USN_LAC,
      manifest: {
        kind: 'INSTITUTION',
        source: 'US_NEWS',
        year: TARGET_YEAR,
        generatedAt: new Date().toISOString(),
        sourceUrl: 'https://www.usnews.com/best-colleges/rankings/national-liberal-arts-colleges',
        entries: finalizeEntries(usnLacRaw, {
          source: 'US_NEWS',
          category: 'LIBERAL_ARTS',
          isGlobal: false,
          totalRanked: 211,
          idPrefix: `USN-${TARGET_YEAR}-LAC`,
        }),
      },
    },
  ];

  for (const { file, manifest } of manifests) {
    const rel = path.relative(process.cwd(), file);
    validateRankingManifest(manifest, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`[Wiki] Wrote ${manifest.entries.length} entries to ${rel}`);
  }
}

main().catch((err) => {
  console.error('[Wiki] Fatal error:', err);
  process.exit(1);
});
