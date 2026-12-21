import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useLive } from '../live';
import { Icon } from '../components/Icon';
import { Alert, Button, CopyButton, EmptyState, ErrorAlert, Field, Hash, Loading, Modal, PageHead, SeverityBadge, StatusBadge, fmtDate, timeAgo } from '../components/ui';

interface AgentRow {
  id: string;
  name: string;
  description: string;
  status: string;
  createdAt: string;
  lastSeenAt: string | null;
  activeCapsules?: number;
  credentialCount?: number;
}

function CredentialSecretModal({ open, onClose, token, agentName, label }: { open: boolean; onClose: () => void; token: string; agentName: string; label: string }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Credential created for ${agentName}`}
      footer={<Button variant="primary" onClick={onClose}>I have stored this token</Button>}
    >
      <Alert tone="warn"><strong>This token is shown once.</strong> Store it securely. VeriCordon keeps only a hash and cannot recover it.</Alert>
      <div>
        <div className="label mb-2">Agent credential ({label})</div>
        <div className="code-block">{token}</div>
        <div className="row mt-2">
          <CopyButton value={token} label="Copy token" size="default" />
        </div>
      </div>
      <div className="small muted">
        Use it as <code>Authorization: Bearer &lt;token&gt;</code> or <code>VERICORDON_AGENT_TOKEN</code>. The gateway verifies this credential on every tool call.
      </div>
    </Modal>
  );
}

export function Agents() {
  const [agents, setAgents] = useState<AgentRow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', withCredential: true });
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<{ token: string; agentName: string; label: string } | null>(null);
  const { version } = useLive();
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const res = await api('/agents');
      setAgents(res.agents);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, version]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setBusy(true);
    try {
      const res = await api('/agents', { body: { name: form.name, description: form.description } });
      if (form.withCredential) {
        const cred = await api(`/agents/${res.agent.id}/credentials`, { body: { label: 'default' } });
        setSecret({ token: cred.token, agentName: res.agent.name, label: 'default' });
      }
      setShowNew(false);
      setForm({ name: '', description: '', withCredential: true });
      await load();
      if (!form.withCredential) navigate(`/agents/${res.agent.id}`);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead
        title="Agents"
        sub="AI agents that can request tool executions. Registration alone grants nothing: each call needs a valid Task Capsule and credential."
        actions={<Button icon="plus" variant="primary" onClick={() => setShowNew(true)}>Register agent</Button>}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}
      {!agents ? (
        <Loading />
      ) : agents.length === 0 ? (
        <div className="card">
          <EmptyState icon="bot" title="No agents registered yet" text="Register your first AI agent, then generate a credential token for it." action={<Button variant="primary" icon="plus" onClick={() => setShowNew(true)}>Register agent</Button>} />
        </div>
      ) : (
        <div className="card table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Agent</th><th>Status</th><th>Credentials</th><th>Active capsules</th><th>Last seen</th><th>Created</th><th /></tr>
            </thead>
            <tbody>
              {agents.map((a) => (
                <tr key={a.id} className="clickable" onClick={() => navigate(`/agents/${a.id}`)}>
                  <td>
                    <div className="row" style={{ gap: 10 }}>
                      <span className="stat-icon cyan"><Icon name="bot" size={15} /></span>
                      <div>
                        <div className="strong">{a.name}</div>
                        <div className="sub mono">{a.id}</div>
                      </div>
                    </div>
                  </td>
                  <td><StatusBadge status={a.status} /></td>
                  <td>{a.credentialCount ?? 0}</td>
                  <td>{a.activeCapsules ?? 0}</td>
                  <td className="muted">{timeAgo(a.lastSeenAt)}</td>
                  <td className="muted nowrap">{fmtDate(a.createdAt)}</td>
                  <td className="right"><Icon name="chevronRight" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={showNew}
        onClose={() => setShowNew(false)}
        title="Register an AI agent"
        footer={<><Button variant="ghost" onClick={() => setShowNew(false)}>Cancel</Button><Button variant="primary" loading={busy} onClick={(e) => void create(e as any)}>Register agent</Button></>}
      >
        <form className="stack" onSubmit={create}>
          {formError ? <Alert tone="error">{formError}</Alert> : null}
          <Field label="Agent name" help="Letters, numbers, spaces, . _ : - (2-80 characters). Example: DocumentationAgent-01" required>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="DocumentationAgent-01" required autoFocus />
          </Field>
          <Field label="Description">
            <textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What is this agent responsible for?" />
          </Field>
          <label className="check">
            <input type="checkbox" checked={form.withCredential} onChange={(e) => setForm({ ...form, withCredential: e.target.checked })} />
            Generate an agent credential token now (shown once)
          </label>
        </form>
      </Modal>

      {secret ? <CredentialSecretModal open onClose={() => setSecret(null)} token={secret.token} agentName={secret.agentName} label={secret.label} /> : null}
    </>
  );
}

export function AgentDetail() {
  const { id } = useParams();
  const { version } = useLive();
  const [data, setData] = useState<any>(null);
  const [activity, setActivity] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const [showCred, setShowCred] = useState(false);
  const [credLabel, setCredLabel] = useState('default');
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<{ token: string; agentName: string; label: string } | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const load = useCallback(async () => {
    try {
      const [d, a] = await Promise.all([api(`/agents/${id}`), api(`/agents/${id}/activity`)]);
      setData(d);
      setActivity(a);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const createCredential = async () => {
    setBusy(true);
    try {
      const cred = await api(`/agents/${id}/credentials`, { body: { label: credLabel || 'default' } });
      setShowCred(false);
      setSecret({ token: cred.token, agentName: data.agent.name, label: cred.credential.label });
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const revokeCredential = async (credId: string) => {
    try {
      await api(`/agents/${id}/credentials/${credId}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e);
    }
  };

  const revokeAgent = async () => {
    setBusy(true);
    try {
      await api(`/agents/${id}/revoke`, { body: {} });
      setConfirmRevoke(false);
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) return <><div className="breadcrumb"><Link to="/agents">Agents</Link> /</div><ErrorAlert error={error} /></>;
  if (!data) return <Loading />;
  const a = data.agent;
  const stats = activity?.stats ?? { total: 0, allowed: 0, denied: 0, approval_required: 0 };

  return (
    <>
      <div className="breadcrumb"><Link to="/agents">Agents</Link> / <span className="mono">{a.id}</span></div>
      <PageHead
        title={a.name}
        sub={a.description || 'No description.'}
        actions={<>
          <Button icon="key" onClick={() => setShowCred(true)} disabled={a.status !== 'active'}>Generate credential</Button>
          {a.status === 'active' ? <Button icon="ban" variant="danger" onClick={() => setConfirmRevoke(true)}>Revoke agent</Button> : null}
        </>}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}

      <div className="grid grid-4 mb-3">
        <div className="card stat"><span className="stat-label">Status</span><div><StatusBadge status={a.status} /></div><span className="stat-sub">{a.revokedAt ? `Revoked ${fmtDate(a.revokedAt)}` : 'Can authenticate to the gateway'}</span></div>
        <div className="card stat"><span className="stat-label">Total executions</span><span className="stat-value">{stats.total}</span><span className="stat-sub">{stats.allowed} allowed · {stats.denied} denied</span></div>
        <div className="card stat"><span className="stat-label">Approval-gated calls</span><span className="stat-value">{stats.approval_required}</span><span className="stat-sub">required a human decision</span></div>
        <div className="card stat"><span className="stat-label">Last seen</span><span className="stat-value" style={{ fontSize: 20 }}>{timeAgo(a.lastSeenAt)}</span><span className="stat-sub">at the security gateway</span></div>
      </div>

      <div className="split mb-3">
        <div className="card">
          <div className="card-head"><h3>Credentials</h3><span className="hint">{data.credentials.filter((c: any) => !c.revokedAt).length} active</span></div>
          {data.credentials.length === 0 ? (
            <EmptyState icon="key" title="No credentials" text="Generate a credential token so this agent can authenticate to the gateway." action={<Button size="sm" variant="primary" icon="plus" onClick={() => setShowCred(true)}>Generate credential</Button>} />
          ) : (
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Label</th><th>Credential ID</th><th>Created</th><th>Last used</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {data.credentials.map((c: any) => (
                    <tr key={c.id}>
                      <td className="strong">{c.label}</td>
                      <td className="mono small muted">{c.id}</td>
                      <td className="muted nowrap">{fmtDate(c.createdAt)}</td>
                      <td className="muted nowrap">{timeAgo(c.lastUsedAt)}</td>
                      <td><StatusBadge status={c.revokedAt ? 'revoked' : 'active'} /></td>
                      <td className="right">{!c.revokedAt ? <Button size="sm" variant="ghost" icon="ban" onClick={() => void revokeCredential(c.id)}>Revoke</Button> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head"><h3>Agent details</h3></div>
          <div className="card-body">
            <dl className="kv">
              <dt>Agent ID</dt><dd><Hash value={a.id} full /></dd>
              <dt>Organisation</dt><dd className="mono small">{a.id ? 'current organisation' : '-'}</dd>
              <dt>Created</dt><dd>{fmtDate(a.createdAt)}</dd>
              <dt>Last seen</dt><dd>{a.lastSeenAt ? fmtDate(a.lastSeenAt) : 'never'}</dd>
              <dt>Revoked at</dt><dd>{a.revokedAt ? fmtDate(a.revokedAt) : 'not revoked'}</dd>
            </dl>
          </div>
        </div>
      </div>

      <div className="card mb-3">
        <div className="card-head"><h3>Task Capsules for this agent</h3><Link to="/capsules/new" className="small">Issue capsule →</Link></div>
        {data.capsules.length === 0 ? (
          <EmptyState icon="key" title="No Task Capsules yet" text="An agent can only execute tools that a signed Task Capsule permits. Create one for its task." action={<Link to="/capsules/new" className="btn btn-sm btn-primary">New Task Capsule</Link>} />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Capsule</th><th>Status</th><th>Budget</th><th>Expires</th><th /></tr></thead>
              <tbody>
                {data.capsules.map((c: any) => (
                  <tr key={c.id} className="clickable" onClick={() => (window.location.href = `/capsules/${c.id}`)}>
                    <td><div className="strong">{c.title}</div><div className="sub mono">{c.id}</div></td>
                    <td><StatusBadge status={c.status === 'active' && new Date(c.expiresAt) <= new Date() ? 'expired' : c.status} /></td>
                    <td>{c.usedExecutions} / {c.maxExecutions}</td>
                    <td className="muted">{fmtDate(c.expiresAt)}</td>
                    <td className="right"><Icon name="chevronRight" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="split">
        <div className="card">
          <div className="card-head"><h3>Recent executions</h3></div>
          {!activity?.receipts?.length ? (
            <EmptyState icon="receipt" title="No executions yet" text="Mediated tool calls for this agent appear here." />
          ) : (
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Decision</th><th>Tool</th><th>Reason</th><th>Time</th></tr></thead>
                <tbody>
                  {activity.receipts.map((r: any) => (
                    <tr key={r.receipt_id}>
                      <td><StatusBadge status={r.decision} /></td>
                      <td className="strong">{r.tool_name}</td>
                      <td className="small muted" style={{ maxWidth: 260 }}><span className="truncate" style={{ display: 'block' }} title={r.reason}>{r.reason}</span></td>
                      <td className="muted nowrap">{timeAgo(r.timestamp)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-head"><h3>Security events</h3></div>
          {!activity?.events?.length ? (
            <EmptyState icon="shield" title="No security events" text="This agent has no findings." />
          ) : (
            <div className="stack" style={{ gap: 0 }}>
              {activity.events.map((e: any) => (
                <Link key={e.id} to={`/security?event=${encodeURIComponent(e.id)}`} style={{ padding: '10px 18px', borderBottom: '1px solid var(--border)', textDecoration: 'none', color: 'inherit' }}>
                  <div className="row-between"><span className="row" style={{ gap: 8 }}><SeverityBadge severity={e.severity} /><span className="small strong">{e.title}</span></span><span className="tiny faint nowrap">{timeAgo(e.created_at)}</span></div>
                  <div className="tiny faint mt-1">{e.category} · {e.tool_name ?? 'n/a'} · {e.enforcement_result}</div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      <Modal
        open={showCred}
        onClose={() => setShowCred(false)}
        title="Generate agent credential"
        footer={<><Button variant="ghost" onClick={() => setShowCred(false)}>Cancel</Button><Button variant="primary" loading={busy} icon="key" onClick={() => void createCredential()}>Generate token</Button></>}
      >
        <Alert tone="info">The token is shown once. Existing credentials stay valid until you revoke them.</Alert>
        <Field label="Label" help="Use a label per environment or integration, e.g. 'ci' or 'local-dev'.">
          <input className="input" value={credLabel} onChange={(e) => setCredLabel(e.target.value)} maxLength={80} />
        </Field>
      </Modal>

      <Modal
        open={confirmRevoke}
        onClose={() => setConfirmRevoke(false)}
        title={`Revoke ${a.name}?`}
        footer={<><Button variant="ghost" onClick={() => setConfirmRevoke(false)}>Cancel</Button><Button variant="danger" loading={busy} icon="ban" onClick={() => void revokeAgent()}>Revoke agent</Button></>}
      >
        <Alert tone="error">Revoking this agent disables all its credentials and revokes every active Task Capsule. This action cannot be undone - register a new agent instead.</Alert>
      </Modal>

      {secret ? <CredentialSecretModal open onClose={() => setSecret(null)} token={secret.token} agentName={secret.agentName} label={secret.label} /> : null}
    </>
  );
}
