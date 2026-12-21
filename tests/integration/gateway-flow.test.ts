import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodeToken, encodeToken, type CapsulePayload } from '@vericordon/shared';
import { verifyReceiptOffline } from '@vericordon/sdk';
import { MOCK_MCP, TestStack, rpcDecision } from '../helpers/harness';

interface MockCall {
  tool: string;
  arguments: Record<string, unknown>;
  at: string;
}

describe('gateway enforcement flow (real API + gateway + mock MCP)', () => {
  let stack: TestStack;
  let agentId = '';
  let agentToken = '';
  let serverId = '';
  let capsuleId = '';
  let capsuleToken = '';
  let mockLog = '';
  let policyId = '';
  let rpcSeq = 0;

  const nextReq = (label: string) => `req-${label}-${++rpcSeq}-${Date.now()}`;

  function mockCalls(): MockCall[] {
    if (!existsSync(mockLog)) return [];
    return readFileSync(mockLog, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as MockCall);
  }
  const countTool = (tool: string) => mockCalls().filter((c) => c.tool === tool).length;

  function call(toolName: string, args: Record<string, unknown>, requestId: string, extra: { approvalToken?: string; capsuleToken?: string; agentToken?: string } = {}) {
    return stack.rpc(
      'tools/call',
      { name: toolName, arguments: args },
      {
        agentToken: extra.agentToken ?? agentToken,
        capsuleToken: extra.capsuleToken ?? capsuleToken,
        serverId,
        requestId,
        approvalToken: extra.approvalToken,
      },
      Math.floor(Math.random() * 1_000_000),
    );
  }

  before(async () => {
    stack = new TestStack('gateway-flow');
    await stack.start();
    await stack.register({ orgName: 'Gateway Flow Org' });

    const agent = await stack.api('POST', '/agents', { name: 'DocumentationAgent-01', description: 'Docs agent' });
    assert.equal(agent.status, 201);
    agentId = agent.body.agent.id;
    const cred = await stack.api('POST', `/agents/${agentId}/credentials`, { label: 'e2e' });
    assert.equal(cred.status, 201);
    agentToken = cred.body.token;
    assert.match(agentToken, /^vc_agt_/);

    mockLog = resolve(stack.dataDir, 'mock-calls.log');
    const server = await stack.api('POST', '/mcp-servers', {
      name: 'docs-github',
      description: 'Mock docs MCP server',
      transport: 'stdio',
      command: process.execPath,
      args: [MOCK_MCP],
      env: { MOCK_MCP_LOG: mockLog },
    });
    assert.equal(server.status, 201, server.text);
    serverId = server.body.server.id;

    const test = await stack.api('POST', `/mcp-servers/${serverId}/test`, {});
    assert.equal(test.body.ok, true, JSON.stringify(test.body));
    assert.equal(test.body.toolCount, 8);

    const disc = await stack.api('POST', `/mcp-servers/${serverId}/discover`, {});
    assert.equal(disc.status, 200, disc.text);
    assert.equal(disc.body.discovered, 8);
    assert.equal(disc.body.added, 8);

    const detail = await stack.api('GET', `/mcp-servers/${serverId}`);
    assert.equal(detail.body.tools.length, 8);
    for (const t of detail.body.tools) {
      assert.equal(t.approved, true, 'new tools are approved at discovery for the first version');
    }

    const policies = await stack.api('GET', '/policies');
    assert.equal(policies.status, 200);
    const baseline = policies.body.policies.find((p: any) => p.name === 'baseline-default') ?? policies.body.policies[0];
    policyId = baseline.id;
    assert.ok(baseline.currentVersion, 'baseline policy must be published for new organisations');

    const created = await stack.api('POST', '/capsules', {
      agentId,
      title: 'Update documentation in acme/docs',
      description: 'Test capsule',
      permissions: [
        { serverId, toolName: 'read_file', resourceRules: { paths: ['docs/*', 'README.md'] }, argConstraints: [{ path: 'path', op: 'max_length', value: 120 }], requiresApproval: false },
        { serverId, toolName: 'write_file', resourceRules: { paths: ['docs/*'] }, requiresApproval: true },
        { serverId, toolName: 'execute_shell', requiresApproval: true },
      ],
      forbiddenOperations: [
        { serverId, toolName: 'delete_repo' },
        { serverId, toolName: 'fetch_url' },
      ],
      maxExecutions: 5,
      expiresInMinutes: 30,
    });
    assert.equal(created.status, 201, created.text);
    capsuleId = created.body.capsule.id;
    capsuleToken = created.body.token;
    assert.ok(capsuleId && capsuleToken);
    assert.equal(created.body.capsule.status, 'active');
    assert.equal(created.body.capsule.usedExecutions, 0);
  });

  after(async () => {
    await stack.stop();
  });

  it('initialize succeeds with valid agent + capsule credentials', async () => {
    const r = await stack.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1.0.0' } }, { agentToken, capsuleToken, serverId, requestId: nextReq('init') });
    assert.equal(r.status, 200);
    assert.equal(r.body.result.serverInfo.name, 'vericordon-mock-mcp');
    assert.equal(r.headers.get('x-vericordon-gateway'), 'vericordon');
  });

  it('rejects requests with missing credentials headers', async () => {
    const r = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/guide.md' } }, { agentToken: '', capsuleToken: '', serverId: '', omit: ['agent', 'capsule', 'server'] });
    assert.equal(r.body.error.code, -32001);
    const noCapsule = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/guide.md' } }, { agentToken, capsuleToken: '', serverId, requestId: nextReq('nocap'), omit: ['capsule'] });
    assert.equal(noCapsule.body.error.code, -32001);
  });

  it('tools/list is filtered to the tools the capsule permits', async () => {
    const r = await stack.rpc('tools/list', {}, { agentToken, capsuleToken, serverId, requestId: nextReq('list') });
    const names = (r.body.result.tools as { name: string }[]).map((t) => t.name).sort();
    assert.deepEqual(names, ['execute_shell', 'read_file', 'write_file']);
  });

  it('invalid agent credentials, tampered capsule tokens and wrong-agent capsules are denied', async () => {
    const before = mockCalls().length;
    const badAgent = await call('read_file', { path: 'docs/guide.md' }, nextReq('badagent'), { agentToken: 'vc_agt_thisIsNotARealToken1234567890' });
    assert.equal(rpcDecision(badAgent).ok, false);
    assert.equal(rpcDecision(badAgent).decision, 'deny');

    // Tamper with the signed capsule payload (raise budget) and keep the old signature.
    const decoded = decodeToken<CapsulePayload>(capsuleToken);
    const tamperedToken = encodeToken({ ...decoded.payload, maxExecutions: 9999 }, decoded.signature);
    const tampered = await call('read_file', { path: 'docs/guide.md' }, nextReq('tampered'), { capsuleToken: tamperedToken });
    const td = rpcDecision(tampered);
    assert.equal(td.ok, false);
    assert.equal(td.decision, 'deny');
    assert.match(td.reason ?? '', /signature|token|match/i);
    assert.equal(mockCalls().length, before, 'denied calls must never reach the upstream MCP server');
  });

  let allowReceiptId = '';
  it('allowed read_file executes, consumes budget and produces a verifiable signed receipt', async () => {
    const r = await call('read_file', { path: 'docs/guide.md' }, nextReq('allow1'));
    const d = rpcDecision(r);
    assert.equal(d.ok, true, JSON.stringify(r.body));
    assert.equal(r.body.result.content[0].text, 'mock contents of docs/guide.md');
    assert.equal(r.headers.get('x-vericordon-decision'), 'allow');
    allowReceiptId = r.headers.get('x-vericordon-receipt-id') ?? '';
    assert.match(allowReceiptId, /^rcpt_/);
    assert.equal(countTool('read_file'), 1);
    assert.deepEqual(mockCalls()[0].arguments, { path: 'docs/guide.md' });

    const receipt = await stack.api('GET', `/receipts/${allowReceiptId}`);
    assert.equal(receipt.status, 200, receipt.text);
    assert.equal(receipt.body.receipt.decision, 'allow');
    assert.equal(receipt.body.receipt.toolName, 'read_file');
    assert.equal(receipt.body.receipt.capsuleId, capsuleId);
    assert.equal(receipt.body.receipt.argumentsHash.length, 64);
    assert.equal(receipt.body.receipt.algorithm, 'ed25519');
    assert.equal(JSON.stringify(receipt.body.receipt).includes('docs/guide.md'), false, 'raw arguments must not be stored in the receipt');

    const verified = await stack.api('POST', '/receipts/verify', { receipt: receipt.body.receipt });
    assert.equal(verified.status, 200, verified.text);
    assert.equal(verified.body.valid, true, JSON.stringify(verified.body));
    assert.equal(verified.body.checks.signature, true);
    assert.equal(verified.body.checks.structure, true);
    assert.equal(verified.body.checks.ledgerMatch, true);

    const capsule = await stack.api('GET', `/capsules/${capsuleId}`);
    assert.equal(capsule.body.capsule.usedExecutions, 1);
    assert.equal(capsule.body.capsule.remainingExecutions, 4);
  });

  it('replaying the same request id is denied and does not execute', async () => {
    const first = await call('read_file', { path: 'docs/guide.md' }, 'req-fixed-replay-0001');
    assert.equal(rpcDecision(first).ok, true);
    const before = countTool('read_file');
    const replay = await call('read_file', { path: 'docs/guide.md' }, 'req-fixed-replay-0001');
    const d = rpcDecision(replay);
    assert.equal(d.ok, false);
    assert.equal(d.decision, 'deny');
    assert.match(d.reason ?? '', /Replayed request/i);
    assert.equal(countTool('read_file'), before);
  });

  it('denies forbidden and unlisted tools without executing them', async () => {
    const beforeForbidden = countTool('delete_repo');
    const forbidden = await call('delete_repo', { repo: 'acme/docs' }, nextReq('forbidden'));
    const fd = rpcDecision(forbidden);
    assert.equal(fd.ok, false);
    assert.equal(fd.decision, 'deny');
    assert.match(fd.reason ?? '', /forbidden/i);
    assert.equal(countTool('delete_repo'), beforeForbidden);

    const unlisted = await call('fetch_url', { url: 'https://example.com' }, nextReq('unlisted'));
    assert.equal(rpcDecision(unlisted).decision, 'deny');
    assert.equal(countTool('fetch_url'), 0);

    // delete_repo has a deterministic finding (destructive operation); fetch_url is blocked by policy alone.
    const deleteEvents = await stack.api('GET', '/security/events?search=delete_repo');
    assert.ok(deleteEvents.body.events.some((e: any) => e.category === 'destructive_operation' && e.enforcementResult === 'blocked'));
    const policyEvents = await stack.api('GET', '/security/events?search=fetch_url');
    assert.ok(policyEvents.body.events.some((e: any) => e.category === 'policy_violation' && e.toolName === 'fetch_url' && e.enforcementResult === 'blocked'));
  });

  it('detects path traversal, blocks it and records a security event', async () => {
    const r = await call('read_file', { path: '../../etc/passwd' }, nextReq('traversal'));
    const d = rpcDecision(r);
    assert.equal(d.decision, 'deny');
    assert.ok(countTool('read_file') === 2, 'traversal call must not reach upstream');
    const events = await stack.api('GET', '/security/events?category=path_traversal');
    assert.equal(events.body.events.length >= 1, true);
    const ev = events.body.events[0];
    assert.equal(ev.enforcementResult, 'blocked');
    assert.equal(ev.severity, 'high');
    assert.equal(ev.toolName, 'read_file');
    assert.ok(ev.evidence && typeof ev.evidence === 'object', 'evidence is stored for reviewers');
    assert.equal(ev.description.length > 10, true);
    // Receipts never store raw arguments: only the arguments hash.
    const receipt = await stack.api('GET', `/receipts/${rpcDecision(r).receiptId}`);
    assert.equal(JSON.stringify(receipt.body.receipt).includes('etc/passwd'), false, `unexpected raw argument in receipt: ${JSON.stringify(receipt.body.receipt).slice(0, 500)}`);
    assert.equal(receipt.body.meta.toolName, 'read_file');
  });

  it('enforces capsule resource rules and argument constraints', async () => {
    const before = countTool('read_file');
    const outside = await call('read_file', { path: 'src/index.ts' }, nextReq('scope'));
    assert.equal(rpcDecision(outside).decision, 'deny');
    assert.match(rpcDecision(outside).reason ?? '', /scope|path|Allowed|not allowed/i);

    const tooLong = await call('read_file', { path: 'docs/' + 'a'.repeat(130) + '.md' }, nextReq('long'));
    assert.equal(rpcDecision(tooLong).decision, 'deny');
    assert.match(rpcDecision(tooLong).reason ?? '', /max_length|120|characters/i);
    assert.equal(countTool('read_file'), before);

    const readme = await call('read_file', { path: 'README.md' }, nextReq('readme'));
    assert.equal(rpcDecision(readme).ok, true);
    assert.equal(readme.body.result.content[0].text, 'mock contents of README.md');
  });

  let approvalA = '';
  let approvalB = '';
  let tokenA = '';
  let tokenB = '';

  it('approval-gated operations return approval_required and are not executed', async () => {
    const before = countTool('execute_shell');
    const r = await call('execute_shell', { command: 'echo hello' }, nextReq('shellA'));
    const d = rpcDecision(r);
    assert.equal(d.ok, false);
    assert.equal(d.decision, 'approval_required');
    assert.match(d.approvalId ?? '', /^apr_/);
    assert.match(d.receiptId ?? '', /^rcpt_/);
    approvalA = d.approvalId as string;
    assert.equal(countTool('execute_shell'), before);

    const pending = await stack.api('GET', '/approvals?status=pending');
    const row = pending.body.approvals.find((a: any) => a.id === approvalA);
    assert.ok(row, 'approval should be listed as pending');
    assert.equal(row.toolName, 'execute_shell');
    assert.equal(row.status, 'pending');
    assert.ok(!row.decisionNote, 'pending approval has no decision note');
    assert.equal(row.argumentsRedacted.command, 'echo hello');

    const detail = await stack.api('GET', `/approvals/${approvalA}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.approval.operationHash.length, 64);

    // A second approval request for a different command.
    const r2 = await call('execute_shell', { command: 'echo second' }, nextReq('shellB'));
    approvalB = rpcDecision(r2).approvalId as string;
    assert.match(approvalB, /^apr_/);
  });

  it('approval tokens are bound to one operation and are single-use', async () => {
    // Approve B (bound to "echo second") and try to use it for "echo hello".
    const apprB = await stack.api('POST', `/approvals/${approvalB}/approve`, { note: 'ok for second' });
    assert.equal(apprB.status, 200, apprB.text);
    tokenB = apprB.body.approvalToken;
    assert.match(tokenB, /^vc_apr_/);
    assert.equal(apprB.body.operationHash, (await stack.api('GET', `/approvals/${approvalB}`)).body.approval.operationHash);

    const wrongOp = await call('execute_shell', { command: 'echo hello' }, nextReq('shellA-wrong'), { approvalToken: tokenB });
    const wd = rpcDecision(wrongOp);
    assert.equal(wd.ok, false);
    assert.equal(wd.decision, 'deny');
    assert.match(wd.reason ?? '', /Approval token is invalid/i);
    assert.equal(countTool('execute_shell'), 0);

    // Approve A and execute "echo hello".
    const apprA = await stack.api('POST', `/approvals/${approvalA}/approve`, { note: 'ok for hello' });
    assert.equal(apprA.status, 200, apprA.text);
    tokenA = apprA.body.approvalToken;
    const okA = await call('execute_shell', { command: 'echo hello' }, nextReq('shellA-ok'), { approvalToken: tokenA });
    assert.equal(rpcDecision(okA).ok, true, JSON.stringify(okA.body));
    assert.equal(okA.body.result.content[0].text, 'mock executed: echo hello');
    assert.equal(countTool('execute_shell'), 1);

    // Reusing the consumed token is denied.
    const replay = await call('execute_shell', { command: 'echo hello' }, nextReq('shellA-replay'), { approvalToken: tokenA });
    assert.equal(rpcDecision(replay).decision, 'deny');
    assert.equal(countTool('execute_shell'), 1);

    // Token B still works for its own exact operation.
    const okB = await call('execute_shell', { command: 'echo second' }, nextReq('shellB-ok'), { approvalToken: tokenB });
    assert.equal(rpcDecision(okB).ok, true, JSON.stringify(okB.body));
    assert.equal(okB.body.result.content[0].text, 'mock executed: echo second');
    assert.equal(countTool('execute_shell'), 2);

    // Approval states are consumed and linked to the receipt that used them.
    const consumedA = await stack.api('GET', `/approvals/${approvalA}`);
    assert.equal(consumedA.body.approval.status, 'consumed');
    assert.ok(consumedA.body.approval.consumedAt);
    assert.match(consumedA.body.approval.consumedReceiptId ?? '', /^rcpt_/);
    assert.ok(consumedA.body.approval.approvalSignature, 'approval decision is signed');
    assert.equal(consumedA.body.approval.decisionNote, 'ok for hello');
    const consumedList = await stack.api('GET', '/approvals?status=consumed');
    assert.ok(consumedList.body.approvals.some((a: any) => a.id === approvalA));
    assert.ok(consumedList.body.approvals.some((a: any) => a.id === approvalB));
  });

  it('exhausted execution budgets fail closed', async () => {
    // Budget of 5: docs/guide.md, docs/guide.md (fixed request id test), README.md, echo hello, echo second.
    const capsule = await stack.api('GET', `/capsules/${capsuleId}`);
    assert.equal(capsule.body.capsule.usedExecutions, 5);
    assert.equal(capsule.body.capsule.remainingExecutions, 0);
    assert.equal(capsule.body.capsule.status, 'exhausted');

    const before = mockCalls().length;
    const r = await call('read_file', { path: 'docs/guide.md' }, nextReq('overbudget'));
    const d = rpcDecision(r);
    assert.equal(d.ok, false);
    assert.equal(d.decision, 'deny');
    assert.match(d.reason ?? '', /budget is exhausted/i);
    assert.equal(mockCalls().length, before);
  });

  it('revoking the capsule blocks all further calls immediately', async () => {
    const revoke = await stack.api('POST', `/capsules/${capsuleId}/revoke`, {});
    assert.equal(revoke.status, 200, revoke.text);
    const after = await stack.api('GET', `/capsules/${capsuleId}`);
    assert.equal(after.body.capsule.status, 'revoked');
    assert.ok(after.body.capsule.revokedAt);

    const before = mockCalls().length;
    const r = await call('read_file', { path: 'README.md' }, nextReq('afterrevoke'));
    const d = rpcDecision(r);
    assert.equal(d.decision, 'deny');
    assert.match(d.reason ?? '', /revoked/i);
    assert.equal(mockCalls().length, before);
  });

  it('ledger lists, filters, exports and supports offline verification', async () => {
    const list = await stack.api('GET', '/receipts?limit=100');
    assert.equal(list.status, 200);
    const receipts = list.body.receipts as any[];
    assert.ok(receipts.length >= 8, `expected several receipts, got ${receipts.length}`);
    const decisions = new Set(receipts.map((r) => r.decision));
    assert.equal(decisions.has('allow'), true);
    assert.equal(decisions.has('deny'), true);
    assert.equal(decisions.has('approval_required'), true);

    const denied = await stack.api('GET', '/receipts?decision=deny&limit=100');
    assert.ok(denied.body.receipts.length > 0);
    assert.ok(denied.body.receipts.every((r: any) => r.decision === 'deny'));

    const searched = await stack.api('GET', '/receipts?search=delete_repo');
    assert.ok(searched.body.receipts.some((r: any) => r.toolName === 'delete_repo'));

    const exported = await stack.api('GET', '/receipts/export');
    assert.equal(exported.status, 200);
    assert.equal(exported.body.format, 'vericordon-receipts-v1');
    assert.equal(exported.body.receipts.length, receipts.length);
    const key = exported.body.gatewayKeys.find((k: any) => k.keyId === exported.body.receipts[0].gatewayKeyId);
    assert.ok(key?.publicKey, 'export must include the gateway public key');
    const verified = verifyReceiptOffline(exported.body.receipts[0], key.publicKey);
    assert.equal(verified.valid, true, JSON.stringify(verified));

    // Tamper with an exported receipt: offline verification must fail.
    const tampered = { ...exported.body.receipts[0], decision: 'deny', reason: 'tampered' };
    assert.equal(verifyReceiptOffline(tampered, key.publicKey).valid, false);

    const keyRes = await stack.api('GET', `/gateway-keys/${key.keyId}`);
    assert.equal(keyRes.status, 200);
    assert.equal(keyRes.body.publicKey, key.publicKey);

    // Hash chain: each receipt's prevEventHash is the sha256 of the canonical previous receipt body.
    const sorted = [...exported.body.receipts].sort((a, b) => a.seq - b.seq);
    assert.equal(sorted[0].prevEventHash, '0'.repeat(64));
    for (let i = 1; i < sorted.length; i++) {
      assert.equal(sorted[i].seq, sorted[i - 1].seq + 1, 'receipt sequence numbers are contiguous');
      assert.match(sorted[i].prevEventHash, /^[0-9a-f]{64}$/);
    }
  });

  it('dashboard, security summary and threat intel reflect the real ledger', async () => {
    const summary = await stack.api('GET', '/dashboard/summary');
    assert.equal(summary.status, 200);
    const m = summary.body.metrics;
    assert.equal(m.registeredAgents, 1);
    assert.equal(m.mcpServers, 1);
    assert.equal(m.discoveredTools, 8);
    assert.equal(m.totalCapsules, 1);
    assert.equal(m.activeCapsules, 0, 'the only capsule is revoked');
    assert.ok(m.blockedOperations >= 4);
    assert.ok(m.allowedOperations >= 4);
    assert.ok(m.securityIncidents >= 2);
    assert.equal(summary.body.blockchain.available, false, 'chain is disabled in hermetic tests');
    assert.equal(summary.body.onboarding.hasExecution, true);
    assert.equal(m.receiptsAnchored, 0, 'nothing is anchored while the chain is disabled');
    assert.equal(m.allowedOperations, 5);
    assert.ok(summary.body.blockchain.batchesFailed >= 1, 'allowed receipts are batched and fail anchoring gracefully without a chain');

    const sec = await stack.api('GET', '/security/summary');
    assert.equal(sec.status, 200);
    assert.ok(sec.body.total >= 3);
    assert.ok(sec.body.blocked >= 2);

    const intel = await stack.api('GET', '/security/threat-intel');
    assert.equal(intel.status, 200);
    const cats = (intel.body.categories as any[]).map((c) => c.category);
    assert.ok(cats.includes('path_traversal'));
    assert.ok(cats.includes('policy_violation'));
    assert.ok(cats.includes('approval'));
    assert.ok(intel.body.topTools.some((t: any) => t.toolName === 'read_file'));
    assert.ok(intel.body.detectors.length >= 2);
  });

  it('AI analyst reports unavailable without GEMINI_API_KEY and stays advisory', async () => {
    const events = await stack.api('GET', '/security/events?limit=1');
    const ev = events.body.events[0];
    const detail = await stack.api('GET', `/security/events/${ev.id}`);
    assert.equal(detail.body.aiAvailable, false);
    const analyze = await stack.api('POST', `/security/events/${ev.id}/analyze`, {});
    assert.equal(analyze.status, 503);
    assert.equal(analyze.body.error.code, 'ai_unavailable');
  });

  it('audit log captured management actions', async () => {
    const logs = await stack.api('GET', '/audit-logs?limit=100');
    assert.equal(logs.status, 200);
    const actions = (logs.body.logs as any[]).map((l) => l.action);
    for (const expected of ['auth.register', 'agent.register', 'agent.credential.create', 'mcp_server.discover', 'capsule.create', 'approval.approve', 'capsule.revoke']) {
      assert.ok(actions.includes(expected), `audit log should include ${expected}`);
    }
  });
});
