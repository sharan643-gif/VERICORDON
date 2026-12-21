#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
let loaderArgs;
try {
  const tsxUrl = import.meta.resolve('tsx');
  loaderArgs = ['--import', tsxUrl];
} catch {
  loaderArgs = ['--import', 'tsx'];
}
const entry = resolve(here, '../src/index.ts');
const child = spawn(process.execPath, [...loaderArgs, entry, ...process.argv.slice(2)], { stdio: 'inherit' });
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
