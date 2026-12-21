#!/usr/bin/env node
/**
 * Start the full VeriCordon development stack:
 *   API (4000) + Gateway (4010) + Web dev server (5173).
 *
 *   node scripts/dev.mjs            # API + gateway + web
 *   node scripts/dev.mjs --chain    # also start local Anvil and deploy contracts
 *
 * Each process gets a prefixed log line. Ctrl+C stops all of them.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const withChain = args.includes('--chain');
const children = [];
let stopping = false;

function start(label, cmd, cmdArgs, cwd = ROOT, extraEnv = {}) {
  const child = spawn(cmd, cmdArgs, {
    cwd,
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const write = (stream, chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (line.trim()) stream.write(`[${label}] ${line}\n`);
    }
  };
  child.stdout.on('data', (d) => write(process.stdout, d));
  child.stderr.on('data', (d) => write(process.stderr, d));
  child.on('exit', (code, signal) => {
    if (stopping) return;
    console.error(`[dev] ${label} exited (${signal ?? code}); stopping the stack`);
    stopAll(code ?? 1);
  });
  child.on('error', (e) => {
    console.error(`[dev] failed to start ${label}: ${e.message}`);
    stopAll(1);
  });
  children.push({ label, child });
  return child;
}

function stopAll(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const { child } of children) {
    if (child.exitCode === null) {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
    }
  }
  setTimeout(() => process.exit(exitCode), 500);
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));

const tsxBin = resolve(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const viteBin = resolve(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

if (!existsSync(tsxBin)) {
  console.error('[dev] tsx is not installed. Run: npm install');
  process.exit(1);
}
if (!existsSync(viteBin)) {
  console.error('[dev] vite is not installed. Run: npm install');
  process.exit(1);
}

if (withChain) {
  start('chain', process.execPath, [resolve(ROOT, 'scripts', 'chain-local.mjs')]);
}

start('api', process.execPath, [tsxBin, resolve(ROOT, 'apps/api/src/server.ts')]);
start('gateway', process.execPath, [tsxBin, resolve(ROOT, 'apps/gateway/src/server.ts')]);
start('web', process.execPath, [viteBin], resolve(ROOT, 'apps', 'web'));

console.log('[dev] starting API :4000, Gateway :4010 and Web :5173 (Ctrl+C to stop)');
