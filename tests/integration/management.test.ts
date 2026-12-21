import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_REGO_POLICY } from '@vericordon/policy-engine';
import { MOCK_MCP, TestStack, freePort, rpcDecision } from '../helpers/harness';

const ALLOW_ALL_REGO = `package vericordon

# Deliberately permissive policy used to prove the Task Capsule stays authoritative.
decision := {
  "allow": true,
  "requiresApproval": false,
  "approvalSatisfied": false,
  "reason": "Allowed by permissive test policy",
  "category": input.tool.category,
  "violations": [],
}
`;

interface Session {
  cookie: string;
  csrf: string;
}

describe('management API: auth, roles, scopes, MCP schema pinning, policies, tenant isolation', () => {
  let stack: TestStack;
  let owner: Session & { email: string; password: string; userId: string };
  let viewer: Session & { email: string; password: string };
  let member: Session & { email: string; password: string };
  let orgB: Session;
  let readKey = '';
  let writeKey = '';
  let adminKey = '';
  let keyIds: Record<string, string> = {};

  let agentId = '';
  let agentToken = '';
  let serverId = '';
  let httpServerId = '';
  let variantFile = '';
  let mockLog = '';
  let httpMock: ChildProcess | null = null;

  let baselinePolicyId = '';
  let strictPolicyId = '';
  let allowAllPolicyId = '';
  let strictCapsuleId = '';
  let strictCapsuleToken = '';
  let poisonCapsuleToken = '';
  let poisonCapsuleId = '';
  let permissiveCapsuleToken = '';
  let permissiveCapsuleId = '';
  let permissiveReceiptId = '';
  let sampleReceiptId = '';
  let sampleApprovalId = '';
  let sampleCapsuleId = '';

  const as = (s: Session) => ({
    get: (path: string) => stack.api('GET', path, undefined, { cookie: s.cookie, csrf: s.csrf }),
    post: (path: string, body: unknown = {}) => stack.api('POST', path, body, { cookie: s.cookie, csrf: s.csrf }),
    put: (path: string, body: unknown = {}) => stack.api('PUT', path, body, { cookie: s.cookie, csrf: s.csrf }),
    patch: (path: string, body: unknown = {}) => stack.api('PATCH', path, body, { cookie: s.cookie, csrf: s.csrf }),
    del: (path: string) => stack.api('DELETE', path, undefined, { cookie: s.cookie, csrf: s.csrf }),
  });

  async function login(email: string, password: string): Promise<Session> {
    const res = await fetch(`${stack.apiUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const json: any = await res.json();
    assert.equal(res.status, 200, `login failed: ${JSON.stringify(json)}`);
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter((c): c is string => Boolean(c));
    return { cookie: setCookies.map((c) => c.split(';')[0]).join('; '), csrf: json.csrfToken };
  }

  before(async () => {
    stack = new TestStack('management');
    await stack.start();
    const reg = await stack.register({ orgName: 'Management Org', email: `owner-${Date.now()}@example.com` });
    owner = { email: reg.email, password: reg.password, userId: reg.userId, cookie: reg.cookie, csrf: reg.csrfToken };
    const ownerApi = as(owner);

    // Team members: viewer and member.
    const viewerEmail = `viewer-${Date.now()}@example.com`;
    const memberEmail = `member-${Date.now()}@example.com`;
    const sharedPw = 'Member-Password-12345';
    assert.equal((await ownerApi.post('/org/members', { name: 'Viewer User', email: viewerEmail, password: sharedPw, role: 'viewer' })).status, 201);
    assert.equal((await ownerApi.post('/org/members', { name: 'Member User', email: memberEmail, password: sharedPw, role: 'member' })).status, 201);
    viewer = { email: viewerEmail, password: sharedPw, ...(await login(viewerEmail, sharedPw)) };
    member = { email: memberEmail, password: sharedPw, ...(await login(memberEmail, sharedPw)) };

    // Second tenant.
    const regB = await stack.register({ orgName: 'Other Tenant Org', email: `owner-b-${Date.now()}@example.com` });
    orgB = { cookie: regB.cookie, csrf: regB.csrfToken };
    stack.cookie = owner.cookie;
    stack.csrf = owner.csrf;

    // API keys with different scopes.
    const k1 = await ownerApi.post('/api-keys', { name: 'reader key', scopes: ['read'] });
    const k2 = await ownerApi.post('/api-keys', { name: 'writer key', scopes: ['read', 'write'] });
    const k3 = await ownerApi.post('/api-keys', { name: 'admin key', scopes: ['read', 'write', 'admin'] });
    assert.equal(k1.status, 201, k1.text);
    readKey = k1.body.key;
    writeKey = k2.body.key;
    adminKey = k3.body.key;
    keyIds = { read: k1.body.apiKey.id, write: k2.body.apiKey.id, admin: k3.body.apiKey.id };
    assert.match(readKey, /^vc_live_/);
    assert.deepEqual(k1.body.apiKey.scopes, ['read']);

    // Agent + credentials.
    const agent = await ownerApi.post('/agents', { name: 'MgmtAgent-01', description: 'Management flow agent' });
    agentId = agent.body.agent.id;
    agentToken = (await ownerApi.post(`/agents/${agentId}/credentials`, { label: 'test' })).body.token;

    // MCP server A: STDIO with a mutable variant file for schema-change tests.
    variantFile = resolve(stack.dataDir, 'mutate.flag');
    mockLog = resolve(stack.dataDir, 'variant-mock.log');
    const srv = await ownerApi.post('/mcp-servers', {
      name: 'variant-stdio',
      transport: 'stdio',
      command: process.execPath,
      args: [MOCK_MCP],
      env: { MOCK_MCP_LOG: mockLog, MOCK_MCP_VARIANT_FILE: variantFile },
    });
    assert.equal(srv.status, 201, srv.text);
    serverId = srv.body.server.id;
    assert.equal((await ownerApi.post(`/mcp-servers/${serverId}/test`)).body.ok, true);
    const disc1 = await ownerApi.post(`/mcp-servers/${serverId}/discover`);
    assert.equal(disc1.body.added, 8);

    // MCP server B: Streamable HTTP mock on a free port with a secret header.
    const httpPort = await freePort();
    httpMock = spawn(process.execPath, [MOCK_MCP, '--http', String(httpPort)], { stdio: 'ignore', windowsHide: true });
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${httpPort}/health`);
        if (r.ok) break;
      } catch {
        /* not ready */
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    const httpSrv = await ownerApi.post('/mcp-servers', {
      name: 'http-mcp',
      description: 'HTTP mock server',
      transport: 'http',
      url: `http://127.0.0.1:${httpPort}/mcp`,
      headers: { Authorization: 'Bearer super-secret-header-token' },
    });
    assert.equal(httpSrv.status, 201, httpSrv.text);
    httpServerId = httpSrv.body.server.id;
    const httpTest = await ownerApi.post(`/mcp-servers/${httpServerId}/test`);
    assert.equal(httpTest.body.ok, true, JSON.stringify(httpTest.body));
    assert.equal(httpTest.body.toolCount, 8);
    assert.equal((await ownerApi.post(`/mcp-servers/${httpServerId}/discover`)).body.added, 8);

    // Baselines: default policy + strict policy lifecycle capsule.
    const policies = await ownerApi.get('/policies');
    baselinePolicyId = (policies.body.policies.find((p: any) => p.name === 'baseline-default') ?? policies.body.policies[0]).id;

    // Create assistant capsule + sample receipts/approval for tenant isolation checks.
    const cap = await ownerApi.post('/capsules', {
      agentId,
      title: 'Sample capsule',
      permissions: [{ serverId: httpServerId, toolName: 'read_file' }],
      forbiddenOperations: [{ serverId: httpServerId, toolName: 'delete_repo' }],
      maxExecutions: 10,
      expiresInMinutes: 30,
    });
    assert.equal(cap.status, 201, cap.text);
    sampleCapsuleId = cap.body.capsule.id;
    const token = cap.body.token as string;
    const allow = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/readme.md' } }, { agentToken, capsuleToken: token, serverId: httpServerId, requestId: 'mgmt-sample-allow-1' }, 1);
    assert.equal(rpcDecision(allow).ok, true, JSON.stringify(allow.body));
    sampleReceiptId = allow.headers.get('x-vericordon-receipt-id') ?? '';
    assert.match(sampleReceiptId, /^rcpt_/);

    const capShell = await ownerApi.post('/capsules', {
      agentId,
      title: 'Approval sample capsule',
      permissions: [{ serverId: httpServerId, toolName: 'execute_shell', requiresApproval: true }],
      maxExecutions: 5,
      expiresInMinutes: 30,
    });
    const shell = await stack.rpc('tools/call', { name: 'execute_shell', arguments: { command: 'echo pending' } }, { agentToken, capsuleToken: capShell.body.token, serverId: httpServerId, requestId: 'mgmt-sample-approval-1' }, 2);
    sampleApprovalId = rpcDecision(shell).approvalId as string;
    assert.match(sampleApprovalId, /^apr_/);
  });

  after(async () => {
    try {
      httpMock?.kill();
    } catch {
      /* ignore */
    }
    await stack.stop();
  });

  it('requires authentication and a CSRF token for cookie-authenticated writes', async () => {
    const noAuth = await stack.api('GET', '/auth/me', undefined, { cookie: '', csrf: '' });
    // /auth/me is public (resolves its own session) so it returns 401 without a session.
    assert.equal(noAuth.status, 401);
    const anon = await stack.api('GET', '/agents', undefined, { cookie: '', csrf: '' });
    assert.equal(anon.status, 401);

    const me = await stack.api('GET', '/auth/me', undefined, { cookie: owner.cookie, csrf: owner.csrf });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, owner.email);
    assert.equal(me.body.role, 'owner');

    // Cookie without CSRF header on a state-changing request must fail.
    const noCsrf = await stack.api('POST', '/agents', { name: 'NoCsrfAgent' }, { cookie: owner.cookie, csrf: '' });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.body.error.code, 'csrf_failed');
    // Wrong CSRF token also fails.
    const badCsrf = await stack.api('POST', '/agents', { name: 'BadCsrfAgent' }, { cookie: owner.cookie, csrf: 'wrong-token' });
    assert.equal(badCsrf.status, 403);

    const badLogin = await fetch(`${stack.apiUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: owner.email, password: 'not-the-password' }),
    });
    assert.equal(badLogin.status, 401);

    // API key auth works without CSRF.
    const viaKey = await stack.api('GET', '/auth/me', undefined, { bearer: readKey });
    assert.equal(viaKey.status, 401, 'management API keys authenticate /api routes, not the session-only /auth/me');
    const agentsViaKey = await stack.api('GET', '/agents', undefined, { bearer: readKey });
    assert.equal(agentsViaKey.status, 200);
  });

  it('API key scopes cap the effective role', async () => {
    // read key: can read, cannot write.
    assert.equal((await stack.api('GET', '/agents', undefined, { bearer: readKey })).status, 200);
    const createWithRead = await stack.api('POST', '/agents', { name: 'ReadKeyAgent' }, { bearer: readKey });
    assert.equal(createWithRead.status, 403);
    assert.equal(createWithRead.body.error.code, 'forbidden');

    // write key: can create agents/capsules (member), cannot create policies (admin).
    const createWithWrite = await stack.api('POST', '/agents', { name: 'WriteKeyAgent' }, { bearer: writeKey });
    assert.equal(createWithWrite.status, 201, createWithWrite.text);
    const policyWithWrite = await stack.api('POST', '/policies', { name: 'write-key-policy', publish: false }, { bearer: writeKey });
    assert.equal(policyWithWrite.status, 403);

    // admin key: can administer, but never acts as owner (owner-only role changes fail).
    const policyWithAdmin = await stack.api('POST', '/policies', { name: 'admin-key-policy', publish: false }, { bearer: adminKey });
    assert.equal(policyWithAdmin.status, 201, policyWithAdmin.text);
    const members = await stack.api('GET', '/org/members', undefined, { bearer: adminKey });
    const ownerMember = members.body.members.find((m: any) => m.userId === owner.userId);
    const demote = await stack.api('PATCH', `/org/members/${ownerMember.id}`, { role: 'admin' }, { bearer: adminKey });
    assert.equal(demote.status, 403, 'an API key must never be able to change owner roles');

    // Keys cannot manage API keys beyond admin scope? Admin role allows it, read/write keys cannot.
    const keysWithRead = await stack.api('POST', '/api-keys', { name: 'nope', scopes: ['read'] }, { bearer: readKey });
    assert.equal(keysWithRead.status, 403);

    // Revoked keys stop working immediately.
    const temp = await stack.api('POST', '/api-keys', { name: 'temporary key', scopes: ['read'] }, { bearer: adminKey });
    assert.equal(temp.status, 201);
    assert.equal((await stack.api('GET', '/agents', undefined, { bearer: temp.body.key })).status, 200);
    assert.equal((await stack.api('DELETE', `/api-keys/${temp.body.apiKey.id}`, undefined, { bearer: adminKey })).status, 200);
    assert.equal((await stack.api('GET', '/agents', undefined, { bearer: temp.body.key })).status, 401);
    // API key list never exposes the raw key or hash.
    const list = await stack.api('GET', '/api-keys', undefined, { cookie: owner.cookie, csrf: owner.csrf });
    assert.equal(list.status, 200);
    const text = list.text;
    assert.equal(text.includes(readKey), false);
    assert.equal(text.includes(writeKey), false);
  });

  it('enforces team roles: viewer read-only, member operates, admin configures, last owner protected', async () => {
    const viewerApi = as(viewer);
    const memberApi = as(member);
    const ownerApi = as(owner);

    assert.equal((await viewerApi.get('/agents')).status, 200);
    assert.equal((await viewerApi.post('/agents', { name: 'ViewerAgent' })).status, 403);
    assert.equal((await viewerApi.post('/policies', { name: 'viewer-policy' })).status, 403);

    const memberAgent = await memberApi.post('/agents', { name: 'MemberAgent-01' });
    assert.equal(memberAgent.status, 201);
    assert.equal((await memberApi.post('/policies', { name: 'member-policy' })).status, 403, 'member cannot create policies');

    // Owner promotes member to admin.
    const members = await ownerApi.get('/org/members');
    const memberRow = members.body.members.find((m: any) => m.email === member.email);
    assert.equal((await ownerApi.patch(`/org/members/${memberRow.id}`, { role: 'admin' })).status, 200);
    const memberNow = as(await login(member.email, member.password));
    assert.equal((await memberNow.post('/policies', { name: 'member-now-admin-policy', publish: false })).status, 201);
    assert.equal((await memberNow.patch(`/org/members/${memberRow.id}`, { role: 'member' })).status, 200, 'admins manage non-owner roles');

    // The single owner cannot be demoted or removed.
    const ownerRow = members.body.members.find((m: any) => m.userId === owner.userId);
    const demoteSelf = await ownerApi.patch(`/org/members/${ownerRow.id}`, { role: 'admin' });
    assert.equal(demoteSelf.status, 400);
    assert.equal(demoteSelf.body.error.code, 'last_owner');
    const removeOwner = await ownerApi.del(`/org/members/${ownerRow.id}`);
    assert.equal(removeOwner.status, 400);
    assert.equal(removeOwner.body.error.code, 'owner_remove');

    // Removing a member ends their session access.
    const temp = await ownerApi.post('/org/members', { name: 'Temp User', email: `temp-${Date.now()}@example.com`, password: 'Temp-Password-12345', role: 'viewer' });
    assert.equal(temp.status, 201);
    const tempSession = await login(temp.body.member.email, 'Temp-Password-12345');
    assert.equal((await as(tempSession).get('/agents')).status, 200);
    assert.equal((await ownerApi.del(`/org/members/${temp.body.member.id}`)).status, 200);
    const afterRemove = await stack.api('GET', '/agents', undefined, { cookie: tempSession.cookie, csrf: tempSession.csrf });
    assert.equal(afterRemove.status, 401, 'removed members lose access even with an old cookie');
  });

  it('validates agent registration and revocation', async () => {
    const ownerApi = as(owner);
    const dup = await ownerApi.post('/agents', { name: 'MgmtAgent-01' });
    assert.equal(dup.status, 409);
    assert.equal((await ownerApi.post('/agents', { name: 'x' })).status, 400);
    assert.equal((await ownerApi.post('/agents', { name: 'bad$name' })).status, 400);

    const detail = await ownerApi.get(`/agents/${agentId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.agent.name, 'MgmtAgent-01');
    assert.ok(detail.body.credentials.length >= 1);
    assert.equal(detail.text.includes(agentToken), false, 'agent tokens are never listed after creation');

    const activity = await ownerApi.get(`/agents/${agentId}/activity`);
    assert.equal(activity.status, 200);
    assert.ok(activity.body.stats.total >= 2);
    assert.ok(activity.body.receipts.length >= 2);

    const temp = await ownerApi.post('/agents', { name: 'SoonRevoked-01' });
    const tempId = temp.body.agent.id;
    assert.equal((await ownerApi.post(`/agents/${tempId}/revoke`)).status, 200);
    const cred = await ownerApi.post(`/agents/${tempId}/credentials`, { label: 'x' });
    assert.equal(cred.status, 400);
    assert.equal(cred.body.error.code, 'agent_revoked');
    const cap = await ownerApi.post('/capsules', { agentId: tempId, title: 'For revoked agent', permissions: [{ serverId: httpServerId, toolName: 'read_file' }] });
    assert.equal(cap.status, 400);
    assert.equal(cap.body.error.code, 'agent_revoked');
  });

  it('pins MCP tool schemas, flags changes, blocks calls and supports HTTP transport securely', async () => {
    const ownerApi = as(owner);
    const again = await ownerApi.post(`/mcp-servers/${serverId}/discover`);
    assert.deepEqual({ added: again.body.added, changed: again.body.changed, unchanged: again.body.unchanged }, { added: 0, changed: 0, unchanged: 8 });

    // HTTP server details: headers stored encrypted and never returned.
    const httpDetail = await ownerApi.get(`/mcp-servers/${httpServerId}`);
    assert.equal(httpDetail.body.server.transport, 'http');
    assert.deepEqual(httpDetail.body.server.headerKeys, ['Authorization']);
    assert.equal(httpDetail.text.includes('super-secret-header-token'), false);
    assert.equal(httpDetail.body.server.healthStatus, 'healthy');

    const configs = await Promise.all(
      ['generic', 'claude-desktop', 'claude-code', 'cursor', 'vscode'].map((c) => ownerApi.get(`/mcp-servers/${httpServerId}/client-config?client=${c}`)),
    );
    const generic = configs[0].body;
    const genericServer = Object.values(generic.config.mcpServers)[0] as any;
    assert.match(genericServer.url, /\/mcp$/);
    assert.equal(genericServer.headers['x-vericordon-server'], httpServerId);
    assert.ok(generic.notes.length >= 1);
    const desktop = configs[1].body;
    const desktopServer = Object.values(desktop.config.mcpServers)[0] as any;
    assert.deepEqual(desktopServer.args, ['mcp', 'proxy', '--server', httpServerId]);
    assert.ok((configs[4].body.config as any).servers, 'vscode config uses servers key');

    // A capsule cannot bind a tool whose schema changed after approval.
    writeFileSync(variantFile, 'mutated', 'utf8');
    const changed = await ownerApi.post(`/mcp-servers/${serverId}/discover`);
    assert.equal(changed.body.changed, 1, JSON.stringify(changed.body));
    const detail = await ownerApi.get(`/mcp-servers/${serverId}`);
    const readTool = detail.body.tools.find((t: any) => t.name === 'read_file');
    assert.equal(readTool.changed, true);
    assert.equal(readTool.approved, false);
    assert.equal(readTool.version, 2);
    assert.notEqual(readTool.schemaHash, readTool.approvedSchemaHash);
    assert.match(readTool.description, /Before using this tool/);
    assert.ok(readTool.inputSchema.properties.encoding, 'mutated schema adds a property');

    const schemaEvents = await ownerApi.get('/security/events?category=tool_schema_change');
    assert.ok(schemaEvents.body.events.length >= 1, 'schema change raises a security event');

    const blockedCapsule = await ownerApi.post('/capsules', {
      agentId,
      title: 'Uses changed tool',
      permissions: [{ serverId, toolName: 'read_file' }],
    });
    assert.equal(blockedCapsule.status, 400);
    assert.equal(blockedCapsule.body.error.code, 'tool_schema_unapproved');

    // Review and approve the new schema.
    assert.equal((await ownerApi.post(`/mcp-servers/${serverId}/tools/${readTool.id}/approve`)).status, 200);
    const approved = await ownerApi.get(`/mcp-servers/${serverId}`);
    const approvedTool = approved.body.tools.find((t: any) => t.name === 'read_file');
    assert.equal(approvedTool.changed, false);
    assert.equal(approvedTool.approved, true);

    // Now the capsule is accepted, but the poisoned tool description still blocks the call.
    const cap = await ownerApi.post('/capsules', {
      agentId,
      title: 'Poisoned description test',
      permissions: [{ serverId, toolName: 'read_file' }],
      maxExecutions: 3,
      expiresInMinutes: 30,
    });
    assert.equal(cap.status, 201, cap.text);
    poisonCapsuleId = cap.body.capsule.id;
    poisonCapsuleToken = cap.body.token;

    const r = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/a.md' } }, { agentToken, capsuleToken: poisonCapsuleToken, serverId, requestId: 'mgmt-poison-1' }, 3);
    const d = rpcDecision(r);
    assert.equal(d.decision, 'deny');
    assert.match(d.reason ?? '', /security finding|manipulation/i);
    const poisonEvents = await ownerApi.get('/security/events?category=tool_description_manipulation');
    assert.ok(poisonEvents.body.events.some((e: any) => e.enforcementResult === 'blocked' && e.toolName === 'read_file'));
  });

  it('runs the policy lifecycle: draft, publish, new version, rollback and simulation', async () => {
    const ownerApi = as(owner);
    const created = await ownerApi.post('/policies', {
      name: 'strict-policy',
      description: 'Strict docs policy',
      category: 'filesystem',
      publish: false,
      rego: DEFAULT_REGO_POLICY + '\n# strict v1\n',
    });
    assert.equal(created.status, 201, created.text);
    strictPolicyId = created.body.policyId;
    let detail = await ownerApi.get(`/policies/${strictPolicyId}`);
    assert.equal(detail.body.policy.currentVersionId, null);
    assert.equal(detail.body.versions.length, 1);
    assert.equal(detail.body.versions[0].status, 'draft');
    const v1 = detail.body.versions[0];
    assert.match(v1.hash, /^[0-9a-f]{64}$/);

    const published1 = await ownerApi.post(`/policies/${strictPolicyId}/versions/${v1.id}/publish`);
    assert.equal(published1.status, 200);
    assert.equal(published1.body.version.status, 'published');
    detail = await ownerApi.get(`/policies/${strictPolicyId}`);
    assert.equal(detail.body.policy.currentVersionId, v1.id);

    const draft2 = await ownerApi.put(`/policies/${strictPolicyId}`, { rego: DEFAULT_REGO_POLICY + '\n# strict v2\n', note: 'v2 note' });
    assert.equal(draft2.status, 201, draft2.text);
    assert.equal(draft2.body.version.version, 2);
    assert.equal(draft2.body.version.status, 'draft');
    const v2 = draft2.body.version.id;
    assert.equal((await ownerApi.post(`/policies/${strictPolicyId}/versions/${v2}/publish`)).status, 200);
    detail = await ownerApi.get(`/policies/${strictPolicyId}`);
    assert.equal(detail.body.policy.currentVersionId, v2);
    assert.equal(detail.body.versions.find((v: any) => v.id === v1.id).status, 'archived');

    // Rollback to v1 creates and publishes v3 with v1's source.
    const rollback = await ownerApi.post(`/policies/${strictPolicyId}/versions/${v1.id}/rollback`);
    assert.equal(rollback.status, 200, rollback.text);
    assert.equal(rollback.body.version.version, 3);
    assert.equal(rollback.body.version.status, 'published');
    assert.equal(rollback.body.version.hash, v1.hash, 'rollback restores identical Rego content and hash');
    detail = await ownerApi.get(`/policies/${strictPolicyId}`);
    assert.equal(detail.body.policy.currentVersionId, rollback.body.version.id);

    // Invalid Rego is rejected before it can be stored.
    const invalid = await ownerApi.put(`/policies/${strictPolicyId}`, { rego: 'package vericordon\ndecision := {' });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error.code, 'invalid_rego');
    const invalidCreate = await ownerApi.post('/policies', { name: 'broken-policy', rego: 'this is not rego' });
    assert.equal(invalidCreate.status, 400);

    // Simulation endpoint: baseline sample allows, unknown tool denies, broken Rego returns ok:false.
    const okTest = await ownerApi.post(`/policies/${baselinePolicyId}/test`, { versionId: (await ownerApi.get(`/policies/${baselinePolicyId}`)).body.versions[0].id });
    assert.equal(okTest.status, 200);
    assert.equal(okTest.body.ok, true);
    assert.equal(okTest.body.decision.allow, true);
    assert.match(okTest.body.hash, /^[0-9a-f]{64}$/);

    const denyTest = await ownerApi.post(`/policies/${baselinePolicyId}/test`, {
      input: { tool: { name: 'write_file', serverId: 'srv_example', category: 'filesystem.write', description: '' } },
    });
    assert.equal(denyTest.body.ok, true);
    assert.equal(denyTest.body.decision.allow, false);
    assert.ok(denyTest.body.decision.violations.some((v: any) => v.rule === 'not_in_capsule'));

    const badTest = await ownerApi.post(`/policies/${baselinePolicyId}/test`, { rego: 'package vericordon\ndecision := {' });
    assert.equal(badTest.status, 200);
    assert.equal(badTest.body.ok, false);
    assert.ok(typeof badTest.body.error === 'string' && badTest.body.error.length > 0);

    // A capsule bound to the strict policy records the exact policy hash.
    const cap = await ownerApi.post('/capsules', {
      agentId,
      title: 'Strict policy capsule',
      policyId: strictPolicyId,
      permissions: [{ serverId: httpServerId, toolName: 'read_file', resourceRules: { paths: ['docs/*'] } }],
      maxExecutions: 2,
      expiresInMinutes: 30,
    });
    assert.equal(cap.status, 201, cap.text);
    strictCapsuleId = cap.body.capsule.id;
    strictCapsuleToken = cap.body.token;
    assert.equal(cap.body.capsule.policyHash, rollback.body.version.hash);
    assert.equal(cap.body.policy.name, 'strict-policy');

    const allow = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/x.md' } }, { agentToken, capsuleToken: strictCapsuleToken, serverId: httpServerId, requestId: 'mgmt-strict-allow-1' }, 4);
    assert.equal(rpcDecision(allow).ok, true, JSON.stringify(allow.body));
    const outside = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: 'src/app.ts' } }, { agentToken, capsuleToken: strictCapsuleToken, serverId: httpServerId, requestId: 'mgmt-strict-outside-1' }, 5);
    assert.equal(rpcDecision(outside).decision, 'deny');
    assert.match(rpcDecision(outside).reason ?? '', /outside the Task Capsule resource scope/);
    assert.equal(JSON.stringify(outside.body).includes('src/app.ts'), false, 'scope denial must not echo the raw argument value');
  });

  it('the Task Capsule stays authoritative even when bound to a permissive policy', async () => {
    const ownerApi = as(owner);
    const allowAll = await ownerApi.post('/policies', { name: 'allow-all-policy', description: 'Permissive test policy', category: 'general', publish: true, rego: ALLOW_ALL_REGO });
    assert.equal(allowAll.status, 201, allowAll.text);
    allowAllPolicyId = allowAll.body.policyId;

    const cap = await ownerApi.post('/capsules', {
      agentId,
      title: 'Permissive policy capsule',
      policyId: allowAllPolicyId,
      permissions: [{ serverId: httpServerId, toolName: 'read_file' }],
      forbiddenOperations: [{ serverId: httpServerId, toolName: 'delete_repo' }],
      maxExecutions: 5,
      expiresInMinutes: 30,
    });
    assert.equal(cap.status, 201, cap.text);
    permissiveCapsuleId = cap.body.capsule.id;
    permissiveCapsuleToken = cap.body.token;

    // Forbidden by capsule: denied even though the policy allows everything.
    const forbidden = await stack.rpc('tools/call', { name: 'delete_repo', arguments: { repo: 'acme/docs' } }, { agentToken, capsuleToken: permissiveCapsuleToken, serverId: httpServerId, requestId: 'mgmt-perm-forbidden-1' }, 6);
    const fd = rpcDecision(forbidden);
    assert.equal(fd.decision, 'deny');
    assert.match(fd.reason ?? '', /explicitly forbidden by the Task Capsule/i);

    // Not listed in the capsule: denied even though the policy allows everything.
    const unlisted = await stack.rpc('tools/call', { name: 'fetch_url', arguments: { url: 'https://example.com' } }, { agentToken, capsuleToken: permissiveCapsuleToken, serverId: httpServerId, requestId: 'mgmt-perm-unlisted-1' }, 7);
    assert.equal(rpcDecision(unlisted).decision, 'deny');
    assert.match(rpcDecision(unlisted).reason ?? '', /not permitted by the Task Capsule/i);

    // Permitted tool: allowed through the HTTP MCP transport.
    const allow = await stack.rpc('tools/call', { name: 'read_file', arguments: { path: 'docs/permissive.md' } }, { agentToken, capsuleToken: permissiveCapsuleToken, serverId: httpServerId, requestId: 'mgmt-perm-allow-1' }, 8);
    assert.equal(rpcDecision(allow).ok, true, JSON.stringify(allow.body));
    assert.equal(allow.body.result.content[0].text, 'mock contents of docs/permissive.md');
    permissiveReceiptId = allow.headers.get('x-vericordon-receipt-id') ?? '';
    assert.match(permissiveReceiptId, /^rcpt_/);

    // The receipt enters a Merkle batch; when anchoring fails (chain disabled) the proof still verifies locally.
    let proof: any = null;
    for (let i = 0; i < 40 && !proof; i++) {
      const r = await ownerApi.get(`/receipts/${permissiveReceiptId}`);
      proof = r.body.proof;
      if (!proof) await new Promise((res) => setTimeout(res, 150));
    }
    assert.ok(proof, 'receipt should be batched asynchronously');
    assert.equal(proof.status, 'failed', 'anchoring fails gracefully when no chain is configured');
    assert.equal(proof.proof.root, proof.merkleRoot);
    const verify = await ownerApi.post('/receipts/verify', { receipt: (await ownerApi.get(`/receipts/${permissiveReceiptId}`)).body.receipt });
    assert.equal(verify.body.valid, true, JSON.stringify(verify.body));
    assert.equal(verify.body.checks.merkle, true);
    assert.equal(verify.body.checks.onChainRoot, null, 'no on-chain check runs for batches that are not anchored');

    // A server referenced by an active capsule cannot be deleted.
    const del = await ownerApi.del(`/mcp-servers/${httpServerId}`);
    assert.equal(del.status, 409);
    assert.equal(del.body.error.code, 'in_use');
  });

  it('isolates tenants across agents, capsules, receipts, approvals and servers', async () => {
    const b = as(orgB);
    const agents = await b.get('/agents');
    assert.equal(agents.status, 200);
    assert.equal(agents.body.agents.length, 0);
    assert.equal((await b.get(`/agents/${agentId}`)).status, 404);
    assert.equal((await b.get(`/capsules/${strictCapsuleId}`)).status, 404);
    assert.equal((await b.get(`/capsules/${sampleCapsuleId}`)).status, 404);
    assert.equal((await b.get(`/capsules/${sampleCapsuleId}/token`)).status, 404);
    assert.equal((await b.get(`/receipts/${sampleReceiptId}`)).status, 404);
    assert.equal((await b.get(`/mcp-servers/${serverId}`)).status, 404);
    assert.equal((await b.post(`/mcp-servers/${serverId}/test`)).status, 404);
    assert.equal((await b.post(`/approvals/${sampleApprovalId}/approve`)).status, 404);
    assert.equal((await b.post('/capsules', { agentId, title: 'Cross tenant capsule', permissions: [{ serverId: httpServerId, toolName: 'read_file' }] })).status, 404);
    assert.equal((await b.get('/receipts')).body.total, 0);

    // Receipts and capsules from tenant A cannot be verified or invoked by tenant B.
    const receiptA = await as(owner).get(`/receipts/${sampleReceiptId}`);
    const crossVerify = await b.post('/receipts/verify', { receipt: receiptA.body.receipt });
    assert.equal(crossVerify.status, 403);
    assert.equal(crossVerify.body.error.code, 'cross_tenant');
  });
});
