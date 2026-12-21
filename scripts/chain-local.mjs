#!/usr/bin/env node
/**
 * Starts a local Anvil chain, deploys the three VeriCordon contracts with Foundry,
 * writes data/deployments.local.json and keeps Anvil running.
 *
 * Usage: node scripts/chain-local.mjs [--port 8545] [--deploy-only]
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const args = process.argv.slice(2);
const portIdx = args.indexOf('--port');
const port = portIdx >= 0 ? Number(args[portIdx + 1]) : Number(process.env.CHAIN_PORT ?? 8545);
const chainId = Number(process.env.CHAIN_ID ?? 31337);
const rpcUrl = `http://127.0.0.1:${port}`;
const deployOnly = args.includes('--deploy-only');

// Public, well-known Anvil development key #0. Local use only.
const ANVIL_KEY_0 = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const privateKey = process.env.DEPLOYER_PRIVATE_KEY || ANVIL_KEY_0;

const anvilBin = existsSync(resolve(ROOT, '.tools/bin/anvil.exe'))
  ? resolve(ROOT, '.tools/bin/anvil.exe')
  : existsSync(resolve(ROOT, '.tools/bin/anvil'))
    ? resolve(ROOT, '.tools/bin/anvil')
    : 'anvil';
const forgeBin = existsSync(resolve(ROOT, '.tools/bin/forge.exe'))
  ? resolve(ROOT, '.tools/bin/forge.exe')
  : existsSync(resolve(ROOT, '.tools/bin/forge'))
    ? resolve(ROOT, '.tools/bin/forge')
    : 'forge';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpcUp() {
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function main() {
  let anvil = null;
  if (!(await rpcUp())) {
    console.log(`[chain] starting anvil on ${rpcUrl} (chain id ${chainId})`);
    anvil = spawn(anvilBin, ['--host', '127.0.0.1', '--port', String(port), '--chain-id', String(chainId), '--silent'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    anvil.stderr.on('data', (d) => process.stderr.write(`[anvil] ${d}`));
    anvil.on('error', (e) => {
      console.error(`[chain] failed to start anvil: ${e.message}`);
      process.exit(1);
    });
    let up = false;
    for (let i = 0; i < 60; i++) {
      if (await rpcUp()) {
        up = true;
        break;
      }
      await sleep(250);
    }
    if (!up) {
      console.error('[chain] anvil did not become ready');
      process.exit(1);
    }
  } else {
    console.log(`[chain] RPC already available at ${rpcUrl}`);
  }

  console.log('[chain] deploying contracts with Foundry...');
  const deploy = spawnSync(
    forgeBin,
    ['script', 'script/Deploy.s.sol:Deploy', '--rpc-url', rpcUrl, '--private-key', privateKey, '--broadcast'],
    { cwd: resolve(ROOT, 'contracts'), encoding: 'utf8', env: { ...process.env, PATH: `${resolve(ROOT, '.tools/bin')}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}` } },
  );
  if (deploy.status !== 0) {
    console.error(deploy.stdout);
    console.error(deploy.stderr);
    console.error('[chain] deployment failed');
    if (anvil) anvil.kill();
    process.exit(1);
  }

  const broadcastFile = resolve(ROOT, `contracts/broadcast/Deploy.s.sol/${chainId}/run-latest.json`);
  if (!existsSync(broadcastFile)) {
    console.error(`[chain] broadcast file not found: ${broadcastFile}`);
    if (anvil) anvil.kill();
    process.exit(1);
  }
  const broadcast = JSON.parse(readFileSync(broadcastFile, 'utf8'));
  const txs = broadcast.transactions || [];
  const find = (name) => txs.find((t) => t.contractName === name && t.contractAddress)?.contractAddress ?? null;
  const deployment = {
    chainId,
    name: 'Anvil Local',
    rpcUrl,
    registry: find('TaskCapsuleRegistry'),
    revocationRegistry: find('CapsuleRevocationRegistry'),
    receiptAnchor: find('ReceiptAnchor'),
    deployer: txs[0]?.from ?? null,
    deployedAt: new Date().toISOString(),
  };
  if (!deployment.registry || !deployment.revocationRegistry || !deployment.receiptAnchor) {
    console.error('[chain] could not find all deployed contract addresses in broadcast file');
    if (anvil) anvil.kill();
    process.exit(1);
  }
  mkdirSync(resolve(ROOT, 'data'), { recursive: true });
  writeFileSync(resolve(ROOT, 'data/deployments.local.json'), JSON.stringify(deployment, null, 2));
  console.log('');
  console.log('  VeriCordon local chain ready');
  console.log(`  RPC                 ${rpcUrl}`);
  console.log(`  TaskCapsuleRegistry ${deployment.registry}`);
  console.log(`  CapsuleRevocations  ${deployment.revocationRegistry}`);
  console.log(`  ReceiptAnchor       ${deployment.receiptAnchor}`);
  console.log('  Deployment written  data/deployments.local.json');
  console.log('');

  if (deployOnly) {
    if (anvil) anvil.kill();
    process.exit(0);
  }
  if (anvil) {
    const stop = () => {
      try {
        anvil.kill();
      } catch {
        /* ignore */
      }
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    await new Promise(() => undefined);
  }
}

main().catch((e) => {
  console.error('[chain] fatal:', e?.message ?? e);
  process.exit(1);
});
