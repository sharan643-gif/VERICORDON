import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorMessage, getMeta, type MetaInfo } from '../api';
import { useAuth } from '../auth';
import { useLive } from '../live';
import { Icon } from '../components/Icon';
import { Alert, Badge, Button, CopyButton, EmptyState, ErrorAlert, Field, Hash, Loading, Modal, PageHead, fmtDate, timeAgo, useToast } from '../components/ui';

const ROLES = ['owner', 'admin', 'member', 'viewer'];

const ROLE_HELP: Record<string, string> = {
  owner: 'Full control, including owner roles.',
  admin: 'Manage agents, servers, policies, API keys and team members.',
  member: 'Create capsules, approve requests, run policy tests and verify receipts.',
  viewer: 'Read-only access to the dashboard and ledger.',
};

// ---------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------

export function TeamPage() {
  const { auth } = useAuth();
  const { push } = useToast();
  const [members, setMembers] = useState<any[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'member' });
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<any>(null);
  const { version } = useLive();

  const canManage = auth?.role === 'owner' || auth?.role === 'admin';

  const load = useCallback(async () => {
    try {
      const res = await api('/org/members');
      setMembers(res.members);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, version]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setBusy('add');
    try {
      const res = await api('/org/members', { body: form });
      setShowAdd(false);
      setForm({ name: '', email: '', password: '', role: 'member' });
      push({ title: 'Member added', message: `${res.member.name} can now sign in as ${res.member.role}.` });
      await load();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const changeRole = async (m: any, role: string) => {
    if (role === m.role) return;
    setBusy(`role:${m.id}`);
    try {
      await api(`/org/members/${m.id}`, { method: 'PATCH', body: { role } });
      push({ title: 'Role updated', message: `${m.name} is now ${role}.` });
      await load();
    } catch (e) {
      push({ title: 'Role change failed', message: errorMessage(e), tone: 'error' });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!removeTarget) return;
    setBusy('remove');
    try {
      await api(`/org/members/${removeTarget.id}`, { method: 'DELETE' });
      push({ title: 'Member removed', message: `${removeTarget.name} lost access to this organisation.` });
      setRemoveTarget(null);
      await load();
    } catch (e) {
      push({ title: 'Remove failed', message: errorMessage(e), tone: 'error' });
      setRemoveTarget(null);
    } finally {
      setBusy(null);
    }
  };

  const ensurePolicy = async () => {
    setBusy('policy');
    try {
      const res = await api('/org/ensure-baseline-policy', { body: {} });
      push({ title: 'Baseline policy checked', message: res.created ? `Created policy ${res.policyName ?? ''} v1.` : 'A baseline policy already exists.' });
    } catch (e) {
      push({ title: 'Could not ensure baseline policy', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHead
        title="Team"
        sub="People with access to this organisation. Roles follow least privilege: viewers read, members operate, admins configure, owners govern."
        actions={canManage ? <Button icon="plus" variant="primary" onClick={() => setShowAdd(true)}>Add member</Button> : undefined}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}
      {!canManage ? <div className="mb-3"><Alert tone="info">Only owners and admins can change the team. You are signed in as <strong>{auth?.role}</strong>.</Alert></div> : null}

      <div className="card mb-3">
        <div className="table-wrap">
          {!members ? <Loading /> : members.length === 0 ? <EmptyState icon="users" title="No members" text="Add team members to share this organisation." /> : (
            <table className="tbl">
              <thead><tr><th>Member</th><th>Role</th><th>Joined</th><th /></tr></thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div className="row" style={{ gap: 10 }}>
                        <span className="stat-icon accent" style={{ width: 30, height: 30, borderRadius: '50%' }}><Icon name="users" size={13} /></span>
                        <div>
                          <div className="strong">{m.name} {m.userId === auth?.user.id ? <Badge tone="cyan" plain>you</Badge> : null}</div>
                          <div className="sub">{m.email}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      {canManage && m.userId !== auth?.user.id ? (
                        <select className="select" style={{ width: 130 }} value={m.role} disabled={(m.role === 'owner' || false) && auth?.role !== 'owner' || busy === `role:${m.id}`} onChange={(e) => void changeRole(m, e.target.value)} aria-label={`Role for ${m.name}`}>
                          {ROLES.map((r) => <option key={r} value={r} disabled={r === 'owner' && auth?.role !== 'owner'}>{r}</option>)}
                        </select>
                      ) : <Badge tone={m.role === 'owner' ? 'purple' : 'gray'} plain>{m.role}</Badge>}
                      <div className="tiny faint mt-1">{ROLE_HELP[m.role]}</div>
                    </td>
                    <td className="muted nowrap">{fmtDate(m.createdAt)}</td>
                    <td className="right">
                      {canManage && m.role !== 'owner' && m.userId !== auth?.user.id ? <Button size="sm" variant="ghost" icon="trash" onClick={() => setRemoveTarget(m)}>Remove</Button> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {canManage ? (
        <div className="card card-pad row-between wrap" style={{ gap: 10 }}>
          <div>
            <div className="strong small">Baseline policy</div>
            <div className="tiny faint">Every organisation needs a published policy before capsules can be issued. Check that the fail-closed baseline policy exists.</div>
          </div>
          <Button size="sm" icon="shield" loading={busy === 'policy'} onClick={() => void ensurePolicy()}>Ensure baseline policy</Button>
        </div>
      ) : null}

      <Modal open={showAdd} onClose={() => setShowAdd(false)} title="Add team member" footer={<><Button variant="ghost" onClick={() => setShowAdd(false)}>Cancel</Button><Button variant="primary" loading={busy === 'add'} icon="plus" onClick={(e) => void add(e as any)}>Add member</Button></>}>
        <form className="stack" onSubmit={add}>
          {formError ? <Alert tone="error">{formError}</Alert> : null}
          <Field label="Full name" required><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus /></Field>
          <Field label="Email" required><input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></Field>
          <Field label="Initial password" help="At least 10 characters. Share it through a secure channel; the member can change it later." required><input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} minLength={10} required /></Field>
          <Field label="Role" help="Admins can manage everything except owner roles; members can operate capsules, approvals and policies." required>
            <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="viewer">viewer</option>
              <option value="member">member</option>
              <option value="admin">admin</option>
              {auth?.role === 'owner' ? <option value="owner">owner</option> : null}
            </select>
          </Field>
          <Alert tone="info">If the email already belongs to a VeriCordon user, they are added to this organisation without changing their password.</Alert>
        </form>
      </Modal>

      <Modal open={Boolean(removeTarget)} onClose={() => setRemoveTarget(null)} title={`Remove ${removeTarget?.name ?? 'member'}?`} footer={<><Button variant="ghost" onClick={() => setRemoveTarget(null)}>Cancel</Button><Button variant="danger" icon="trash" loading={busy === 'remove'} onClick={() => void remove()}>Remove member</Button></>}>
        <Alert tone="error">Removing {removeTarget?.email} ends their access to this organisation immediately and signs out their sessions here. Their account itself is not deleted.</Alert>
      </Modal>
    </>
  );
}

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

export function ApiKeysPage() {
  const { auth } = useAuth();
  const { push } = useToast();
  const [keys, setKeys] = useState<any[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['read', 'write']);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ key: string; name: string; scopes: string[] } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<any>(null);

  const canManage = auth?.role === 'owner' || auth?.role === 'admin';

  const load = useCallback(async () => {
    try {
      const res = await api('/api-keys');
      setKeys(res.apiKeys);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (scopes.length === 0) {
      setFormError('Select at least one scope.');
      return;
    }
    setBusy('create');
    try {
      const res = await api('/api-keys', { body: { name, scopes } });
      setShowNew(false);
      setName('');
      setScopes(['read', 'write']);
      setSecret({ key: res.key, name: res.apiKey.name, scopes: res.apiKey.scopes });
      await load();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const revoke = async () => {
    if (!revokeTarget) return;
    setBusy('revoke');
    try {
      await api(`/api-keys/${revokeTarget.id}`, { method: 'DELETE' });
      push({ title: 'API key revoked', message: `${revokeTarget.name} can no longer authenticate.` });
      setRevokeTarget(null);
      await load();
    } catch (e) {
      push({ title: 'Revoke failed', message: errorMessage(e), tone: 'error' });
      setRevokeTarget(null);
    } finally {
      setBusy(null);
    }
  };

  const toggleScope = (s: string) => {
    setScopes((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
  };

  return (
    <>
      <PageHead
        title="API keys"
        sub="Long-lived keys for the CLI, SDK and CI automation. A key acts for the organisation with the scopes you grant and never exposes your password or session."
        actions={canManage ? <Button icon="plus" variant="primary" onClick={() => setShowNew(true)}>Create API key</Button> : undefined}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}
      {!canManage ? <div className="mb-3"><Alert tone="info">Only owners and admins can create or revoke API keys. You are signed in as <strong>{auth?.role}</strong>.</Alert></div> : null}

      {!keys ? (
        <Loading />
      ) : keys.length === 0 ? (
        <div className="card"><EmptyState icon="key" title="No API keys" text="Create a scoped key for the CLI or automation." action={canManage ? <Button variant="primary" icon="plus" onClick={() => setShowNew(true)}>Create API key</Button> : undefined} /></div>
      ) : (
        <div className="card table-wrap">
          <table className="tbl">
            <thead><tr><th>Name</th><th>Prefix</th><th>Scopes</th><th>Created</th><th>Last used</th><th>Status</th><th /></tr></thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id}>
                  <td><div className="strong">{k.name}</div><div className="sub mono">{k.id}</div></td>
                  <td><code className="hash">{k.prefix}…</code></td>
                  <td>{k.scopes.map((s: string) => <Badge key={s} tone="gray" plain>{s}</Badge>)}</td>
                  <td className="muted nowrap">{fmtDate(k.createdAt)}</td>
                  <td className="muted nowrap">{timeAgo(k.lastUsedAt)}</td>
                  <td>{k.revokedAt ? <Badge tone="red">revoked</Badge> : <Badge tone="green">active</Badge>}</td>
                  <td className="right">{canManage && !k.revokedAt ? <Button size="sm" variant="ghost" icon="ban" onClick={() => setRevokeTarget(k)}>Revoke</Button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Alert tone="info">
        Use a key with <code>Authorization: Bearer vc_live_…</code> against the API or pass <code>--api-key</code> to the CLI. Scopes limit what the key can do: <code>read</code> for queries, <code>write</code> for operational changes, <code>admin</code> for organisation administration. Keys are stored as hashes; the full key is shown once.
      </Alert>

      <Modal open={showNew} onClose={() => setShowNew(false)} title="Create API key" footer={<><Button variant="ghost" onClick={() => setShowNew(false)}>Cancel</Button><Button variant="primary" loading={busy === 'create'} icon="key" onClick={(e) => void create(e as any)}>Create key</Button></>}>
        <form className="stack" onSubmit={create}>
          {formError ? <Alert tone="error">{formError}</Alert> : null}
          <Field label="Key name" help="2-80 characters, letters, numbers, spaces, . _ -" required>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="ci-pipeline" required autoFocus />
          </Field>
          <div>
            <div className="label mb-2">Scopes</div>
            <div className="stack" style={{ gap: 8 }}>
              {[
                ['read', 'Read agents, capsules, receipts, policies and dashboard data.'],
                ['write', 'Operate: create agents, servers, capsules, approvals, policy tests and anchor runs.'],
                ['admin', 'Administration: organisation settings, team, API keys, policies and retries.'],
              ].map(([s, help]) => (
                <label key={s} className="check" style={{ alignItems: 'flex-start', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, background: 'var(--bg-elev-2)', opacity: s === 'admin' && auth?.role !== 'owner' && auth?.role !== 'admin' ? 0.6 : 1 }}>
                  <input type="checkbox" checked={scopes.includes(s)} onChange={() => toggleScope(s)} style={{ marginTop: 3 }} />
                  <div><div className="strong mono small">{s}</div><div className="tiny faint">{help}</div></div>
                </label>
              ))}
            </div>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(secret)} onClose={() => setSecret(null)} title="API key created" footer={<Button variant="primary" onClick={() => setSecret(null)}>I have stored this key</Button>}>
        {secret ? (
          <div className="stack">
            <Alert tone="warn"><strong>Copy this key now.</strong> It is shown once and stored only as a hash. {secret.name} has scopes: {secret.scopes.join(', ')}.</Alert>
            <div className="code-block">{secret.key}</div>
            <div className="row"><CopyButton value={secret.key} label="Copy API key" size="default" /></div>
            <div className="small muted">Verify it works: <code className="hash">vericordon status --api-key {secret.key.slice(0, 16)}…</code></div>
          </div>
        ) : null}
      </Modal>

      <Modal open={Boolean(revokeTarget)} onClose={() => setRevokeTarget(null)} title={`Revoke ${revokeTarget?.name ?? 'API key'}?`} footer={<><Button variant="ghost" onClick={() => setRevokeTarget(null)}>Cancel</Button><Button variant="danger" icon="ban" loading={busy === 'revoke'} onClick={() => void revoke()}>Revoke key</Button></>}>
        <Alert tone="error">Revocation is immediate and cannot be undone. Any CLI session or automation using this key stops working.</Alert>
      </Modal>
    </>
  );
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function SettingsPage() {
  const { auth, logout } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const [org, setOrg] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [meta, setMeta] = useState<MetaInfo | null>(null);

  const canManage = auth?.role === 'owner' || auth?.role === 'admin';

  const load = useCallback(async () => {
    try {
      const res = await api('/org');
      setOrg(res);
      setName(res.name);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);
  useEffect(() => {
    void load();
    getMeta().then(setMeta).catch(() => undefined);
  }, [load]);

  const saveName = async () => {
    setBusy('name');
    try {
      await api('/org', { method: 'PATCH', body: { name } });
      push({ title: 'Organisation updated', message: 'The new name is visible to all members.' });
      await load();
    } catch (e) {
      push({ title: 'Update failed', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const signOut = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <>
      <PageHead title="Settings" sub="Organisation profile, signing identity, gateway endpoint and your account." />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}
      <div className="split" style={{ alignItems: 'start' }}>
        <div className="stack">
          <div className="card">
            <div className="card-head"><h3>Organisation</h3><Badge tone="gray" plain>you are {auth?.role}</Badge></div>
            <div className="card-body stack">
              {!org ? <Loading /> : (
                <>
                  <Field label="Organisation name">
                    <div className="row wrap">
                      <input className="input grow" value={name} onChange={(e) => setName(e.target.value)} disabled={!canManage} maxLength={120} />
                      <Button variant="primary" loading={busy === 'name'} disabled={!canManage || !name.trim() || name.trim() === org.name} onClick={() => void saveName()}>Save</Button>
                    </div>
                  </Field>
                  <dl className="kv">
                    <dt>Organisation ID</dt><dd><Hash value={org.id} full /></dd>
                    <dt>Slug</dt><dd className="mono small">{org.slug}</dd>
                    <dt>Created</dt><dd>{fmtDate(org.createdAt)}</dd>
                  </dl>
                  {!canManage ? <div className="tiny faint">Only owners and admins can rename the organisation.</div> : null}
                </>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>Organisation signing identity</h3><span className="hint">Ed25519</span></div>
            <div className="card-body stack">
              {org ? (
                <>
                  <div className="small muted">This key signs Task Capsule payloads and approval decisions for the organisation. The gateway verifies signatures against the public key bound into each capsule. Private key material is encrypted at rest (AES-256-GCM) and never leaves the API server.</div>
                  <dl className="kv">
                    <dt>Signing key ID</dt><dd className="mono small">{org.signingKeyId}</dd>
                    <dt>Public key</dt><dd><pre className="code-block" style={{ maxHeight: 120, overflow: 'auto', fontSize: 11.5 }}>{org.signingPublicKey}</pre><CopyButton value={org.signingPublicKey} label="Copy public key" /></dd>
                  </dl>
                </>
              ) : <Loading />}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>Your account</h3></div>
            <div className="card-body stack">
              <dl className="kv">
                <dt>Name</dt><dd>{auth?.user.name}</dd>
                <dt>Email</dt><dd>{auth?.user.email}</dd>
                <dt>Role</dt><dd><Badge tone="purple" plain>{auth?.role}</Badge></dd>
              </dl>
              <div><Button icon="logout" onClick={() => void signOut()}>Sign out</Button></div>
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head"><h3>Gateway endpoint</h3></div>
            <div className="card-body stack">
              <div className="small muted">Agents and MCP clients send JSON-RPC 2.0 to this URL. The gateway authenticates the agent token and Task Capsule token, evaluates policy, and only then forwards the call to the MCP server.</div>
              <div>
                <div className="label mb-1">MCP endpoint</div>
                <div className="row wrap">
                  <code className="code-block grow" style={{ padding: '8px 10px' }}>{(meta?.gatewayUrl ?? 'http://localhost:4010').replace(/\/$/, '')}/mcp</code>
                  <CopyButton value={`${(meta?.gatewayUrl ?? 'http://localhost:4010').replace(/\/$/, '')}/mcp`} label="Copy" />
                </div>
              </div>
              <pre className="code-block" style={{ fontSize: 11.5 }}>{`POST ${(meta?.gatewayUrl ?? 'http://localhost:4010').replace(/\/$/, '')}/mcp
Authorization: Bearer <agent-credential>
x-vericordon-capsule: <signed-capsule-token>
x-vericordon-server: <mcp-server-id>
x-vericordon-request-id: <unique-id>
content-type: application/json

{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"read_file","arguments":{"path":"docs/README.md"}}}`}</pre>
              <div className="tiny faint">Get ready-to-paste client configurations from <Link to="/mcp">MCP integrations → server → client configuration</Link>.</div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>AI analyst</h3></div>
            <div className="card-body stack">
              <div className="row-between"><span className="small muted">Gemini threat-intelligence analyst</span>{meta ? (meta.features.aiAnalyst ? <Badge tone="green">configured</Badge> : <Badge tone="gray">not configured</Badge>) : <span className="faint small">…</span>}</div>
              <div className="tiny faint">Optional. Explains findings on request from the Security events page. It never participates in authorization decisions. Configure <code>GEMINI_API_KEY</code> on the API service to enable it.</div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>Enforcement model</h3></div>
            <div className="card-body stack">
              {[
                ['Default deny', 'No capsule, expired capsule, revoked capsule, exhausted budget, unknown tool or policy error all deny the call.'],
                ['Capsule first', 'The gateway validates the Ed25519 capsule signature, agent binding, scope, argument constraints and resource rules before OPA runs.'],
                ['Deterministic detectors', 'Prompt injection, traversal, destructive tools, SSRF and secret exposure are detected locally and can deny independently of the policy.'],
                ['Human approval', 'Operations gated by the capsule or policy return approval_required. Approval tokens are single-use and bound to the operation hash.'],
                ['Signed receipts', 'Every decision produces a signed receipt; Merkle roots are anchored on-chain asynchronously.'],
              ].map(([t, d]) => (
                <div key={t} className="row small" style={{ gap: 8, alignItems: 'flex-start' }}>
                  <span className="stat-icon accent" style={{ width: 24, height: 24, flex: '0 0 24px' }}><Icon name="shield" size={12} /></span>
                  <div><div className="strong">{t}</div><div className="tiny faint">{d}</div></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// In-app docs
// ---------------------------------------------------------------------------

const QUICK_JSON = `{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "read_file",
    "arguments": { "path": "docs/README.md" }
  }
}`;

const ERROR_JSON = `{
  "jsonrpc": "2.0",
  "id": 1,
  "error": {
    "code": -32003,
    "message": "Operation denied by VeriCordon",
    "data": {
      "decision": "deny",
      "reason": "Tool 'delete_repo' is not permitted by this Task Capsule",
      "receiptId": "rcpt_...",
      "approvalId": null,
      "securityEventIds": ["sec_..."]
    }
  }
}`;

const CLI_BLOCK = `# Authenticate (interactive login stores a session for the API URL)
vericordon register --email you@example.com --name "Your Name" --org "Acme"
vericordon login --email you@example.com
# ...or use a scoped API key from Settings -> API keys
vericordon status --api-key vc_live_...

# Register an agent and get its credential token (shown once)
vericordon agent register --name DocumentationAgent-01
vericordon agent cred create <agentId> --label dev

# Connect an MCP server and discover its tools
vericordon mcp connect --name docs-github --transport stdio --command node --arg ./mock-mcp-server.mjs
vericordon mcp discover <serverId>

# Create and sign a Task Capsule
vericordon capsule create --agent <agentId> --title "Update docs" --tool <serverId>:read_file --max-executions 10 --expires-in 30

# Proxy a STDIO MCP server through VeriCordon (real MCP clients)
vericordon mcp proxy --server <serverId> --agent-token <token> --capsule-token <token>

# Test and validate policies
vericordon policy test <policyId> --rego-file ./policy.rego --input ./sample-input.json
vericordon policy validate <policyId> --rego-file ./policy.rego

# Verify receipts
vericordon receipt verify --remote <receiptId>
vericordon receipt verify --bundle export.json --receipt <receiptId>

vericordon doctor`;

const SDK_BLOCK = `import { VeriCordonGatewayClient, verifyReceiptOffline, createTaskCapsule } from '@vericordon/sdk';

const gateway = new VeriCordonGatewayClient({
  gatewayUrl: 'http://localhost:4010',
  agentToken: process.env.VERICORDON_AGENT_TOKEN!,
  capsuleToken: process.env.VERICORDON_CAPSULE_TOKEN!,
});

const result = await gateway.callTool('read_file', { path: 'docs/README.md' });
// result: { decision: 'allow' | 'deny' | 'approval_required', receiptId?, approvalId?, reason? }
if (result.decision === 'approval_required') {
  // A human approves in the dashboard; retry with the issued token and a new requestId.
}

// Offline receipt verification (no server trust)
const ok = verifyReceiptOffline(receipt, gatewayPublicKey, proof);`;

export function DocsPage() {
  const [meta, setMeta] = useState<MetaInfo | null>(null);
  useEffect(() => {
    getMeta().then(setMeta).catch(() => undefined);
  }, []);
  const gatewayUrl = (meta?.gatewayUrl ?? 'http://localhost:4010').replace(/\/$/, '');
  const apiUrl = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:4000';

  return (
    <>
      <PageHead title="Documentation" sub="Practical reference for operating VeriCordon. Full repository documentation ships in /docs, including architecture, threat model, deployment and API references." />

      <div className="docs-layout">
        <nav className="docs-nav">
          <a href="#quickstart">Quickstart</a>
          <a href="#concepts">Core concepts</a>
          <a href="#gateway">Gateway protocol</a>
          <a href="#approvals">Approvals</a>
          <a href="#policies">Policies (OPA/Rego)</a>
          <a href="#cli">CLI reference</a>
          <a href="#sdk">SDK</a>
          <a href="#verify">Receipt verification</a>
          <a href="#blockchain">Anchoring</a>
          <a href="#limits">Security limits</a>
        </nav>

        <div className="stack">
          <section className="card" id="quickstart">
            <div className="card-head"><h3>Quickstart</h3></div>
            <div className="card-body stack docs">
              <p>Five steps take you from zero to a verified, receipted tool call:</p>
              <ol>
                <li><strong>Register an agent</strong> (Agents → Register agent) and copy its credential token.</li>
                <li><strong>Connect an MCP server</strong> (MCP integrations → Connect server) and run <em>Discover tools</em>. Approve tool schemas if they are new or changed.</li>
                <li><strong>Create a Task Capsule</strong> (Task Capsules → New Task Capsule): choose the agent, tools, scope, budget and expiry. Copy the signed capsule token.</li>
                <li><strong>Call a tool through the gateway</strong> at <code>{gatewayUrl}/mcp</code> with the agent token, capsule token and a unique request ID (see <a href="#gateway">Gateway protocol</a>).</li>
                <li><strong>Verify the receipt</strong> (Audit ledger → click a receipt) or <Link to="/verify">Verify a receipt</Link>. Export the ledger for offline checks with the CLI or SDK.</li>
              </ol>
              <Alert tone="info">Prefer a real MCP client? Use <code>vericordon mcp proxy</code> or the generated client configuration on each MCP server page. The gateway endpoint is <code>{gatewayUrl}/mcp</code>; the API is at <code>{apiUrl}/api/v1</code>.</Alert>
            </div>
          </section>

          <section className="card" id="concepts">
            <div className="card-head"><h3>Core concepts</h3></div>
            <div className="card-body docs">
              <dl className="kv">
                <dt>Agent</dt><dd>An AI actor with credentials. Registration grants no permissions.</dd>
                <dt>MCP server &amp; tools</dt><dd>An upstream MCP server reached only through the gateway, with discovered tools and pinned schema hashes. A changed schema is blocked until a human re-approves it.</dd>
                <dt>Task Capsule</dt><dd>A short-lived, Ed25519-signed permission object for one task: assigned agent, permitted tool list with optional resource rules and argument constraints, explicit forbidden tools, execution budget, expiry date, bound policy version and hash.</dd>
                <dt>Policy</dt><dd>An OPA/Rego policy with immutable published versions. Each capsule binds to one version hash; edits create new drafts that must be tested and published.</dd>
                <dt>Approval</dt><dd>A single-use human decision bound to one operation hash (tool, server, agent, arguments, capsule). The issued token is shown once, expires with the request, and cannot be replayed.</dd>
                <dt>Receipt</dt><dd>An Ed25519-signed record of every mediated call: allow, deny or approval_required. Arguments are redacted; only hashes are stored.</dd>
                <dt>Batch &amp; anchor</dt><dd>Receipts are grouped into a Merkle tree; its root is stored on-chain by the ReceiptAnchor contract.</dd>
              </dl>
            </div>
          </section>

          <section className="card" id="gateway">
            <div className="card-head"><h3>Gateway protocol</h3><span className="hint">JSON-RPC 2.0 over HTTP</span></div>
            <div className="card-body stack docs">
              <p>Send MCP JSON-RPC requests to <code>POST {gatewayUrl}/mcp</code> with these headers. The server id identifies which connected MCP server the call targets; the capsule must permit tools on that server:</p>
              <pre className="code-block">{`Authorization: Bearer <agent credential token>
x-vericordon-capsule: <signed Task Capsule token>
x-vericordon-server: <MCP server id>
x-vericordon-request-id: <unique id per attempt>
content-type: application/json`}</pre>
              <p><strong>Allowed methods:</strong> <code>initialize</code>, <code>tools/list</code> (filtered to tools the capsule permits, with unapproved/changed tools removed), <code>ping</code>, and <code>tools/call</code> (fully enforced). Calls are permitted only after all of these pass: agent credential, capsule signature and binding, expiry, revocation, budget, replay protection, deterministic detectors, capsule scope / argument constraints / resource rules, approval token (if gated), and the bound OPA policy.</p>
              <p><strong>Allowed call example:</strong></p>
              <pre className="code-block">{QUICK_JSON}</pre>
              <p>A denied or approval-gated call returns a JSON-RPC error with HTTP 200 and code <code>-32003</code>:</p>
              <pre className="code-block">{ERROR_JSON}</pre>
              <p>Approval-gated calls include <code>approvalId</code>. Reusing a request ID is rejected as a replay; retry after approval with a <strong>new request ID</strong> and the approval token header. Authentication failures (bad agent token, bad capsule, unknown server) return HTTP 401/403 with the same error shape.</p>
              <p>For STDIO-only MCP clients, run <code>vericordon mcp proxy --server &lt;id&gt; --agent-token &lt;t&gt; --capsule-token &lt;t&gt;</code>, which bridges STDIO to the gateway HTTP endpoint. The gateway itself also supports STDIO upstreams (optionally inside a Docker container with networking disabled) and Streamable HTTP upstreams.</p>
            </div>
          </section>

          <section className="card" id="approvals">
            <div className="card-head"><h3>Approvals</h3></div>
            <div className="card-body docs">
              <p>When a capsule marks a tool <em>Require human approval</em>, or the policy returns <code>requiresApproval</code>, the gateway denies forwarding and creates a pending approval bound to the exact operation hash. A member or admin approves or rejects it on the Approvals page (or with <code>vericordon approval approve &lt;id&gt;</code>).</p>
              <p>On approval the API returns a token <strong>once</strong>. Retry the identical call with a new <code>x-vericordon-request-id</code> and <code>x-vericordon-approval: &lt;token&gt;</code>. The token is single-use: after one successful call it is consumed and any replay is denied. Wrong operation, expired request, revoked capsule or reused token all fail closed.</p>
            </div>
          </section>

          <section className="card" id="policies">
            <div className="card-head"><h3>Policies (OPA/Rego)</h3></div>
            <div className="card-body docs">
              <p>The Policy detail page edits Rego with syntax-checked test runs against a sample input. Saving creates a new draft version; publishing makes it current for new capsules. Existing capsules keep their bound version hash. Rollback creates a new published version from an older source.</p>
              <p>Evaluate against <code>data.vericordon.decision</code>. The result must contain <code>allow</code>, <code>requiresApproval</code>, <code>approvalSatisfied</code>, <code>reason</code>, <code>violations</code>. The policy engine runs the real OPA binary (or an OPA server when configured) and <strong>fails closed</strong> on any error or timeout. The full input/output contract is shown in the Reference tab of each policy.</p>
            </div>
          </section>

          <section className="card" id="cli">
            <div className="card-head"><h3>CLI reference</h3><CopyButton value={CLI_BLOCK} label="Copy all" /></div>
            <div className="card-body docs">
              <pre className="code-block">{CLI_BLOCK}</pre>
              <p>Commands: <code>register</code>, <code>login</code>, <code>logout</code>, <code>whoami</code>, <code>agent register|cred|list|revoke</code>, <code>mcp connect|discover|approve|config|proxy</code>, <code>capsule create|inspect|revoke|token|list</code>, <code>policy test|validate</code>, <code>receipt verify</code>, <code>approval list|approve|reject</code>, <code>status</code>, <code>doctor</code>.</p>
            </div>
          </section>

          <section className="card" id="sdk">
            <div className="card-head"><h3>SDK</h3><CopyButton value={SDK_BLOCK} label="Copy" /></div>
            <div className="card-body docs">
              <pre className="code-block">{SDK_BLOCK}</pre>
              <p>The workspace package <code>packages/sdk</code> also exposes <code>VeriCordonClient</code> for the management API (agents, servers, capsules, approvals, receipts, policies, dashboard, blockchain). See <code>examples/</code> in the repository.</p>
            </div>
          </section>

          <section className="card" id="verify">
            <div className="card-head"><h3>Receipt verification</h3></div>
            <div className="card-body docs">
              <p>Export the ledger (Audit ledger → Export JSON) to get receipts and gateway public keys. Verify offline with the CLI (<code>vericordon receipt verify --bundle export.json --receipt &lt;id&gt;</code>) or SDK (<code>verifyReceiptOffline</code>). Checks: required fields and canonical form, Ed25519 signature, Merkle inclusion proof (recomputed from raw hash bytes), equality with the stored ledger receipt, and — when anchored — the batch root and inclusion proof on the ReceiptAnchor contract.</p>
            </div>
          </section>

          <section className="card" id="blockchain">
            <div className="card-head"><h3>Anchoring</h3></div>
            <div className="card-body docs">
              <p>Capsule registration/revocation hashes and receipt batch Merkle roots are committed by contracts in <code>contracts/</code>: TaskCapsuleRegistry, CapsuleRevocationRegistry and ReceiptAnchor. Local development uses Anvil (chain ID 31337) with deployment addresses recorded in <code>data/deployments.local.json</code>. The open-source Solidity contracts have no owner-gated mutation functions, so nobody - including VeriCordon operators - can alter commitments through the contracts.</p>
              <Alert tone="warn">A local Anvil chain is for development. Public testnet deployment is supported through configuration (RPC URL, chain ID, relayer key, deployed addresses) but must be verified in your own environment; an unavailable chain never blocks enforcement - commitments queue as pending or failed and can be retried from the Blockchain page.</Alert>
            </div>
          </section>

          <section className="card" id="limits">
            <div className="card-head"><h3>Security limits you should know</h3></div>
            <div className="card-body docs">
              <ul>
                <li>An agent token and capsule token are bearer credentials. Protect them like passwords; revoke the agent or capsule if they leak.</li>
                <li>A STDIO MCP server launched directly runs as a host process with the gateway user's rights. Proxying does not sandbox a malicious server. Use container isolation (<code>containerImage</code>) or remote HTTP servers with your own isolation for untrusted servers.</li>
                <li>Deterministic detectors are pattern based and can miss novel attacks. They add defence in depth on top of default-deny capsules and policies - they are not a guarantee.</li>
                <li>The supplied Rego policy is a baseline example. Review and adapt policies to your own risk model before production.</li>
                <li>Receipts prove what the gateway recorded and decided; they do not prove that an upstream side effect had no effect if the upstream executed and then failed. Denied calls are never forwarded.</li>
                <li>Request IDs must be unique per attempt. Without the <code>x-vericordon-request-id</code> header the gateway derives one from the request payload, so retrying an identical approved call requires an explicit new request ID.</li>
              </ul>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
