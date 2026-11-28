import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import * as dotenv from 'dotenv';
import * as path from 'path';

// Ensure env variables are loaded
dotenv.config({ path: path.join(process.cwd(), '.env') });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL must be defined");
}

// Clean Prisma-specific parameter before passing to native pg pool
const cleanConnectionString = connectionString.includes('?') 
  ? connectionString.split('?')[0] 
  : connectionString;

const pool = new Pool({ connectionString: cleanConnectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function syncCandidates() {
  console.log('Syncing InstitutionCandidates from ipeds_values...');

  const tablesRes = await pool.query<{ source_table: string }>(`
    SELECT DISTINCT source_table
    FROM ipeds_values
    WHERE source_table ~* '^hd[0-9]{4}$'
    ORDER BY source_table DESC
    LIMIT 2
  `);
  const hdTables = tablesRes.rows.map((r) => r.source_table);
  if (hdTables.length === 0) {
    console.log('No IPEDS directory (hd*) source tables found in ipeds_values.');
    return;
  }

  const hasReleaseKeyColRes = await pool.query<{ exists: boolean }>(`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_name = 'ipeds_values'
        AND column_name = 'release_key'
    ) AS exists
  `);
  const hasReleaseKeyCol = hasReleaseKeyColRes.rows[0]?.exists === true;
  const releaseKeySelect = hasReleaseKeyCol
    ? 'MAX(release_key) AS release_key,'
    : 'NULL::text AS release_key,';

  const query = `
    SELECT unitid,
           MAX(source_table) AS latest_source_table,
           ${releaseKeySelect}
           MAX(CASE WHEN variable_name = 'INSTNM' THEN COALESCE(value_text, value_numeric::text) END) as instnm,
           MAX(CASE WHEN variable_name = 'STABBR' THEN COALESCE(value_text, value_numeric::text) END) as stabbr,
           MAX(CASE WHEN variable_name = 'CONTROL' THEN COALESCE(value_text, value_numeric::text) END) as control,
           MAX(CASE WHEN variable_name = 'SECTOR' THEN COALESCE(value_text, value_numeric::text) END) as sector,
           MAX(CASE WHEN variable_name = 'ICLEVEL' THEN COALESCE(value_text, value_numeric::text) END) as iclevel
    FROM ipeds_values
    WHERE source_table = ANY($1::text[])
    GROUP BY unitid
  `;

  const { rows } = await pool.query<{
    unitid: string;
    latest_source_table: string | null;
    release_key: string | null;
    instnm: string | null;
    stabbr: string | null;
    control: string | null;
    sector: string | null;
    iclevel: string | null;
  }>(query, [hdTables]);
  console.log(`Found ${rows.length} institutions across [${hdTables.join(', ')}] in the data lake.`);

  const envReleaseKey = process.env.IPEDS_RELEASE_KEY?.trim();
  let count = 0;
  for (const row of rows) {
    if (!row.instnm) continue;

    const releaseKey =
      envReleaseKey ||
      row.release_key?.trim() ||
      (row.latest_source_table ? `IPEDS-SYNC-${row.latest_source_table.toUpperCase()}` : 'IPEDS-SYNC');

    await prisma.institutionCandidate.upsert({
      where: { unitId: row.unitid },
      update: {
        nameEn: row.instnm,
        state: row.stabbr,
        control: row.control,
        sector: row.sector,
        level: row.iclevel,
        releaseKey,
      },
      create: {
        unitId: row.unitid,
        nameEn: row.instnm,
        state: row.stabbr,
        control: row.control,
        sector: row.sector,
        level: row.iclevel,
        releaseKey,
      },
    });
    count++;
    if (count % 500 === 0) {
      console.log(`Synced ${count} / ${rows.length} candidates...`);
    }
  }
  console.log(`Finished syncing ${count} InstitutionCandidates to Prisma.`);
}

async function main() {
  try {
    await syncCandidates();
  } catch (err) {
    console.error("Error during sync:", err);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch(console.error);
