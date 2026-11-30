import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: '.env.local', quiet: true });
dotenv.config({ quiet: true });

const ROOT_DIR = process.cwd();
const UNIT_ID_PATTERN = /^\d{6}$/;

export interface UnitIdEntry {
  source: string;
  label: string;
  unitId: string;
}

export interface UnitIdValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateUnitIdEntries(entries: UnitIdEntry[]): UnitIdValidationResult {
  const errors: string[] = [];
  const seenBySource = new Map<string, Map<string, string>>();

  for (const entry of entries) {
    if (!UNIT_ID_PATTERN.test(entry.unitId)) {
      errors.push(
        `[${entry.source}] Invalid UNITID "${entry.unitId}" for "${entry.label}" (expected 6 digits)`
      );
      continue;
    }

    let sourceMap = seenBySource.get(entry.source);
    if (!sourceMap) {
      sourceMap = new Map<string, string>();
      seenBySource.set(entry.source, sourceMap);
    }

    const previousLabel = sourceMap.get(entry.unitId);
    if (previousLabel !== undefined && previousLabel !== entry.label) {
      errors.push(
        `[${entry.source}] Duplicate UNITID ${entry.unitId} assigned to both "${previousLabel}" and "${entry.label}"`
      );
    } else {
      sourceMap.set(entry.unitId, entry.label);
    }
  }

  return { valid: errors.length === 0, errors };
}

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function parseTop50Entries(relPath: string): UnitIdEntry[] {
  const content = readRepoFile(relPath);
  const blockMatch = content.match(/const\s+TOP50[^=]*=\s*\[([\s\S]*?)\];/);
  assert.ok(blockMatch, `Could not locate TOP50 array in ${relPath}`);

  const entries: UnitIdEntry[] = [];
  const itemRegex = /\{\s*unitId:\s*['"]([^'"]*)['"]\s*,\s*nameEn:\s*['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(blockMatch[1])) !== null) {
    entries.push({ source: relPath, unitId: match[1], label: match[2] });
  }
  return entries;
}

function parseCdsCodeMapEntries(relPath: string): UnitIdEntry[] {
  const content = readRepoFile(relPath);
  const blockMatch = content.match(/const\s+CDS_CODE_TO_UNIT_ID[^=]*=\s*\{([\s\S]*?)\};/);
  assert.ok(blockMatch, `Could not locate CDS_CODE_TO_UNIT_ID object in ${relPath}`);

  const entries: UnitIdEntry[] = [];
  for (const rawLine of blockMatch[1].split(/\r?\n/)) {
    const line = rawLine.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    const m = line.match(/^(?:['"]([^'"]+)['"]|([A-Za-z0-9_]+))\s*:\s*['"]([^'"]*)['"]/);
    if (!m) continue;
    const label = m[1] ?? m[2];
    const unitId = m[3];
    entries.push({ source: relPath, label, unitId });
  }
  return entries;
}

function parseNeedBlindPolicies(relPath: string): UnitIdEntry[] {
  const raw = JSON.parse(readRepoFile(relPath)) as {
    institutions?: Array<{ unitId?: unknown; nameEn?: unknown }>;
  };
  assert.ok(Array.isArray(raw.institutions), `Expected institutions array in ${relPath}`);
  return raw.institutions.map((inst) => ({
    source: relPath,
    label: String(inst.nameEn ?? ''),
    unitId: String(inst.unitId ?? ''),
  }));
}

function collectAllRepoUnitIdEntries(): UnitIdEntry[] {
  const top50 = parseTop50Entries('scripts/seed-top50-universities.ts');
  const syncAid = parseCdsCodeMapEntries('scripts/ipeds/sync_financial_aid.ts');
  const projection = parseCdsCodeMapEntries('scripts/ipeds/build_undergrad_projection.ts');
  const policies = parseNeedBlindPolicies('data/aid/need_blind_policies.json');

  assert.ok(top50.length >= 50, `Expected >= 50 entries in TOP50, got ${top50.length}`);
  assert.ok(syncAid.length >= 80, `Expected >= 80 entries in sync_financial_aid.ts, got ${syncAid.length}`);
  assert.ok(
    projection.length >= 5,
    `Expected >= 5 entries in build_undergrad_projection.ts, got ${projection.length}`
  );
  assert.ok(
    policies.length >= 30,
    `Expected >= 30 entries in need_blind_policies.json, got ${policies.length}`
  );

  return [...top50, ...syncAid, ...projection, ...policies];
}

const STOP_WORDS = new Set([
  'university',
  'college',
  'of',
  'the',
  'in',
  'at',
  'and',
  'for',
  'city',
  'main',
  'campus',
  'fusion',
]);

const BENIGN_LABEL_ALIASES: Record<string, string[]> = {
  jhu: ['johns', 'hopkins'],
  caltech: ['california', 'institute', 'technology'],
  penn: ['pennsylvania'],
  ucla: ['california', 'los', 'angeles'],
  uc_berkeley: ['california', 'berkeley'],
  notredame: ['notre', 'dame'],
  washu: ['washington', 'louis'],
  cmu: ['carnegie', 'mellon'],
  michiganann_arbor: ['michigan', 'ann', 'arbor'],
  uva: ['virginia'],
  usc: ['southern', 'california'],
  unc_chapel_hill: ['north', 'carolina', 'chapel', 'hill'],
  uc_san_diego: ['california', 'san', 'diego'],
  nyu: ['new', 'york'],
  ut_austin: ['texas', 'austin'],
  georgia_tech: ['georgia', 'institute', 'technology'],
  virginia_tech: ['virginia', 'polytechnic'],
  uc_irvine: ['california', 'irvine'],
  uc_davis: ['california', 'davis'],
  uiuc: ['illinois', 'urbana', 'champaign'],
  uc_santa_barbara: ['california', 'santa', 'barbara'],
  umd: ['maryland'],
  uga: ['georgia'],
  texas_am: ['texas', 'm'],
  umn: ['minnesota'],
  umass: ['massachusetts'],
  ncsu: ['north', 'carolina', 'state'],
  umiami: ['miami'],
  gwu: ['george', 'washington'],
  penn_state: ['pennsylvania', 'state'],
  rpi: ['rensselaer', 'polytechnic'],
  uc_riverside: ['california', 'riverside'],
  uc_santa_cruz: ['california', 'santa', 'cruz'],
  njit: ['new', 'jersey', 'institute', 'technology'],
  smu: ['southern', 'methodist'],
  usf: ['south', 'florida'],
  rit: ['rochester', 'institute', 'technology'],
  '20_notredame': ['notre', 'dame'],
};

function tokenizeInstitution(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !/^\d+$/.test(tok) && !STOP_WORDS.has(tok));
}

function matchesExpectedInstitution(label: string, instnm: string): boolean {
  const instTokens = new Set(tokenizeInstitution(instnm));
  const aliasKey = label.toLowerCase();
  const aliasTokens = BENIGN_LABEL_ALIASES[aliasKey];
  if (aliasTokens) {
    return aliasTokens.every((tok) => instTokens.has(tok));
  }

  const labelTokens = tokenizeInstitution(label);
  if (labelTokens.length === 0) return false;

  const hits = labelTokens.filter((tok) => instTokens.has(tok)).length;
  return hits / labelTokens.length >= 0.6;
}

test('validateUnitIdEntries rejects malformed UNITIDs and duplicate UNITIDs within a source', () => {
  const malformed = validateUnitIdEntries([
    { source: 'fixture.ts', label: 'Short School', unitId: '12345' },
    { source: 'fixture.ts', label: 'Long School', unitId: '1234567' },
    { source: 'fixture.ts', label: 'Alpha School', unitId: '12345a' },
  ]);
  assert.equal(malformed.valid, false);
  assert.equal(malformed.errors.length, 3);

  const duplicate = validateUnitIdEntries([
    { source: 'fixture.ts', label: 'Harvard University', unitId: '166027' },
    { source: 'fixture.ts', label: 'Yale University', unitId: '166027' },
  ]);
  assert.equal(duplicate.valid, false);
  assert.equal(duplicate.errors.length, 1);
  assert.match(duplicate.errors[0], /Duplicate UNITID 166027/);

  const crossSourceValid = validateUnitIdEntries([
    { source: 'file-a.ts', label: 'Harvard University', unitId: '166027' },
    { source: 'file-b.ts', label: 'harvard', unitId: '166027' },
  ]);
  assert.equal(crossSourceValid.valid, true);
  assert.deepEqual(crossSourceValid.errors, []);
});

test('all hardcoded IPEDS UNITIDs across repo scripts and policy JSON are valid and unique per file', () => {
  const entries = collectAllRepoUnitIdEntries();
  const result = validateUnitIdEntries(entries);
  assert.equal(
    result.valid,
    true,
    `UNITID integrity errors:\n${result.errors.join('\n')}`
  );
});

test('hardcoded UNITIDs exist in ipeds_raw.hd2024 and match their expected institution when PG is reachable', async (t) => {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    t.skip('DATABASE_URL is not set; skipping live ipeds_raw.hd2024 verification');
    return;
  }

  const entries = collectAllRepoUnitIdEntries();
  const uniqueUnitIds = Array.from(new Set(entries.map((e) => e.unitId)));

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 2_000,
    idleTimeoutMillis: 1_000,
  });

  try {
    let rows: Array<{ UNITID: string; INSTNM: string }>;
    try {
      const res = await pool.query<{ UNITID: string; INSTNM: string }>(
        `SELECT "UNITID", "INSTNM" FROM ipeds_raw.hd2024 WHERE "UNITID" = ANY($1::text[])`,
        [uniqueUnitIds]
      );
      rows = res.rows;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      t.skip(`PostgreSQL ipeds_raw.hd2024 unavailable (${msg}); skipping live DB check`);
      return;
    }

    const instByUnitId = new Map(rows.map((r) => [r.UNITID, r.INSTNM]));
    const mismatches: string[] = [];

    for (const entry of entries) {
      const instnm = instByUnitId.get(entry.unitId);
      if (!instnm) {
        mismatches.push(
          `[${entry.source}] Missing UNITID ${entry.unitId} ("${entry.label}") in ipeds_raw.hd2024`
        );
        continue;
      }
      if (!matchesExpectedInstitution(entry.label, instnm)) {
        mismatches.push(
          `[${entry.source}] UNITID ${entry.unitId} label "${entry.label}" does not match hd2024 "${instnm}"`
        );
      }
    }

    assert.equal(
      mismatches.length,
      0,
      `Live ipeds_raw.hd2024 mismatches:\n${mismatches.join('\n')}`
    );
  } finally {
    await pool.end().catch(() => {});
  }
});
