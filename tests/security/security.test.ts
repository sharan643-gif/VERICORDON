import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MOCK_MCP, REPO_ROOT, TestStack, freePort, rpcDecision } from '../helpers/harness';

/** Partially tamper with the capsule payload while keeping the original signature. */
function tamperPayload(token: string): string {
  const [p, sig] = token.split('.');
  const obj = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  // Change a signed field without changing the capsule id, so lookup succeeds and the hash/signature check must fail.
  if (Array.isArray(obj.allowedOperations) && obj.allowedOperations.length > 0) {
    obj.allowedOperations[0].requiresApproval = !obj.allowedOperations[0].requiresApproval;
  } else {
    obj.expiresAt = new Date(new Date(obj.expiresAt).getTime() + 60_000).toISOString();
  }
  return `${Buffer.from(JSON.stringify(obj)).toString('base64url')}.${sig}`;
}

function tamperSignature(token: string): string {
  const [p, sig] = token.split('.');
  const first = sig[0] === 'A' ? 'B' : 'A';
  return `${p}.${first}${sig.slice(1)}`;
}

describe('security: gateway fail-closed, capsule integrity, approvals, receipts and scope bypasses', () => {
  let stack: TestStack;
  let ownerCookie = '';
  let ownerCsrf = '';
  let agentA = '';
  let credA = '';
  let agentB = '';
  let credB = '';
  let httpServerId = '';
  let stdioServerId = '';
  let variantFile = '';
  let capA = '';
  let capA2 = '';
  let capB = '';
  let capS = '';
  let capR = '';
  let credR = '';
  let httpMock: ChildProcess | null = null;

  const call = (name: string, args: Record<string, unknown>, capsuleToken: string, serverId: string, requestId: string, extra: { approvalToken?: string; agentToken?: string; rpcId?: number } = {}) =>
    stack.rpc('tools/call', { name, arguments: args }, { agentToken: extra.agentToken ?? credA, capsuleToken, serverId, requestId, approvalToken: extra.approvalToken }, extra.rpcId ?? 1);

  async function createCapsule(body: Record<string, unknown>): Promise<{ id: string; token: string }> {
    const res = await stack.api('POST', '/capsules', body);
    assert.equal(res.status, 201, res.text);
    return { id: res.body.capsule.id, token: res.body.token };
  }

  before(async () => {
    stack = new TestStack('security');
    await stack.start();
    const reg = await stack.register({ orgName: 'Security Org', email: `sec-owner-${Date.now()}@example.com` });
    ownerCookie = reg.cookie;
    ownerCsrf = reg.csrfToken;

    const mkAgent = async (name: string) => {
      const a = await stack.api('POST', '/agents', { name });
      assert.equal(a.status, 201, a.text);
      const c = await stack.api('POST', `/agents/${a.body.agent.id}/credentials`, { label: 'k' });
      return { id: a.body.agent.id as string, token: c.body.token as string };
    };
    const a = await mkAgent('SecAgent-A');
    agentA = a.id;
    credA = a.token;
    const b = await mkAgent('SecAgent-B');
    agentB = b.id;
    credB = b.token;
    const r = await mkAgent('SecAgent-R');
    credR = r.token;

    // HTTP mock MCP server.
    const httpPort = await freePort();
    httpMock = spawn(process.execPath, [MOCK_MCP, '--http', String(httpPort)], { stdio: 'ignore', windowsHide: true });
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${httpPort}/health`);
        if (res.ok) break;
      } catch {
        /* not ready */
      }
      await new Promise((res) => setTimeout(res, 150));
    }
    const hs = await stack.api('POST', '/mcp-servers', {
      name: 'sec-http',
      transport: 'http',
      url: `http://127.0.0.1:${httpPort}/mcp`,
      headers: { Authorization: 'Bearer sec-http-header-secret' },
    });
    assert.equal(hs.status, 201, hs.text);
    httpServerId = hs.body.server.id;
    assert.equal((await stack.api('POST', `/mcp-servers/${httpServerId}/discover`)).body.added, 8);

    // STDIO mock server whose tools can be mutated after approval.
    variantFile = resolve(stack.dataDir, 'mutate.flag');
    const ss = await stack.api('POST', '/mcp-servers', {
      name: 'sec-stdio',
      transport: 'stdio',
      command: process.execPath,
      args: [MOCK_MCP],
      env: { MOCK_MCP_VARIANT_FILE: variantFile },
    });
    assert.equal(ss.status, 201, ss.text);
    stdioServerId = ss.body.server.id;
    assert.equal((await stack.api('POST', `/mcp-servers/${stdioServerId}/discover`)).body.added, 8);

    const main = await createCapsule({
      agentId: agentA,
      title: 'Security main capsule',
      permissions: [
        { serverId: httpServerId, toolName: 'read_file', resourceRules: { paths: ['docs/*'] } },
        { serverId: httpServerId, toolName: 'execute_shell', requiresApproval: true },
      ],
      forbiddenOperations: [{ serverId: httpServerId, toolName: 'delete_repo' }],
      maxExecutions: 40,
      expiresInMinutes: 30,
    });
    capA = main.token;
    capA2 = (
      await createCapsule({
        agentId: agentA,
        title: 'Approval capsule 2',
        permissions: [{ serverId: httpServerId, toolName: 'execute_shell', requiresApproval: true }],
        maxExecutions: 5,
        expiresInMinutes: 30,
      })
    ).token;
    capB = (
      await createCapsule({
        agentId: agentB,
        title: 'Agent B capsule',
        permissions: [{ serverId: httpServerId, toolName: 'read_file' }],
        maxExecutions: 5,
        expiresInMinutes: 30,
      })
    ).token;
    capS = (
      await createCapsule({
        agentId: agentA,
        title: 'Stdio schema capsule',
        permissions: [{ serverId: stdioServerId, toolName: 'read_file' }],
        maxExecutions: 5,
        expiresInMinutes: 30,
      })
    ).token;
    capR = (
      await createCapsule({
        agentId: r.id,
        title: 'Revocable capsule',
        permissions: [{ serverId: httpServerId, toolName: 'read_file' }],
        maxExecutions: 5,
        expiresInMinutes: 30,
      })
    ).token;
  });

  after(async () => {
    try {
      httpMock?.kill();
    } catch {
      /* ignore */
    }
    await stack.stop();
  });

  it('rejects missing, forged, tampered and cross-agent gateway credentials', async () => {
    // Missing headers entirely: JSON-RPC error, nothing executed.
    const missing = await stack.rpc('initialize', {}, { agentToken: '', capsuleToken: '', serverId: '', omit: ['agent', 'capsule', 'server'] });
    assert.equal(rpcDecision(missing).ok, false);
    assert.match(rpcDecision(missing).reason ?? '', /Missing or malformed VeriCordon headers/i);

    // Fake agent token.
    const fakeAgent = await call('read_file', { path: 'docs/a.md' }, capA, httpServerId, 'sec-fake-agent-1', { agentToken: 'vc_agt_definitely_not_real' });
    assert.equal(rpcDecision(fakeAgent).ok, false);
    assert.match(rpcDecision(fakeAgent).reason ?? '', /Invalid agent credential/i);

    // Missing capsule header.
    const noCapsule = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/a.md' } }, { agentToken: credA, capsuleToken: '', serverId: httpServerId, requestId: 'sec-no-capsule-1', omit: ['capsule'] });
    assert.equal(rpcDecision(noCapsule).ok, false);
    assert.match(rpcDecision(noCapsule).reason ?? '', /Missing or malformed VeriCordon headers/i);

    // Tampered payload (hash mismatch / invalid signature).
    const tPayload = await call('read_file', { path: 'docs/a.md' }, tamperPayload(capA), httpServerId, 'sec-tamper-payload-1');
    assert.equal(rpcDecision(tPayload).ok, false);
    assert.match(rpcDecision(tPayload).reason ?? '', /Task Capsule (payload|signature|token)/i);

    // Tampered signature.
    const tSig = await call('read_file', { path: 'docs/a.md' }, tamperSignature(capA), httpServerId, 'sec-tamper-sig-1');
    assert.equal(rpcDecision(tSig).ok, false);
    assert.match(rpcDecision(tSig).reason ?? '', /Task Capsule (signature|payload)/i);

    // Capsule assigned to another agent.
    const wrongAgent = await call('read_file', { path: 'docs/a.md' }, capB, httpServerId, 'sec-wrong-agent-1');
    assert.equal(rpcDecision(wrongAgent).ok, false);
    assert.match(rpcDecision(wrongAgent).reason ?? '', /assigned to a different agent/i);

    // Capsule is server-scoped: a tool of another server is not permitted.
    const wrongServer = await call('read_file', { path: 'docs/a.md' }, capA, stdioServerId, 'sec-wrong-server-1');
    assert.equal(rpcDecision(wrongServer).ok, false);
    assert.match(rpcDecision(wrongServer).reason ?? '', /not permitted by the Task Capsule/i);

    // Without an explicit request id the gateway derives a deterministic one, so repeating the exact
    // same JSON-RPC call is still detected as a replay.
    const noReqId = await call('read_file', { path: 'docs/derived-id.md' }, capA, httpServerId, '', { rpcId: 12 });
    assert.equal(rpcDecision(noReqId).ok, true, JSON.stringify(noReqId.body));
    const noReqIdRepeat = await call('read_file', { path: 'docs/derived-id.md' }, capA, httpServerId, '', { rpcId: 12 });
    assert.equal(rpcDecision(noReqIdRepeat).ok, false);
    assert.match(rpcDecision(noReqIdRepeat).reason ?? '', /Replayed request/i);

    // Replay of a request id is rejected.
    const first = await call('read_file', { path: 'docs/replay.md' }, capA, httpServerId, 'sec-replay-0001', { rpcId: 10 });
    assert.equal(rpcDecision(first).ok, true, JSON.stringify(first.body));
    const replay = await call('read_file', { path: 'docs/replay.md' }, capA, httpServerId, 'sec-replay-0001', { rpcId: 11 });
    assert.equal(rpcDecision(replay).ok, false);
    assert.match(rpcDecision(replay).reason ?? '', /Replayed request/i);
  });

  it('blocks a revoked agent at the gateway', async () => {
    const before = await call('read_file', { path: 'docs/ok.md' }, capR, httpServerId, 'sec-revoke-before-1', { agentToken: credR, rpcId: 20 });
    assert.equal(rpcDecision(before).ok, true, JSON.stringify(before.body));

    const agents = await stack.api('GET', '/agents');
    const agentRow = agents.body.agents.find((a: any) => a.name === 'SecAgent-R');
    assert.equal((await stack.api('POST', `/agents/${agentRow.id}/revoke`)).status, 200);

    const afterRevoke = await call('read_file', { path: 'docs/ok.md' }, capR, httpServerId, 'sec-revoke-after-1', { agentToken: credR, rpcId: 21 });
    const d = rpcDecision(afterRevoke);
    assert.equal(d.ok, false);
    assert.match(d.reason ?? '', /revoked/i);
  });

  it('enforces capsule resource scope against traversal and alternate separators', async () => {
    const step = async (path: string, id: string, expectOk: boolean) => {
      const res = await call('read_file', { path }, capA, httpServerId, `sec-scope-${id}`, { rpcId: 30 });
      const d = rpcDecision(res);
      assert.equal(d.ok, expectOk, `path ${path}: ${JSON.stringify(res.body)}`);
      return { res, d };
    };
    await step('docs/guide.md', 'allow-1', true);
    // A traversal that resolves back inside the scope is still rejected by the detector (defence in depth).
    const selfTraversal = await step('docs/sub/../ok.md', 'deny-self', false);
    assert.match(selfTraversal.d.reason ?? '', /Path traversal/i);

    for (const [i, bad] of ['docs/../etc/passwd', 'docs\\..\\etc\\passwd', '/etc/passwd', '../docs/ok.md', 'etc/passwd'].entries()) {
      const { res, d } = await step(bad, `deny-${i}`, false);
      assert.match(d.reason ?? '', /outside the Task Capsule resource scope|Path traversal/i);
      const receiptId = res.headers.get('x-vericordon-receipt-id') ?? '';
      assert.match(receiptId, /^rcpt_/);
      const receipt = await stack.api('GET', `/receipts/${receiptId}`);
      assert.equal(receipt.body.receipt.decision, 'deny');
      assert.equal(receipt.text.includes('etc/passwd'), false, 'receipt must not echo denied raw arguments');
      assert.equal(receipt.text.includes('..'), false, 'receipt must not echo denied raw arguments');
    }

    const forbidden = await call('delete_repo', { repo: 'acme/prod' }, capA, httpServerId, 'sec-forbidden-1', { rpcId: 31 });
    assert.equal(rpcDecision(forbidden).decision, 'deny');
    assert.match(rpcDecision(forbidden).reason ?? '', /explicitly forbidden/i);

    const unlisted = await call('write_file', { path: 'docs/x.md', content: 'x' }, capA, httpServerId, 'sec-unlisted-1', { rpcId: 32 });
    assert.equal(rpcDecision(unlisted).decision, 'deny');
    assert.match(rpcDecision(unlisted).reason ?? '', /not permitted by the Task Capsule/i);
  });

  it('binds approvals to one exact operation, one capsule and one use', async () => {
    const secretArg = 'echo secret-value-xyz';
    const args = { command: secretArg, cwd: '/tmp' };

    // Operation needs approval.
    const pending = await call('execute_shell', args, capA, httpServerId, 'sec-appr-pending-1', { rpcId: 40 });
    const pd = rpcDecision(pending);
    assert.equal(pd.ok, false);
    assert.match(pd.approvalId ?? '', /^apr_/);

    // The pending approval never exposes a usable token.
    const pendingRow = await stack.api('GET', `/approvals/${pd.approvalId}`);
    assert.equal(pendingRow.status, 200);
    assert.equal(pendingRow.body.approval.status, 'pending');
    assert.equal(pendingRow.text.includes('vc_apr_'), false);

    const approved = await stack.api('POST', `/approvals/${pd.approvalId}/approve`, { note: 'reviewed' });
    assert.equal(approved.status, 200, approved.text);
    const token: string = approved.body.approvalToken;
    assert.match(token, /^vc_apr_/);

    // Same token with different arguments: denied.
    const otherArgs = await call('execute_shell', { command: 'echo something-else', cwd: '/tmp' }, capA, httpServerId, 'sec-appr-other-args-1', { approvalToken: token, rpcId: 41 });
    assert.equal(rpcDecision(otherArgs).ok, false);
    assert.match(rpcDecision(otherArgs).reason ?? '', /Approval token is invalid/i);

    // Forged approval token: denied.
    const forged = await call('execute_shell', args, capA, httpServerId, 'sec-appr-forged-1', { approvalToken: `vc_apr_${Buffer.from('forged').toString('base64url')}.AAAA`, rpcId: 42 });
    assert.equal(rpcDecision(forged).ok, false);
    assert.match(rpcDecision(forged).reason ?? '', /Approval token is invalid/i);

    // Still usable after those failed attempts (failed attempts did not consume it).
    const ok = await call('execute_shell', args, capA, httpServerId, 'sec-appr-ok-1', { approvalToken: token, rpcId: 43 });
    const okd = rpcDecision(ok);
    assert.equal(okd.ok, true, JSON.stringify(ok.body));
    const receiptId = ok.headers.get('x-vericordon-receipt-id') ?? '';
    assert.match(receiptId, /^rcpt_/);

    // The approval is consumed and linked to the receipt.
    const consumed = await stack.api('GET', `/approvals/${pd.approvalId}`);
    assert.equal(consumed.body.approval.status, 'consumed');
    assert.equal(consumed.body.approval.consumedReceiptId, receiptId);

    // Receipts never contain raw arguments.
    const receipt = await stack.api('GET', `/receipts/${receiptId}`);
    assert.equal(receipt.body.receipt.decision, 'allow');
    assert.equal(receipt.text.includes('secret-value-xyz'), false);
    assert.equal(receipt.text.includes('execute_shell') && receipt.text.includes('command'), false);

    // Replay of the consumed approval token: denied, and the denial receipt still verifies.
    const replay = await call('execute_shell', args, capA, httpServerId, 'sec-appr-replay-1', { approvalToken: token, rpcId: 44 });
    assert.equal(rpcDecision(replay).ok, false);
    assert.match(rpcDecision(replay).reason ?? '', /Approval token is invalid/i);
    const replayReceiptId = replay.headers.get('x-vericordon-receipt-id') ?? '';
    assert.match(replayReceiptId, /^rcpt_/);
    const replayReceipt = (await stack.api('GET', `/receipts/${replayReceiptId}`)).body.receipt;
    assert.equal(replayReceipt.decision, 'deny');
    const replayVerify = await stack.api('POST', '/receipts/verify', { receipt: replayReceipt });
    assert.equal(replayVerify.body.valid, true, `early-denial receipt failed verification: ${JSON.stringify(replayVerify.body)}`);
    assert.equal(replayVerify.body.checks.structure, true);
    assert.equal(replayVerify.body.checks.signature, true);

    // An approval issued for capsule 2 cannot be used with capsule A.
    const p2 = await call('execute_shell', { command: 'echo capsule-two' }, capA2, httpServerId, 'sec-appr-c2-pending-1', { rpcId: 45 });
    const a2 = await stack.api('POST', `/approvals/${rpcDecision(p2).approvalId}/approve`, { note: 'ok' });
    const token2: string = a2.body.approvalToken;
    const crossCapsule = await call('execute_shell', { command: 'echo capsule-two' }, capA, httpServerId, 'sec-appr-cross-1', { approvalToken: token2, rpcId: 46 });
    assert.equal(rpcDecision(crossCapsule).ok, false);
    assert.match(rpcDecision(crossCapsule).reason ?? '', /Approval token is invalid/i);
    const ownCapsule = await call('execute_shell', { command: 'echo capsule-two' }, capA2, httpServerId, 'sec-appr-own-1', { approvalToken: token2, rpcId: 47 });
    assert.equal(rpcDecision(ownCapsule).ok, true, 'failed misuse does not burn an approval for its rightful operation');
  });

  it('detects tampered receipts offline', async () => {
    const ok = await call('read_file', { path: 'docs/receipt.md' }, capA, httpServerId, 'sec-receipt-source-1', { rpcId: 50 });
    assert.equal(rpcDecision(ok).ok, true, JSON.stringify(ok.body));
    const receiptId = ok.headers.get('x-vericordon-receipt-id') ?? '';
    const original = (await stack.api('GET', `/receipts/${receiptId}`)).body.receipt;

    const good = await stack.api('POST', '/receipts/verify', { receipt: original });
    assert.equal(good.status, 200, good.text);
    assert.equal(good.body.valid, true);
    assert.equal(good.body.checks.signature, true);

    // Tamper with the signed body.
    const tamperedTool = await stack.api('POST', '/receipts/verify', { receipt: { ...original, toolName: 'execute_shell' } });
    assert.equal(tamperedTool.status, 200);
    assert.equal(tamperedTool.body.valid, false);
    assert.equal(tamperedTool.body.checks.signature, false);

    const tamperedDecision = await stack.api('POST', '/receipts/verify', { receipt: { ...original, decision: 'deny' } });
    assert.equal(tamperedDecision.body.valid, false);

    // Tamper with the signature.
    const sig: string = original.signature;
    const badSig = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
    const tamperedSig = await stack.api('POST', '/receipts/verify', { receipt: { ...original, signature: badSig } });
    assert.equal(tamperedSig.body.valid, false);
    assert.equal(tamperedSig.body.checks.signature, false);

    // Malformed receipts never crash the verifier.
    for (const bad of [{}, { receipt: { decision: 'allow' } }, { receipt: { ...original, signature: '' } }]) {
      const res = await stack.api('POST', '/receipts/verify', bad);
      assert.ok(res.status === 400 || res.status === 403 || (res.status === 200 && res.body.valid === false), `unexpected verify response ${res.status} ${res.text}`);
    }
  });

  it('blocks calls when a tool schema changes after approval', async () => {
    const clean = await call('read_file', { path: 'docs/a.md' }, capS, stdioServerId, 'sec-schema-clean-1', { rpcId: 60 });
    assert.equal(rpcDecision(clean).ok, true, JSON.stringify(clean.body));

    writeFileSync(variantFile, 'mutated', 'utf8');
    const disc = await stack.api('POST', `/mcp-servers/${stdioServerId}/discover`);
    assert.equal(disc.body.changed, 1);

    const changed = await call('read_file', { path: 'docs/a.md' }, capS, stdioServerId, 'sec-schema-changed-1', { rpcId: 61 });
    const d = rpcDecision(changed);
    assert.equal(d.ok, false);
    assert.match(d.reason ?? '', /security finding|high|critical/i);
    const receiptId = changed.headers.get('x-vericordon-receipt-id') ?? '';
    assert.match(receiptId, /^rcpt_/);
    const receipt = await stack.api('GET', `/receipts/${receiptId}`);
    assert.equal(receipt.body.receipt.decision, 'deny');

    const events = await stack.api('GET', '/security/events?category=tool_schema_change');
    assert.ok(events.body.events.some((e: any) => e.enforcementResult === 'blocked' && e.toolName === 'read_file'));
  });

  it('fails closed when the policy engine is unavailable', async () => {
    const fc = new TestStack('failclosed');
    await fc.startApi({ OPA_BIN: resolve(REPO_ROOT, 'data', 'no-such-opa-binary.exe') });
    await fc.startGateway();
    try {
      await fc.register({ orgName: 'Fail Closed Org', email: `fc-${Date.now()}@example.com` });
      assert.equal((await fetch(`${fc.apiUrl}/health`)).status, 200);
      const agent = await fc.api('POST', '/agents', { name: 'FailClosedAgent' });
      assert.equal(agent.status, 201, agent.text);
      const cred = await fc.api('POST', `/agents/${agent.body.agent.id}/credentials`, { label: 'k' });

      const srv = await fc.api('POST', '/mcp-servers', {
        name: 'fc-stdio',
        transport: 'stdio',
        command: process.execPath,
        args: [MOCK_MCP],
      });
      assert.equal(srv.status, 201, srv.text);
      const test = await fc.api('POST', `/mcp-servers/${srv.body.server.id}/test`);
      assert.equal(test.body.ok, true, JSON.stringify(test.body));
      assert.equal((await fc.api('POST', `/mcp-servers/${srv.body.server.id}/discover`)).body.added, 8);

      const cap = await fc.api('POST', '/capsules', {
        agentId: agent.body.agent.id,
        title: 'Fail closed capsule',
        permissions: [{ serverId: srv.body.server.id, toolName: 'read_file' }],
        maxExecutions: 5,
        expiresInMinutes: 30,
      });
      assert.equal(cap.status, 201, cap.text);

      const res = await fc.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/a.md' } }, { agentToken: cred.body.token, capsuleToken: cap.body.token, serverId: srv.body.server.id, requestId: 'fc-deny-0001' }, 1);
      const d = rpcDecision(res);
      assert.equal(d.ok, false);
      assert.match(d.reason ?? '', /fail-closed/i);
      assert.match(d.receiptId ?? '', /^rcpt_/);
      const receipt = await fc.api('GET', `/receipts/${d.receiptId}`);
      assert.equal(receipt.body.receipt.decision, 'deny');
      assert.match(receipt.body.receipt.reason, /fail-closed/i);

      // Simulation endpoint also reports the engine as unavailable instead of allowing.
      const policies = await fc.api('GET', '/policies');
      const baseline = policies.body.policies[0];
      const sim = await fc.api('POST', `/policies/${baseline.id}/test`, {});
      assert.equal(sim.status, 200);
      assert.equal(sim.body.ok, false);
      assert.ok(typeof sim.body.error === 'string' && sim.body.error.length > 0);

      // Recovery: restart the API with a working OPA binary (the gateway is restarted too because the API gets a new port).
      await fc.stopGateway();
      await fc.stopApi();
      await fc.startApi();
      await fc.startGateway();
      const recovered = await fc.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/a.md' } }, { agentToken: cred.body.token, capsuleToken: cap.body.token, serverId: srv.body.server.id, requestId: 'fc-recover-0001' }, 2);
      assert.equal(rpcDecision(recovered).ok, true, `expected recovery after OPA is restored: ${JSON.stringify(recovered.body)}`);
    } finally {
      await fc.stop();
    }
  });
});
