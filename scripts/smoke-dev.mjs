const API = 'http://127.0.0.1:4000';
const GW = 'http://127.0.0.1:4010';
const ROOT = process.cwd();
let cookie = '';
let csrf = '';

async function api(path, opts = {}) {
  const headers = { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...(csrf && (opts.method ? opts.method !== 'GET' : Boolean(opts.body)) ? { 'x-csrf-token': csrf } : {}), ...(opts.headers || {}) };
  const res = await fetch(API + path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const setCookie = res.headers.getSetCookie?.() || [];
  for (const c of setCookie) if (c.startsWith('vc_session=')) cookie = c.split(';')[0];
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${opts.method || 'POST'} ${path} -> ${res.status} ${text.slice(0, 400)}`);
  return json;
}

async function gw(headers, body) {
  const res = await fetch(GW + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 30; i++) {
  try { const r = await fetch(API + '/health'); if (r.ok) break; } catch {}
  await sleep(500);
}
for (let i = 0; i < 30; i++) {
  try { const r = await fetch(GW + '/health'); if (r.status < 500) break; } catch {}
  await sleep(500);
}
console.log('health api:', await (await fetch(API + '/health')).text());
console.log('health gw:', await (await fetch(GW + '/health')).text());

const reg = await api('/api/v1/auth/register', { body: { email: 'smoke' + Date.now() + '@vericordon.dev', password: 'Sup3rSecretPass!', name: 'Smoke Tester', orgName: 'Smoke Org' } });
csrf = reg.csrfToken;
console.log('registered org', reg.org.id);

const agentRes = await api('/api/v1/agents', { body: { name: 'DocsAgent-01', description: 'Smoke agent' } });
const agent = agentRes.agent;
const credRes = await api(`/api/v1/agents/${agent.id}/credentials`, { body: { label: 'smoke' } });
const agentToken = credRes.token;
console.log('agent', agent.id, 'token prefix', agentToken.slice(0, 10));

const srvRes = await api('/api/v1/mcp-servers', {
  body: {
    name: 'Mock MCP',
    transport: 'stdio',
    command: process.execPath,
    args: [ROOT + '/tests/fixtures/mock-mcp-server.mjs'],
    env: { MOCK_MCP_LOG: ROOT + '/data/smoke/mcp.log' },
  },
});
const server = srvRes.server;
console.log('server', server.id);
console.log('test:', JSON.stringify(await api(`/api/v1/mcp-servers/${server.id}/test`, { body: {} })).slice(0, 200));
console.log('discover:', JSON.stringify(await api(`/api/v1/mcp-servers/${server.id}/discover`, { body: {} })));
const srvDetail = await api(`/api/v1/mcp-servers/${server.id}`);
console.log('tools:', srvDetail.tools.map((t) => t.name).join(', '));

const capsuleRes = await api('/api/v1/capsules', {
  body: {
    agentId: agent.id,
    title: 'Update documentation',
    description: 'Smoke test capsule',
    maxExecutions: 5,
    expiresInMinutes: 30,
    permissions: [
      { serverId: server.id, toolName: 'read_file', resourceRules: { paths: ['docs/*', 'README.md'] }, argConstraints: [{ path: 'path', op: 'max_length', value: 200 }] },
      { serverId: server.id, toolName: 'list_files', resourceRules: { paths: ['docs/*'] } },
      { serverId: server.id, toolName: 'execute_shell' },
    ],
    forbiddenOperations: [{ serverId: server.id, toolName: 'delete_repo' }],
  },
});
console.log('capsule', capsuleRes.capsule.id, capsuleRes.capsule.status, 'policy', capsuleRes.capsule.policyHash.slice(0, 12));
const capsuleToken = capsuleRes.token;
const baseHeaders = { authorization: `Bearer ${agentToken}`, 'x-vericordon-capsule': capsuleToken, 'x-vericordon-server': server.id };

// initialize
const init = await gw(baseHeaders, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } } });
console.log('initialize:', JSON.stringify(init.json).slice(0, 160));

// tools/list filtered
const tl = await gw(baseHeaders, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
console.log('tools/list filtered:', tl.json.result?.tools?.map((t) => t.name).join(', '));

// allowed read
const allowed = await gw({ ...baseHeaders, 'x-vericordon-request-id': 'req-allowed-0001' }, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'docs/README.md' } } });
console.log('allowed read:', JSON.stringify(allowed.json).slice(0, 200), 'receipt:', allowed.headers.get('x-vericordon-receipt-id'));

// replay same request id
const replay = await gw({ ...baseHeaders, 'x-vericordon-request-id': 'req-allowed-0001' }, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'docs/README.md' } } });
console.log('replay:', JSON.stringify(replay.json).slice(0, 220));

// forbidden tool not in capsule
const forbidden = await gw({ ...baseHeaders, 'x-vericordon-request-id': 'req-forbidden-0001' }, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'delete_repo', arguments: { repo: 'acme/prod' } } });
console.log('forbidden:', JSON.stringify(forbidden.json).slice(0, 260));

// out of scope path
const traversal = await gw({ ...baseHeaders, 'x-vericordon-request-id': 'req-traversal-0001' }, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'docs/../../etc/passwd' } } });
console.log('traversal:', JSON.stringify(traversal.json).slice(0, 300));

// shell → approval required
const shellCall = await gw({ ...baseHeaders, 'x-vericordon-request-id': 'req-shell-0001' }, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'execute_shell', arguments: { command: 'echo hello' } } });
console.log('approval_required:', JSON.stringify(shellCall.json).slice(0, 320));
const approvalId = shellCall.json?.error?.data?.approvalId;
const pending = await api('/api/v1/approvals');
console.log('pending approvals:', pending.approvals.map((a) => `${a.id}:${a.toolName}:${a.status}`).join(', '));
const approved = await api(`/api/v1/approvals/${approvalId}/approve`, { body: { note: 'approved in smoke test' } });
console.log('approved token prefix:', approved.approvalToken.slice(0, 12));

// reuse approval for a DIFFERENT operation → must fail
const wrongOp = await gw({ ...baseHeaders, 'x-vericordon-request-id': 'req-shell-wrong-0001', 'x-vericordon-approval': approved.approvalToken }, { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'execute_shell', arguments: { command: 'echo DIFFERENT' } } });
console.log('approval wrong op:', JSON.stringify(wrongOp.json).slice(0, 240));

// correct retry
const shellRetry = await gw({ ...baseHeaders, 'x-vericordon-request-id': 'req-shell-0002', 'x-vericordon-approval': approved.approvalToken }, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'execute_shell', arguments: { command: 'echo hello' } } });
console.log('approval retry:', JSON.stringify(shellRetry.json).slice(0, 220), 'receipt:', shellRetry.headers.get('x-vericordon-receipt-id'));

// replay approval with new request id
const shellReplay = await gw({ ...baseHeaders, 'x-vericordon-request-id': 'req-shell-0003', 'x-vericordon-approval': approved.approvalToken }, { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'execute_shell', arguments: { command: 'echo hello' } } });
console.log('approval replay:', JSON.stringify(shellReplay.json).slice(0, 200));

// receipts + verify
const receipts = await api('/api/v1/receipts?limit=20');
console.log('receipts:', receipts.receipts.map((r) => `${r.decision}:${r.toolName}`).join(', '));
const allowReceipt = receipts.receipts.find((r) => r.decision === 'allow' && r.toolName === 'read_file');
const rcDetail = await api(`/api/v1/receipts/${allowReceipt.receiptId}`);
const verify = await api('/api/v1/receipts/verify', { body: { receipt: rcDetail.receipt } });
console.log('verify allow receipt:', JSON.stringify(verify.checks), 'valid=', verify.valid);
const tampered = { ...rcDetail.receipt, toolName: 'delete_repo' };
const verifyTampered = await api('/api/v1/receipts/verify', { body: { receipt: tampered } });
console.log('verify tampered:', verifyTampered.valid, verifyTampered.errors.slice(0, 2));


// chain anchoring
let chainOk = null;
for (let i = 0; i < 40; i++) {
  const st = await api('/api/v1/blockchain/status');
  if (st.counts.receiptsAnchored >= 2) { chainOk = st; break; }
  await sleep(500);
}
console.log('chain status:', chainOk ? JSON.stringify({ available: chainOk.available, mode: chainOk.mode, counts: chainOk.counts, contracts: chainOk.contracts }) : 'not anchored yet');
if (chainOk) {
  const verify2 = await api('/api/v1/receipts/verify', { body: { receipt: rcDetail.receipt } });
  console.log('verify after anchor:', JSON.stringify(verify2.checks), 'valid=', verify2.valid, 'batch=', verify2.batch?.status);
  const sync = await api('/api/v1/blockchain/sync', { body: {} });
  console.log('sync:', JSON.stringify(sync));
}

const dash = await api('/api/v1/dashboard/summary');
console.log('dashboard metrics:', JSON.stringify(dash.metrics));
const approvals = await api('/api/v1/approvals?status=all');
console.log('approval statuses:', approvals.approvals.map((a) => a.status).join(', '));
const fs = await import('node:fs');
console.log('MCP upstream log (should NOT contain delete_repo or the wrong-op shell call):');
console.log(fs.readFileSync(ROOT + '/data/smoke/mcp.log', 'utf8').trim());
console.log('SMOKE DONE');
