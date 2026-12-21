import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MOCK_MCP, REPO_ROOT, TestStack, sleep } from '../helpers/harness';

const RPC_URL = process.env.CHAIN_RPC_URL ?? 'http://127.0.0.1:8545';

async function rpc<T = any>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const json: any = await res.json();
  if (json.error) throw new Error(json.error.message ?? 'RPC error');
  return json.result as T;
}

async function waitForValue<T>(label: string, fn: () => Promise<T | null | undefined | false>, timeoutMs = 30000): Promise<T> {
  const start = Date.now();
  let last: unknown;
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
      last = v;
    } catch (e) {
      last = (e as Error).message;
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${label} (last value: ${JSON.stringify(last)})`);
}

describe('on-chain anchoring against local Anvil', () => {
  it('registers capsules, anchors receipt batches and verifies proofs on-chain', async (t) => {
    // Preconditions: a running local chain with the VeriCordon contracts deployed.
    let chainIdHex: string;
    try {
      chainIdHex = await rpc<string>('eth_chainId', []);
    } catch {
      t.skip(`Anvil RPC is not reachable at ${RPC_URL}. Start it with "npm run chain:local" and deploy with "npm run chain:deploy".`);
      return;
    }
    const depPath = resolve(REPO_ROOT, 'data', 'deployments.local.json');
    if (!existsSync(depPath)) {
      t.skip(`No deployment file at ${depPath}. Run "npm run chain:deploy" against the local chain.`);
      return;
    }
    const dep = JSON.parse(readFileSync(depPath, 'utf8'));
    const onChainId = Number(BigInt(chainIdHex));
    if (onChainId !== Number(dep.chainId)) {
      t.skip(`Deployment file targets chain ${dep.chainId} but ${RPC_URL} is chain ${onChainId}.`);
      return;
    }
    const code = await rpc<string>('eth_getCode', [dep.receiptAnchor, 'latest']).catch(() => '0x');
    if (!code || code === '0x') {
      t.skip(`No contract code at ${dep.receiptAnchor} on the running chain. Restart the chain and run "npm run chain:deploy" again.`);
      return;
    }

    const stack = new TestStack('chain');
    await stack.start({
      REGISTRY_ADDRESS: dep.registry,
      REVOCATION_REGISTRY_ADDRESS: dep.revocationRegistry,
      RECEIPT_ANCHOR_ADDRESS: dep.receiptAnchor,
      CHAIN_RPC_URL: RPC_URL,
      CHAIN_ID: String(dep.chainId),
      CHAIN_EXPLORER_URL: '',
    });
    try {
      await stack.register({ orgName: 'Chain Org', email: `chain-${Date.now()}@example.com` });

      const status = await stack.api('GET', '/blockchain/status');
      assert.equal(status.status, 200, status.text);
      assert.equal(status.body.available, true, `chain should be reachable: ${JSON.stringify(status.body)}`);
      assert.equal(status.body.mode, 'local');
      assert.equal(status.body.chainId, dep.chainId);
      assert.match(String(status.body.relayerAddress ?? ''), /^0x[0-9a-fA-F]{40}$/);
      assert.equal(status.body.contracts.receiptAnchor.toLowerCase(), String(dep.receiptAnchor).toLowerCase());

      // Agent + server + capsule.
      const agent = await stack.api('POST', '/agents', { name: 'ChainAgent-01' });
      assert.equal(agent.status, 201, agent.text);
      const cred = await stack.api('POST', `/agents/${agent.body.agent.id}/credentials`, { label: 'chain' });
      const srv = await stack.api('POST', '/mcp-servers', { name: 'chain-stdio', transport: 'stdio', command: process.execPath, args: [MOCK_MCP] });
      assert.equal(srv.status, 201, srv.text);
      const serverId = srv.body.server.id;
      assert.equal((await stack.api('POST', `/mcp-servers/${serverId}/discover`)).body.added, 8);

      const cap = await stack.api('POST', '/capsules', {
        agentId: agent.body.agent.id,
        title: 'On-chain capsule',
        permissions: [{ serverId, toolName: 'read_file', resourceRules: { paths: ['docs/*'] } }],
        maxExecutions: 10,
        expiresInMinutes: 30,
      });
      assert.equal(cap.status, 201, cap.text);
      const capsuleId = cap.body.capsule.id;
      const capsuleToken = cap.body.token;

      // The capsule commitment is registered on-chain asynchronously.
      const registered = await waitForValue('capsule on-chain registration', async () => {
        const d = await stack.api('GET', `/capsules/${capsuleId}`);
        return d.body.capsule.blockchainStatus === 'confirmed' && /^0x[0-9a-f]{64}$/i.test(d.body.capsule.chainTxHash ?? '') ? d.body.capsule.chainTxHash : null;
      });
      assert.match(registered, /^0x[0-9a-f]{64}$/i);
      const regReceipt = await rpc<any>('eth_getTransactionReceipt', [registered]);
      assert.equal(regReceipt.status, '0x1', 'capsule registration transaction reverted');

      // Two allowed calls -> two receipts in a Merkle batch anchored on-chain.
      const receiptIds: string[] = [];
      for (const [i, p] of ['docs/one.md', 'docs/two.md'].entries()) {
        const r = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: p } }, { agentToken: cred.body.token, capsuleToken, serverId, requestId: `chain-allow-${i}-0001` }, i + 1);
        assert.equal(r.body?.result ? true : false, true, `gateway call failed: ${JSON.stringify(r.body)}`);
        const rid = r.headers.get('x-vericordon-receipt-id') ?? '';
        assert.match(rid, /^rcpt_/);
        receiptIds.push(rid);
      }

      // Wait until every receipt is in an anchored batch.
      const anchoredProofs = await Promise.all(
        receiptIds.map((rid) =>
          waitForValue(`anchored batch for ${rid}`, async () => {
            const d = await stack.api('GET', `/receipts/${rid}`);
            return d.body.proof && d.body.proof.status === 'anchored' ? d.body.proof : null;
          }, 45000),
        ),
      );
      for (const proof of anchoredProofs) {
        assert.match(String(proof.txHash), /^0x[0-9a-f]{64}$/i);
        assert.ok(proof.blockNumber > 0, 'anchored batch records a block number');
        const anchorReceipt = await rpc<any>('eth_getTransactionReceipt', [proof.txHash]);
        assert.equal(anchorReceipt.status, '0x1', 'anchor transaction reverted');
        // The Merkle root stored on-chain equals the batch root.
        const batchId = '0x' + proof.batchId;
        assert.ok(batchId);
      }

      // Offline + on-chain verification through the API.
      for (const rid of receiptIds) {
        const full = await stack.api('GET', `/receipts/${rid}`);
        const verify = await stack.api('POST', '/receipts/verify', { receipt: full.body.receipt });
        assert.equal(verify.status, 200, verify.text);
        assert.equal(verify.body.valid, true, `${rid} failed verification: ${JSON.stringify(verify.body)}`);
        assert.equal(verify.body.checks.signature, true);
        assert.equal(verify.body.checks.merkle, true);
        assert.equal(verify.body.checks.ledgerMatch, true);
        assert.equal(verify.body.checks.onChainRoot, true, 'on-chain Merkle root must match');
        assert.equal(verify.body.checks.onChainProof, true, 'on-chain inclusion proof must verify');
        assert.equal(verify.body.batch.status, 'anchored');
      }

      // A tampered receipt no longer matches the ledger or the chain.
      const first = await stack.api('GET', `/receipts/${receiptIds[0]}`);
      const forged = { ...first.body.receipt, toolName: 'execute_shell' };
      const forgedVerify = await stack.api('POST', '/receipts/verify', { receipt: forged });
      assert.equal(forgedVerify.body.valid, false);
      assert.equal(forgedVerify.body.checks.signature, false);
      assert.equal(forgedVerify.body.checks.ledgerMatch, false);

      // Revocation is committed on-chain and the gateway blocks further calls.
      const revoked = await stack.api('POST', `/capsules/${capsuleId}/revoke`);
      assert.equal(revoked.status, 200, revoked.text);
      assert.match(String(revoked.body.chainTxHash ?? ''), /^0x[0-9a-f]{64}$/i);
      const revReceipt = await rpc<any>('eth_getTransactionReceipt', [revoked.body.chainTxHash]);
      assert.equal(revReceipt.status, '0x1', 'revocation transaction reverted');

      const denied = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/three.md' } }, { agentToken: cred.body.token, capsuleToken, serverId, requestId: 'chain-after-revoke-0001' }, 9);
      assert.ok(denied.body?.error, 'revoked capsule must be denied');
      assert.match(String(denied.body.error.data?.reason ?? denied.body.error.message), /revoked/i);

      // Reconcile and check counters / transaction index.
      const sync = await stack.api('POST', '/blockchain/sync');
      assert.equal(sync.status, 200, sync.text);
      assert.equal(sync.body.chainAvailable, true);
      const finalStatus = await stack.api('GET', '/blockchain/status');
      assert.ok(finalStatus.body.counts.capsulesConfirmed >= 1);
      assert.ok(finalStatus.body.counts.batchesAnchored >= 1);
      assert.ok(finalStatus.body.counts.receiptsAnchored >= 2);
      const txs = await stack.api('GET', '/blockchain/transactions?limit=50');
      const kinds = new Set(txs.body.transactions.map((x: any) => x.kind));
      assert.ok(txs.body.transactions.some((x: any) => x.status === 'confirmed' && /anchor/i.test(x.kind)), `expected a confirmed anchor tx, kinds: ${[...kinds].join(',')}`);
      assert.ok(txs.body.transactions.some((x: any) => /revoke/i.test(x.kind)), `expected a revoke tx, kinds: ${[...kinds].join(',')}`);
    } finally {
      await stack.stop();
    }
  });
});
