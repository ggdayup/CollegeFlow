import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const SEARCH_ROOTS = ['tests', 'src'];

function collectTestFiles(dir: string, acc: string[]): void {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTestFiles(fullPath, acc);
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      acc.push(fullPath);
    }
  }
}

function resolveTsxInvocation(testFile: string): { command: string; args: string[] } {
  const localTsxCli = path.join(ROOT_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (fs.existsSync(localTsxCli)) {
    return { command: process.execPath, args: [localTsxCli, testFile] };
  }
  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  return { command: npxCmd, args: ['tsx', testFile] };
}

function main(): void {
  const files: string[] = [];
  for (const relRoot of SEARCH_ROOTS) {
    collectTestFiles(path.join(ROOT_DIR, relRoot), files);
  }
  files.sort((a, b) => a.localeCompare(b));

  if (files.length === 0) {
    console.error('[test] No *.test.ts files found under tests/ or src/.');
    process.exit(1);
  }

  const results: Array<{ file: string; ok: boolean; durationMs: number; exitCode: number }> = [];

  for (const file of files) {
    const relPath = path.relative(ROOT_DIR, file);
    console.log(`\n=== RUN ${relPath} ===`);
    const started = Date.now();
    const { command, args } = resolveTsxInvocation(file);
    const proc = spawnSync(command, args, {
      stdio: 'inherit',
      cwd: ROOT_DIR,
      env: process.env,
    });
    const durationMs = Date.now() - started;
    const exitCode = proc.status ?? 1;
    const ok = exitCode === 0 && !proc.error;
    if (proc.error) {
      console.error(`[test] Failed to spawn runner for ${relPath}:`, proc.error);
    }
    results.push({ file: relPath, ok, durationMs, exitCode });
  }

  console.log('\n=== TEST SUMMARY ===');
  for (const r of results) {
    const badge = r.ok ? 'PASS' : 'FAIL';
    console.log(`${badge}  ${r.file} (${r.durationMs}ms)`);
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log(`\nTotal: ${results.length}, Passed: ${passed}, Failed: ${failed}`);

  if (failed > 0) {
    process.exit(1);
  }
}

main();
