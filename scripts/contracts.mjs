#!/usr/bin/env node
/** Thin wrapper around Foundry for contract build, test, ABI export and local deploy. */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const forge = existsSync(resolve(ROOT, '.tools/bin/forge.exe'))
  ? resolve(ROOT, '.tools/bin/forge.exe')
  : existsSync(resolve(ROOT, '.tools/bin/forge'))
    ? resolve(ROOT, '.tools/bin/forge')
    : 'forge';

function run(args, opts = {}) {
  const res = spawnSync(forge, args, {
    cwd: resolve(ROOT, 'contracts'),
    stdio: 'inherit',
    env: {
      ...process.env,
      PATH: `${resolve(ROOT, '.tools/bin')}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}`,
    },
    ...opts,
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

const cmd = process.argv[2] ?? 'build';
if (cmd === 'build') {
  run(['build']);
  // Export ABIs to contracts/abi for documentation and external verification tools.
  const outDir = resolve(ROOT, 'contracts/out');
  const abiDir = resolve(ROOT, 'contracts/abi');
  mkdirSync(abiDir, { recursive: true });
  for (const name of ['TaskCapsuleRegistry', 'CapsuleRevocationRegistry', 'ReceiptAnchor']) {
    const artifact = resolve(outDir, `${name}.sol`, `${name}.json`);
    if (!existsSync(artifact)) continue;
    const json = JSON.parse(readFileSync(artifact, 'utf8'));
    writeFileSync(resolve(abiDir, `${name}.json`), JSON.stringify({ contractName: name, abi: json.abi, bytecode: json.bytecode?.object ?? '' }, null, 2));
  }
  console.log('[contracts] build complete; ABIs exported to contracts/abi');
} else if (cmd === 'test') {
  run(['test', ...process.argv.slice(3)]);
} else if (cmd === 'deploy') {
  run(['script', 'script/Deploy.s.sol:Deploy', ...process.argv.slice(3)]);
} else if (cmd === 'abis') {
  const abiDir = resolve(ROOT, 'contracts/abi');
  for (const f of existsSync(abiDir) ? readdirSync(abiDir) : []) console.log(f);
} else {
  console.error(`Unknown contracts command: ${cmd}`);
  process.exit(1);
}
