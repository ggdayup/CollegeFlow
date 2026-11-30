import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  collectManifestFiles,
  NON_MANIFEST_FILES,
} from '../../scripts/rankings/ingest-rankings.ts';
import { validateRankingManifest } from '../../scripts/rankings/schema.ts';

async function testExcludesAuxiliaryFilesInSyntheticTree() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'collegeflow-rankings-test-'));
  try {
    await fs.mkdir(path.join(tmpDir, 'raw', 'qs'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'us_news'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'subjects', 'qs_subject'), { recursive: true });

    await Promise.all([
      fs.writeFile(path.join(tmpDir, 'institution-aliases.json'), '{}', 'utf8'),
      fs.writeFile(path.join(tmpDir, 'subject-cip-map.json'), '{}', 'utf8'),
      fs.writeFile(path.join(tmpDir, 'university-zh-names.json'), '{}', 'utf8'),
      fs.writeFile(path.join(tmpDir, 'README.txt'), 'not json', 'utf8'),
      fs.writeFile(path.join(tmpDir, 'raw', 'qs', 'dump.json'), '{}', 'utf8'),
      fs.writeFile(path.join(tmpDir, 'us_news', '2027-national.json'), '{}', 'utf8'),
      fs.writeFile(path.join(tmpDir, 'subjects', 'qs_subject', '2026.json'), '{}', 'utf8'),
    ]);

    const files = await collectManifestFiles(tmpDir);
    const rels = files.map((f) => path.relative(tmpDir, f).replaceAll(path.sep, '/'));

    assert.deepEqual(rels, [
      'subjects/qs_subject/2026.json',
      'us_news/2027-national.json',
    ]);

    for (const excluded of [
      'institution-aliases.json',
      'subject-cip-map.json',
      'university-zh-names.json',
    ]) {
      assert.ok(NON_MANIFEST_FILES.has(excluded), `NON_MANIFEST_FILES should contain ${excluded}`);
      assert.ok(!rels.includes(excluded), `collectManifestFiles must exclude ${excluded}`);
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function testRepoDataRankingsManifestsAreAllValid() {
  const dataDir = path.resolve(process.cwd(), 'data/rankings');
  const files = await collectManifestFiles(dataDir);
  const rels = files.map((f) => path.relative(dataDir, f).replaceAll(path.sep, '/'));

  assert.ok(files.length > 0, 'expected ranking manifest files in data/rankings');

  for (const excluded of NON_MANIFEST_FILES) {
    assert.ok(
      !rels.some((r) => path.basename(r) === excluded),
      `collectManifestFiles must exclude ${excluded}`
    );
  }
  assert.ok(
    !rels.some((r) => r.startsWith('raw/') || r.includes('/raw/')),
    'collectManifestFiles must exclude raw/ directory'
  );

  for (const expected of [
    'niche/2027.json',
    'qs/2026.json',
    'us_news/2027-national.json',
    'subjects/qs_subject/2026.json',
  ]) {
    assert.ok(rels.includes(expected), `collectManifestFiles should include ${expected}`);
  }

  for (const file of files) {
    const rel = path.relative(process.cwd(), file);
    const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as unknown;
    validateRankingManifest(parsed, rel);
  }
}

async function main() {
  await testExcludesAuxiliaryFilesInSyntheticTree();
  await testRepoDataRankingsManifestsAreAllValid();
  console.log('ALL INGEST RANKINGS TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
