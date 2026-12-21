#!/usr/bin/env node
/**
 * VeriCordon test runner.
 *
 *   node scripts/run-tests.mjs                 # all suites: unit, integration, security, e2e
 *   node scripts/run-tests.mjs unit security   # selected suites
 *   node scripts/run-tests.mjs --no-e2e        # everything except browser tests
 *
 * Every suite is a directory under tests/ containing *.test.ts files and is
 * executed with the built-in Node test runner (tsx loader).
 * - integration includes an on-chain test that skips itself when no local
 *   Anvil / deployment is reachable.
 * - e2e builds the web app, then drives real Chrome (playwright-core) against
 *   a live API + gateway; it skips itself when Chrome is not installed.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ALL_SUITES = ['unit', 'integration', 'security', 'e2e'];

function parseArgs(argv) {
  let suites = [];
  let noE2e = false;
  for (const arg of argv) {
    if (arg === '--no-e2e') noE2e = true;
    else if (arg === 'all') suites = [...ALL_SUITES];
    else if (arg.startsWith('--suite=')) suites.push(...arg.slice('--suite='.length).split(','));
    else if (arg.startsWith('-')) {
      console.error(`Unknown option: ${arg}`);
      process.exit(2);
    } else suites.push(arg);
  }
  if (suites.length === 0) suites = noE2e ? ALL_SUITES.filter((s) => s !== 'e2e') : [...ALL_SUITES];
  return [...new Set(suites)];
}

function collectTests(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTests(full));
    else if (entry.isFile() && entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out.sort();
}

function run(cmd, args, opts = {}) {
  // Spawn without a shell so paths with spaces (e.g. Windows "C:\Program Files\nodejs\node.exe") work.
  const res = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts });
  if (res.error) {
    console.error(`Failed to start ${cmd}: ${res.error.message}`);
    return 1;
  }
  return res.status ?? 1;
}

const suites = parseArgs(process.argv.slice(2));
const unknown = suites.filter((s) => !ALL_SUITES.includes(s));
if (unknown.length) {
  console.error(`Unknown suite(s): ${unknown.join(', ')}. Available: ${ALL_SUITES.join(', ')}`);
  process.exit(2);
}

if (suites.includes('e2e')) {
  if (!existsSync(resolve(ROOT, 'apps', 'web', 'src'))) {
    console.warn('[run-tests] apps/web not found; skipping the e2e build step.');
  } else {
    console.log('\n=== Building web app for E2E ===');
    const viteBin = resolve(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    const buildCode = existsSync(viteBin)
      ? run(process.execPath, [viteBin, 'build'], { cwd: resolve(ROOT, 'apps', 'web') })
      : run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build', '-w', '@vericordon/web']);
    if (buildCode !== 0) {
      console.error('[run-tests] Web build failed; E2E cannot run against a stale bundle.');
      process.exit(buildCode);
    }
  }
}

const results = [];
for (const suite of suites) {
  const files = collectTests(resolve(ROOT, 'tests', suite));
  if (files.length === 0) {
    console.log(`\n=== Suite: ${suite} === (no test files, skipped)`);
    results.push({ suite, code: 0, files: 0, skipped: true, ms: 0 });
    continue;
  }
  console.log(`\n=== Suite: ${suite} (${files.length} file${files.length === 1 ? '' : 's'}) ===`);
  for (const f of files) console.log(`  - ${relative(ROOT, f)}`);
  const start = Date.now();
  const code = run(process.execPath, ['--import', 'tsx', '--test', ...files]);
  results.push({ suite, code, files: files.length, skipped: false, ms: Date.now() - start });
}

console.log('\n=== Summary ===');
for (const r of results) {
  const label = r.skipped ? 'SKIPPED (no files)' : r.code === 0 ? 'PASS' : `FAIL (exit ${r.code})`;
  console.log(`  ${r.suite.padEnd(12)} ${label}${r.skipped ? '' : ` - ${r.files} file(s), ${(r.ms / 1000).toFixed(1)}s`}`);
}
if (!suites.includes('e2e')) {
  console.log('\nNote: browser E2E tests were not run in this invocation.');
}
const failed = results.filter((r) => r.code !== 0);
if (failed.length) {
  console.error(`\n${failed.length} suite(s) failed: ${failed.map((r) => r.suite).join(', ')}`);
  process.exit(1);
}
console.log('\nAll selected suites passed.');
