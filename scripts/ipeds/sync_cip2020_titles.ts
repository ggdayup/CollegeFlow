/**
 * @intent Sync official NCES CIP 2020 titles from data/ipeds/CIPCode2020.csv into PostgreSQL "CipCode" and "InstitutionProgramField".
 * @constraint Idempotent transactional upsert/update: preserves existing non-placeholder display titles and matches exact Prisma schema columns.
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config();

type CipLevel = '2-DIGIT' | '4-DIGIT' | '6-DIGIT';

interface CipEntry {
  code: string;
  title: string;
  version: 'CIP2020';
  level: CipLevel;
  parentCode: string | null;
}

const DEFAULT_CSV_PATH = path.resolve(process.cwd(), 'data/ipeds/CIPCode2020.csv');
const BATCH_SIZE = 500;
const MINOR_WORDS = new Set(['and', 'of', 'in', 'for', 'the', 'or', 'to']);

const SAMPLE_INSTITUTIONS: ReadonlyArray<{ unitId: string; label: string }> = [
  { unitId: '243744', label: 'Stanford University' },
  { unitId: '166027', label: 'Harvard University' },
  { unitId: '186131', label: 'Princeton University' },
];

export function parseCsvRfc4180(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

export function normalizeCipCode(rawCode: string): string {
  return rawCode.trim().replace(/^="/, '').replace(/^"/, '').replace(/"$/, '').trim();
}

function titleCaseAllCaps(text: string): string {
  let wordIndex = 0;
  return text.replace(/[A-Za-z]+/g, (word) => {
    const lower = word.toLowerCase();
    const isFirst = wordIndex === 0;
    wordIndex += 1;
    if (!isFirst && MINOR_WORDS.has(lower)) {
      return lower;
    }
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
}

export function normalizeCipTitle(rawTitle: string, code: string): string {
  const cleaned = rawTitle.trim().replace(/\.+$/, '').replace(/\s+/g, ' ').trim();
  if (code.length === 2 && cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned)) {
    return titleCaseAllCaps(cleaned);
  }
  return cleaned;
}

function classifyCipHierarchy(code: string): { level: CipLevel; parentCode: string | null } {
  if (/^\d{2}$/.test(code)) {
    return { level: '2-DIGIT', parentCode: null };
  }
  if (/^\d{2}\.\d{2}$/.test(code)) {
    return { level: '4-DIGIT', parentCode: code.slice(0, 2) };
  }
  return { level: '6-DIGIT', parentCode: code.slice(0, 5) };
}

export function loadCipEntriesFromCsv(csvPath: string): { parsedRows: number; entries: CipEntry[] } {
  const raw = fs.readFileSync(csvPath, 'utf8');
  const rows = parseCsvRfc4180(raw);
  if (rows.length < 2) {
    throw new Error(`CSV file at ${csvPath} has no data rows.`);
  }

  const header = rows[0].map((col) => col.trim());
  const codeIdx = header.indexOf('CIPCode');
  const titleIdx = header.indexOf('CIPTitle');
  if (codeIdx === -1 || titleIdx === -1) {
    throw new Error(`Expected CIPCode and CIPTitle headers in ${csvPath}; found: ${header.join(', ')}`);
  }

  const byCode = new Map<string, CipEntry>();
  let parsedRows = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.length <= Math.max(codeIdx, titleIdx)) continue;
    const code = normalizeCipCode(row[codeIdx] ?? '');
    if (!/^\d{2}(\.\d{2}(\d{2})?)?$/.test(code)) continue;
    const title = normalizeCipTitle(row[titleIdx] ?? '', code);
    if (!title) continue;

    parsedRows += 1;
    const { level, parentCode } = classifyCipHierarchy(code);
    byCode.set(code, {
      code,
      title,
      version: 'CIP2020',
      level,
      parentCode,
    });
  }

  return { parsedRows, entries: Array.from(byCode.values()) };
}

async function upsertCipCodes(client: pg.PoolClient, entries: CipEntry[]): Promise<number> {
  let upserted = 0;
  for (let offset = 0; offset < entries.length; offset += BATCH_SIZE) {
    const batch = entries.slice(offset, offset + BATCH_SIZE);
    const valuesSql: string[] = [];
    const params: Array<string | null> = [];

    for (let i = 0; i < batch.length; i += 1) {
      const entry = batch[i];
      const base = i * 5;
      valuesSql.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`);
      params.push(entry.code, entry.title, entry.version, entry.level, entry.parentCode);
    }

    const res = await client.query(
      `INSERT INTO "CipCode" ("code", "title", "version", "level", "parentCode")
       VALUES ${valuesSql.join(', ')}
       ON CONFLICT ("code") DO UPDATE SET
         "title" = EXCLUDED."title",
         "version" = EXCLUDED."version",
         "level" = EXCLUDED."level",
         "parentCode" = EXCLUDED."parentCode"`,
      params
    );
    upserted += res.rowCount ?? batch.length;
  }
  return upserted;
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set.');
  }

  const csvPath = process.argv[2] ? path.resolve(process.cwd(), process.argv[2]) : DEFAULT_CSV_PATH;
  const { parsedRows, entries } = loadCipEntriesFromCsv(csvPath);

  const pool = new pg.Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const upsertedCipCodes = await upsertCipCodes(client, entries);

    const updatePfRes = await client.query(
      `UPDATE "InstitutionProgramField" pf
       SET "displayTitle" = c."title"
       FROM "CipCode" c
       WHERE c."code" = pf."cipCode"
         AND c."title" IS NOT NULL
         AND c."title" <> ''
         AND c."title" NOT LIKE 'CIP %'
         AND (pf."displayTitle" LIKE 'CIP %' OR pf."displayTitle" = '')`
    );
    await client.query('COMMIT');

    const [cipCountsRes, pfCountsRes] = await Promise.all([
      client.query<{ total: string; official: string; placeholder: string }>(
        `SELECT
           COUNT(*)::text AS total,
           COUNT(*) FILTER (WHERE "title" NOT LIKE 'CIP %' AND "title" <> '')::text AS official,
           COUNT(*) FILTER (WHERE "title" LIKE 'CIP %' OR "title" = '')::text AS placeholder
         FROM "CipCode"`
      ),
      client.query<{
        total: string;
        placeholders_all: string;
        placeholders_non99: string;
        bach6_total: string;
        bach6_placeholders: string;
      }>(
        `SELECT
           COUNT(*)::text AS total,
           COUNT(*) FILTER (WHERE "displayTitle" LIKE 'CIP %' OR "displayTitle" = '')::text AS placeholders_all,
           COUNT(*) FILTER (WHERE "cipCode" <> '99' AND ("displayTitle" LIKE 'CIP %' OR "displayTitle" = ''))::text AS placeholders_non99,
           COUNT(*) FILTER (WHERE "degreeLevel" = 'BACHELOR' AND LENGTH("cipCode") = 7)::text AS bach6_total,
           COUNT(*) FILTER (WHERE "degreeLevel" = 'BACHELOR' AND LENGTH("cipCode") = 7 AND ("displayTitle" LIKE 'CIP %' OR "displayTitle" = ''))::text AS bach6_placeholders
         FROM "InstitutionProgramField"`
      ),
    ]);

    const cipCounts = cipCountsRes.rows[0];
    const pfCounts = pfCountsRes.rows[0];

    console.log('=== NCES CIP 2020 Title Sync Summary ===');
    console.log(`CSV file: ${csvPath}`);
    console.log(`Parsed CSV rows: ${parsedRows} (unique CIP codes: ${entries.length})`);
    console.log(`Upserted CipCode rows: ${upsertedCipCodes}`);
    console.log(`Updated InstitutionProgramField rows: ${updatePfRes.rowCount ?? 0}`);
    console.log(
      `CipCode table totals: ${cipCounts.total} total, ${cipCounts.official} official, ${cipCounts.placeholder} placeholders`
    );
    console.log(
      `InstitutionProgramField totals: ${pfCounts.total} total, ${pfCounts.placeholders_all} placeholders overall (${pfCounts.placeholders_non99} excluding code '99')`
    );
    console.log(
      `BACHELOR 6-digit CIPs: ${pfCounts.bach6_total} total, ${pfCounts.bach6_placeholders} remaining placeholders`
    );

    console.log('\n=== Sample Top 5 Bachelor Programs (6-digit CIP) ===');
    for (const inst of SAMPLE_INSTITUTIONS) {
      const topRes = await client.query<{
        cipCode: string;
        displayTitle: string;
        completionsTotal: number | null;
      }>(
        `SELECT pf."cipCode", pf."displayTitle", pf."completionsTotal"
         FROM "InstitutionProgramField" pf
         WHERE pf."unitId" = $1
           AND pf."degreeLevel" = 'BACHELOR'
           AND LENGTH(pf."cipCode") = 7
           AND LEFT(pf."cipCode", 2) <> '99'
         ORDER BY pf."completionsTotal" DESC NULLS LAST, pf."displayTitle" ASC
         LIMIT 5`,
        [inst.unitId]
      );
      console.log(`\n${inst.label} (unitId=${inst.unitId}):`);
      for (const row of topRes.rows) {
        console.log(`  ${row.cipCode} | ${row.displayTitle} | completions=${row.completionsTotal ?? 0}`);
      }
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[sync_cip2020_titles] Failed:', err);
  process.exit(1);
});
