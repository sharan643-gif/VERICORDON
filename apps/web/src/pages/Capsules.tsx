import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useLive } from '../live';
import { Icon } from '../components/Icon';
import { Alert, Badge, Button, CopyButton, EmptyState, ErrorAlert, Field, Hash, Loading, Modal, PageHead, Pagination, StatusBadge, Tabs, fmtDate, pretty, timeAgo, useCountdown, useToast } from '../components/ui';

interface CapsuleRow {
  id: string;
  title: string;
  status: string;
  agentId: string;
  agentName: string | null;
  maxExecutions: number;
  usedExecutions: number;
  remainingExecutions: number;
  expiresAt: string;
  createdAt: string;
  policyHash: string;
  blockchainStatus: string;
  permissionCount?: number;
}

export function Capsules() {
  const [capsules, setCapsules] = useState<CapsuleRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [status, setStatus] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const { version } = useLive();
  const navigate = useNavigate();

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams({ page: String(page), limit: '20' });
      if (status !== 'all') q.set('status', status);
      if (search) q.set('search', search);
      const res = await api(`/capsules?${q.toString()}`);
      setCapsules(res.capsules);
      setTotal(res.total);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [page, status, search]);
  useEffect(() => {
    void load();
  }, [load, version]);

  return (
    <>
      <PageHead
        title="Task Capsules"
        sub="Task Capsules are signed, short-lived permission objects. Each capsule names the agent, permitted tools, resource scope, budget, expiry and approval rules for one task."
        actions={<Button icon="plus" variant="primary" onClick={() => navigate('/capsules/new')}>New Task Capsule</Button>}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}
      <div className="row-between mb-3 wrap">
        <Tabs
          tabs={[
            { id: 'all', label: 'All' },
            { id: 'active', label: 'Active' },
            { id: 'expired', label: 'Expired' },
            { id: 'exhausted', label: 'Exhausted' },
            { id: 'revoked', label: 'Revoked' },
          ]}
          active={status}
          onChange={(v) => { setStatus(v); setPage(1); }}
        />
        <div className="search">
          <Icon name="search" />
          <input className="input" placeholder="Search title or capsule id…" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        </div>
      </div>

      {!capsules ? (
        <Loading />
      ) : capsules.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="key"
            title={search || status !== 'all' ? 'No capsules match these filters' : 'No Task Capsules yet'}
            text={search || status !== 'all' ? 'Try another status or search term.' : 'Create a capsule to authorize a specific task for an agent: choose tools, scope, budget and expiry.'}
            action={!search && status === 'all' ? <Button variant="primary" icon="plus" onClick={() => navigate('/capsules/new')}>Create your first capsule</Button> : undefined}
          />
        </div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Capsule</th><th>Agent</th><th>Status</th><th>Budget</th><th>Expires</th><th>Policy hash</th><th>Chain</th><th /></tr></thead>
              <tbody>
                {capsules.map((c) => (
                  <tr key={c.id} className="clickable" onClick={() => navigate(`/capsules/${c.id}`)}>
                    <td style={{ maxWidth: 280 }}>
                      <div className="strong truncate">{c.title}</div>
                      <div className="sub mono">{c.id}</div>
                    </td>
                    <td>{c.agentName ?? <span className="faint">unknown</span>}</td>
                    <td><StatusBadge status={c.status} /></td>
                    <td>
                      <div className="small">{c.usedExecutions} / {c.maxExecutions}</div>
                      <div className="progress" style={{ width: 70, marginTop: 4 }}><span style={{ width: `${Math.min(100, (c.usedExecutions / Math.max(1, c.maxExecutions)) * 100)}%` }} /></div>
                    </td>
                    <td className="nowrap">
                      <div className="small">{fmtDate(c.expiresAt)}</div>
                      <div className="tiny faint">{c.status === 'active' ? `ends ${timeAgo(c.expiresAt)}` : ''}</div>
                    </td>
                    <td><code className="hash">{c.policyHash.slice(0, 12)}…</code></td>
                    <td><StatusBadge status={c.blockchainStatus} /></td>
                    <td className="right"><Icon name="chevronRight" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} limit={20} total={total} onPage={setPage} />
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Capsule wizard
// ---------------------------------------------------------------------------

const OPS = ['eq', 'neq', 'in', 'not_in', 'matches', 'starts_with', 'ends_with', 'exists', 'max_length', 'lte', 'gte'];
const NO_VALUE_OPS = new Set(['exists']);

interface ToolConfig {
  paths: string;
  repositories: string;
  hosts: string;
  databases: string;
  constraints: { path: string; op: string; value: string }[];
  requiresApproval: boolean;
}

function keyOf(serverId: string, toolName: string) {
  return `${serverId}::${toolName}`;
}
function splitList(v: string): string[] {
  return v.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
}
function parseConstraintValue(op: string, raw: string): unknown {
  if (NO_VALUE_OPS.has(op)) return undefined;
  const v = raw.trim();
  if (op === 'in' || op === 'not_in') {
    try {
      const p = JSON.parse(v);
      if (Array.isArray(p)) return p;
    } catch {
      /* fall through */
    }
    return v.split(',').map((x) => x.trim()).filter(Boolean);
  }
  if (op === 'lte' || op === 'gte' || op === 'max_length') return Number(v);
  if (op === 'eq' || op === 'neq') {
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }
  return v;
}

const WIZARD_STEPS = ['Task & agent', 'Select tools', 'Configure permissions', 'Limits & policy', 'Review & sign'];

export function CapsuleNew() {
  const navigate = useNavigate();
  const { push } = useToast();
  const [options, setOptions] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const [step, setStep] = useState(0);
  const [agentId, setAgentId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [forbidden, setForbidden] = useState<string[]>([]);
  const [configs, setConfigs] = useState<Record<string, ToolConfig>>({});
  const [maxExecutions, setMaxExecutions] = useState('30');
  const [expiresInMinutes, setExpiresInMinutes] = useState('30');
  const [policyId, setPolicyId] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ capsule: any; token: string } | null>(null);

  useEffect(() => {
    api('/capsules/options')
      .then((res) => {
        setOptions(res);
        if (res.policies?.length) setPolicyId((p) => p || res.policies[0].id);
      })
      .catch(setError);
  }, []);

  const toolByKey = useMemo(() => {
    const m = new Map<string, any>();
    for (const t of options?.tools ?? []) m.set(keyOf(t.serverId, t.name), t);
    return m;
  }, [options]);
  const serverById = useMemo(() => {
    const m = new Map<string, any>();
    for (const s of options?.servers ?? []) m.set(s.id, s);
    return m;
  }, [options]);

  if (error) return <><div className="breadcrumb"><Link to="/capsules">Task Capsules</Link> /</div><ErrorAlert error={error} /></>;
  if (!options) return <Loading label="Loading agents, servers and tools…" />;

  if (issued) {
    return (
      <>
        <div className="breadcrumb"><Link to="/capsules">Task Capsules</Link> / Issued</div>
        <PageHead title="Task Capsule issued" sub="The capsule payload was signed with your organisation key and its hash was submitted for on-chain registration." />
        <div className="card card-pad stack" style={{ maxWidth: 820 }}>
          <Alert tone="ok"><strong>Signed and active.</strong> Give the token only to the assigned agent ({issued.capsule.capsule.agentName}).</Alert>
          <dl className="kv">
            <dt>Capsule ID</dt><dd><Hash value={issued.capsule.capsule.id} full /></dd>
            <dt>Status</dt><dd><StatusBadge status={issued.capsule.capsule.status} /></dd>
            <dt>Policy hash</dt><dd><Hash value={issued.capsule.capsule.policyHash} full /></dd>
            <dt>Payload hash</dt><dd><Hash value={issued.capsule.capsule.payloadHash} full /></dd>
            <dt>Expires</dt><dd>{fmtDate(issued.capsule.capsule.expiresAt)}</dd>
            <dt>Blockchain</dt><dd><StatusBadge status={issued.capsule.capsule.blockchainStatus} /></dd>
          </dl>
          <div>
            <div className="label mb-2">Signed Task Capsule token (treat like a password)</div>
            <pre className="code-block" style={{ maxHeight: 130, overflow: 'auto' }}>{issued.token}</pre>
            <div className="row mt-2">
              <CopyButton value={issued.token} label="Copy token" size="default" />
            </div>
          </div>
          <div className="row">
            <Button variant="primary" onClick={() => navigate(`/capsules/${issued.capsule.capsule.id}`)}>Open capsule</Button>
            <Button variant="ghost" onClick={() => navigate('/docs#quickstart')}>How to use it with the gateway</Button>
          </div>
        </div>
      </>
    );
  }

  const toggleTool = (key: string) => {
    setSelected((prev) => {
      if (prev.includes(key)) {
        return prev.filter((k) => k !== key);
      }
      return [...prev, key];
    });
    setForbidden((prev) => prev.filter((k) => k !== key));
    setConfigs((prev) => prev[key] ? prev : { ...prev, [key]: { paths: '', repositories: '', hosts: '', databases: '', constraints: [], requiresApproval: false } });
  };

  const toggleForbidden = (key: string) => {
    setForbidden((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
    setSelected((prev) => prev.filter((k) => k !== key));
  };

  const updateConfig = (key: string, patch: Partial<ToolConfig>) => {
    setConfigs((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  };

  const stepValid = (() => {
    if (step === 0) return Boolean(agentId) && title.trim().length >= 3;
    if (step === 1) return selected.length > 0;
    return true;
  })();
  const stepHint = step === 0 ? (!agentId ? 'Select an agent to continue.' : title.trim().length < 3 ? 'Enter a task title (at least 3 characters).' : '') : step === 1 && selected.length === 0 ? 'Select at least one tool.' : '';

  const selectedPolicy = options.policies.find((p: any) => p.id === policyId);

  const submit = async () => {
    setSubmitError(null);
    const max = Number(maxExecutions);
    const exp = Number(expiresInMinutes);
    if (!Number.isInteger(max) || max < 1) return setSubmitError('Maximum executions must be a positive integer.');
    if (!Number.isFinite(exp) || exp < 1) return setSubmitError('Expiry must be at least 1 minute.');
    const permissions = selected.map((key) => {
      const t = toolByKey.get(key);
      const c = configs[key];
      const resourceRules: Record<string, string[]> = {};
      if (c.paths.trim()) resourceRules.paths = splitList(c.paths);
      if (c.repositories.trim()) resourceRules.repositories = splitList(c.repositories);
      if (c.hosts.trim()) resourceRules.hosts = splitList(c.hosts);
      if (c.databases.trim()) resourceRules.databases = splitList(c.databases);
      const argConstraints = c.constraints
        .filter((x) => x.path.trim() && x.op)
        .map((x) => ({ path: x.path.trim(), op: x.op, ...(NO_VALUE_OPS.has(x.op) ? {} : { value: parseConstraintValue(x.op, x.value) }) }));
      return {
        serverId: t.serverId,
        toolName: t.name,
        ...(Object.keys(resourceRules).length ? { resourceRules } : {}),
        ...(argConstraints.length ? { argConstraints } : {}),
        requiresApproval: Boolean(c.requiresApproval),
      };
    });
    const forbiddenOperations = forbidden.map((key) => {
      const t = toolByKey.get(key);
      return { serverId: t.serverId, toolName: t.name };
    });
    setBusy(true);
    try {
      const res = await api('/capsules', {
        body: { agentId, title: title.trim(), description: description.trim(), permissions, forbiddenOperations, maxExecutions: max, expiresInMinutes: exp, ...(policyId ? { policyId } : {}) },
      });
      setIssued({ capsule: res, token: res.token });
      push({ title: 'Task Capsule issued', message: `${res.capsule.id} is active.` });
    } catch (e) {
      setSubmitError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const toolsByServer = new Map<string, any[]>();
  for (const t of options.tools) {
    if (!toolsByServer.has(t.serverId)) toolsByServer.set(t.serverId, []);
    toolsByServer.get(t.serverId)!.push(t);
  }

  return (
    <>
      <div className="breadcrumb"><Link to="/capsules">Task Capsules</Link> / New</div>
      <PageHead title="New Task Capsule" sub="Authorize one specific task. Every step below becomes part of the signed capsule payload." />

      <div className="wizard-steps">
        {WIZARD_STEPS.map((label, i) => (
          <button key={label} type="button" className={`wizard-step${i === step ? ' active' : ''}${i < step ? ' done' : ''}`} style={{ background: 'transparent', cursor: i <= step ? 'pointer' : 'default', fontFamily: 'inherit' }} onClick={() => { if (i <= step) setStep(i); }}>
            <span className="n">{i < step ? <Icon name="check" size={11} /> : i + 1}</span>
            {label}
          </button>
        ))}
      </div>

      <div className="card">
        <div className="card-body stack" style={{ gap: 18 }}>
          {step === 0 ? (
            <>
              {options.agents.length === 0 ? (
                <EmptyState icon="bot" title="No active agents" text="Register an agent first, then create a capsule for it." action={<Link to="/agents" className="btn btn-primary btn-sm">Go to agents</Link>} />
              ) : (
                <div>
                  <div className="label mb-2">Assigned agent</div>
                  <div className="grid grid-3">
                    {options.agents.map((a: any) => (
                      <button key={a.id} type="button" className={`tool-option${agentId === a.id ? ' selected' : ''}`} style={{ textAlign: 'left', fontFamily: 'inherit', color: 'inherit' }} onClick={() => setAgentId(a.id)}>
                        <input type="radio" readOnly checked={agentId === a.id} style={{ accentColor: 'var(--accent)', marginTop: 3 }} />
                        <div><div className="strong">{a.name}</div><div className="sub mono">{a.id}</div></div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="form-row">
                <Field label="Task title" help="Example: Update documentation in my GitHub repository" required>
                  <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Update documentation" maxLength={140} />
                </Field>
                <Field label="Description">
                  <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Contract for DocumentationAgent-01" maxLength={1000} />
                </Field>
              </div>
            </>
          ) : null}

          {step === 1 ? (
            <>
              {options.servers.length === 0 || options.tools.length === 0 ? (
                <EmptyState icon="plug" title="No discovered tools" text="Connect an MCP server and run tool discovery first. Tools with unapproved schema changes cannot be selected." action={<Link to="/mcp" className="btn btn-primary btn-sm">Go to MCP integrations</Link>} />
              ) : (
                <>
                  <Alert tone="info">Select the tools this task may use. Everything not selected is denied by default. You can also explicitly forbid tools in step 4.</Alert>
                  {options.servers.map((s: any) => {
                    const tools = toolsByServer.get(s.id) ?? [];
                    if (tools.length === 0) return null;
                    return (
                      <div key={s.id}>
                        <div className="row mb-2" style={{ gap: 8 }}>
                          <span className="stat-icon cyan"><Icon name={s.transport === 'http' ? 'globe' : 'terminal'} size={14} /></span>
                          <strong>{s.name}</strong>
                          <Badge tone="gray" plain>{s.transport.toUpperCase()}</Badge>
                          {s.healthStatus && s.healthStatus !== 'healthy' ? <StatusBadge status={s.healthStatus} /> : null}
                          <span className="tiny faint mono">{s.id}</span>
                        </div>
                        <div className="grid grid-2">
                          {tools.map((t: any) => {
                            const key = keyOf(t.serverId, t.name);
                            const isSel = selected.includes(key);
                            const isForbid = forbidden.includes(key);
                            const blocked = !t.approved;
                            return (
                              <label key={key} className={`tool-option${isSel ? ' selected' : ''}`} style={{ opacity: blocked || isForbid ? 0.55 : 1, cursor: blocked || isForbid ? 'not-allowed' : 'pointer' }}>
                                <input type="checkbox" checked={isSel} disabled={blocked || isForbid} onChange={() => toggleTool(key)} style={{ accentColor: 'var(--accent)', marginTop: 3 }} />
                                <div style={{ minWidth: 0 }}>
                                  <div className="row" style={{ gap: 6 }}>
                                    <span className="strong mono small">{t.name}</span>
                                    {blocked ? <Badge tone="red">Schema not approved</Badge> : null}
                                    {isForbid ? <Badge tone="gray">Forbidden</Badge> : null}
                                  </div>
                                  <div className="tiny faint" style={{ marginTop: 2 }}>{t.description || 'No description.'}</div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </>
          ) : null}

          {step === 2 ? (
            <>
              <Alert tone="info">Resource rules limit which paths, repositories, hosts or databases the tool may touch. Argument constraints check exact tool arguments. Leave a field empty to skip that restriction.</Alert>
              {selected.length === 0 ? <EmptyState icon="key" title="No tools selected" text="Go back and select at least one tool." /> : null}
              {selected.map((key) => {
                const t = toolByKey.get(key);
                const c = configs[key];
                if (!t || !c) return null;
                return (
                  <div className="permission-card" key={key}>
                    <div className="row-between wrap">
                      <div>
                        <span className="strong mono">{t.name}</span>
                        <span className="faint small"> on {serverById.get(t.serverId)?.name ?? t.serverId}</span>
                      </div>
                      <label className="row small" style={{ gap: 8, cursor: 'pointer' }}>
                        <span className="muted">Require human approval</span>
                        <span className={`switch${c.requiresApproval ? ' on' : ''}`} onClick={() => updateConfig(key, { requiresApproval: !c.requiresApproval })} role="switch" aria-checked={c.requiresApproval} />
                      </label>
                    </div>
                    <div className="form-row">
                      <Field label="Allowed paths" help="One per line or comma separated. Example: docs/*  ·  README.md">
                        <textarea className="textarea code" rows={2} value={c.paths} onChange={(e) => updateConfig(key, { paths: e.target.value })} placeholder="docs/*" />
                      </Field>
                      <Field label="Allowed repositories" help="Example: acme/docs or acme/*">
                        <textarea className="textarea code" rows={2} value={c.repositories} onChange={(e) => updateConfig(key, { repositories: e.target.value })} placeholder="acme/docs" />
                      </Field>
                      <Field label="Allowed hosts" help="Example: api.github.com or *.github.com">
                        <textarea className="textarea code" rows={2} value={c.hosts} onChange={(e) => updateConfig(key, { hosts: e.target.value })} placeholder="api.github.com" />
                      </Field>
                      <Field label="Allowed databases" help="Example: analytics_readonly">
                        <textarea className="textarea code" rows={2} value={c.databases} onChange={(e) => updateConfig(key, { databases: e.target.value })} placeholder="docs_db" />
                      </Field>
                    </div>
                    <div>
                      <div className="row-between mb-2">
                        <span className="label">Argument constraints</span>
                        <Button size="sm" variant="ghost" icon="plus" onClick={() => updateConfig(key, { constraints: [...c.constraints, { path: t.inputSchema?.required?.[0] ?? 'path', op: 'max_length', value: '200' }] })}>Add constraint</Button>
                      </div>
                      {c.constraints.length === 0 ? <div className="tiny faint">No argument constraints. The tool will rely on the capsule scope and detectors.</div> : null}
                      <div className="stack" style={{ gap: 6 }}>
                        {c.constraints.map((con, idx) => (
                          <div className="constraint-row" key={idx}>
                            <input className="input code" placeholder="argument path, e.g. path" value={con.path} onChange={(e) => { const next = [...c.constraints]; next[idx] = { ...con, path: e.target.value }; updateConfig(key, { constraints: next }); }} />
                            <select className="select" value={con.op} onChange={(e) => { const next = [...c.constraints]; next[idx] = { ...con, op: e.target.value }; updateConfig(key, { constraints: next }); }}>
                              {OPS.map((op) => <option key={op} value={op}>{op}</option>)}
                            </select>
                            <input className="input code" placeholder={NO_VALUE_OPS.has(con.op) ? '(no value needed)' : con.op === 'in' || con.op === 'not_in' ? '["a","b"]' : 'value'} disabled={NO_VALUE_OPS.has(con.op)} value={con.value} onChange={(e) => { const next = [...c.constraints]; next[idx] = { ...con, value: e.target.value }; updateConfig(key, { constraints: next }); }} />
                            <button type="button" className="icon-btn" aria-label="Remove constraint" onClick={() => updateConfig(key, { constraints: c.constraints.filter((_, i) => i !== idx) })}><Icon name="x" size={14} /></button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </>
          ) : null}

          {step === 3 ? (
            <>
              <div className="form-row-3">
                <Field label="Maximum tool executions" help="The capsule is exhausted after this many allowed calls." required>
                  <input className="input" type="number" min={1} max={100000} value={maxExecutions} onChange={(e) => setMaxExecutions(e.target.value)} />
                </Field>
                <Field label="Expires after (minutes)" help="1 to 10080 (7 days). Default is 30 minutes." required>
                  <input className="input" type="number" min={1} max={10080} value={expiresInMinutes} onChange={(e) => setExpiresInMinutes(e.target.value)} />
                </Field>
                <Field label="Bound policy" help="The capsule stores the policy version id and hash. The gateway evaluates exactly this policy.">
                  <select className="select" value={policyId} onChange={(e) => setPolicyId(e.target.value)}>
                    {options.policies.map((p: any) => <option key={p.id} value={p.id}>{p.name} · v{p.version}</option>)}
                  </select>
                </Field>
              </div>
              {selectedPolicy ? (
                <div className="small muted">Policy hash: <code className="hash">{selectedPolicy.hash}</code></div>
              ) : null}
              <div>
                <div className="label mb-2">Explicitly forbidden tools (optional)</div>
                <div className="tiny faint mb-2">Forbidden tools are denied even if a policy tries to allow them. Selecting a forbidden tool removes it from the permitted set.</div>
                <div className="grid grid-3">
                  {options.tools.map((t: any) => {
                    const key = keyOf(t.serverId, t.name);
                    const isForbid = forbidden.includes(key);
                    return (
                      <label key={key} className="check small" style={{ padding: '6px 8px', border: '1px solid var(--border)', borderRadius: 7, background: isForbid ? 'var(--danger-soft)' : 'var(--bg-elev-2)', opacity: selected.includes(key) ? 0.5 : 1 }}>
                        <input type="checkbox" checked={isForbid} disabled={selected.includes(key)} onChange={() => toggleForbidden(key)} />
                        <span className="mono truncate">{t.name}</span>
                        <span className="faint tiny">{serverById.get(t.serverId)?.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </>
          ) : null}

          {step === 4 ? (
            <>
              {submitError ? <Alert tone="error">{submitError}</Alert> : null}
              <div className="split">
                <div className="stack">
                  <div className="card card-pad">
                    <h3 className="mb-2">Task</h3>
                    <dl className="kv">
                      <dt>Title</dt><dd className="strong">{title}</dd>
                      <dt>Description</dt><dd>{description || <span className="faint">none</span>}</dd>
                      <dt>Agent</dt><dd>{options.agents.find((a: any) => a.id === agentId)?.name} <span className="mono tiny faint">({agentId})</span></dd>
                      <dt>Maximum executions</dt><dd>{maxExecutions}</dd>
                      <dt>Expires</dt><dd>{expiresInMinutes} minutes from issue</dd>
                      <dt>Bound policy</dt><dd>{selectedPolicy ? `${selectedPolicy.name} v${selectedPolicy.version}` : 'baseline-default'}</dd>
                    </dl>
                  </div>
                  <div className="card card-pad">
                    <h3 className="mb-2">Forbidden operations</h3>
                    {forbidden.length === 0 ? <div className="small faint">No explicit forbidden operations. Any tool not permitted below is still denied by default.</div> : (
                      <div className="row wrap">{forbidden.map((k) => { const t = toolByKey.get(k); return t ? <span className="tag" key={k}>{serverById.get(t.serverId)?.name}/{t.name}</span> : null; })}</div>
                    )}
                  </div>
                </div>
                <div className="card card-pad">
                  <h3 className="mb-2">Permitted operations ({selected.length})</h3>
                  <div className="stack" style={{ gap: 8 }}>
                    {selected.map((key) => {
                      const t = toolByKey.get(key);
                      const c = configs[key];
                      return (
                        <div key={key} style={{ padding: '9px 10px', border: '1px solid var(--border)', borderRadius: 8, background: 'var(--bg-elev-2)' }}>
                          <div className="row-between">
                            <span className="strong mono small">{t?.name}</span>
                            <div className="row" style={{ gap: 5 }}>
                              {c?.requiresApproval ? <Badge tone="warn">Approval required</Badge> : null}
                              <Badge tone="gray" plain>{serverById.get(t?.serverId)?.name}</Badge>
                            </div>
                          </div>
                          {c && (c.paths || c.repositories || c.hosts || c.databases) ? (
                            <div className="tiny muted mt-1">
                              {c.paths ? `paths: ${c.paths.replace(/\n/g, ', ')} ` : ''}
                              {c.repositories ? `repos: ${c.repositories.replace(/\n/g, ', ')} ` : ''}
                              {c.hosts ? `hosts: ${c.hosts.replace(/\n/g, ', ')} ` : ''}
                              {c.databases ? `dbs: ${c.databases.replace(/\n/g, ', ')}` : ''}
                            </div>
                          ) : null}
                          {c?.constraints.length ? (
                            <div className="tiny muted mt-1">constraints: {c.constraints.map((x) => `${x.path} ${x.op}${NO_VALUE_OPS.has(x.op) ? '' : ` ${x.value || '""'}`}`).join('; ')}</div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
              <Alert tone="warn">
                Signing creates an Ed25519 signature with your organisation key over the canonical capsule payload. The gateway verifies this signature, the policy hash, expiry, budget, revocation, scope, deterministic findings and the OPA policy on every tool call.
              </Alert>
            </>
          ) : null}
        </div>
        <div className="card-foot row-between">
          <Button variant="ghost" icon="arrowLeft" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>Back</Button>
          <div className="row">
            {!stepValid && stepHint ? <span className="small faint">{stepHint}</span> : null}
            {step < 4 ? (
              <Button variant="primary" disabled={!stepValid} onClick={() => setStep((s) => Math.min(4, s + 1))}>Continue <Icon name="arrowRight" size={14} /></Button>
            ) : (
              <Button variant="primary" icon="shield" loading={busy} disabled={selected.length === 0 || !agentId || title.trim().length < 3} onClick={() => void submit()}>Sign &amp; issue Task Capsule</Button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Capsule detail
// ---------------------------------------------------------------------------

export function CapsuleDetail() {
  const { id } = useParams();
  const { version } = useLive();
  const { push } = useToast();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [tokenModal, setTokenModal] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api(`/capsules/${id}`);
      setData(res);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const remaining = useCountdown(data?.capsule?.expiresAt);

  const showToken = async () => {
    setBusy(true);
    try {
      const res = await api(`/capsules/${id}/token`);
      setTokenModal(res.token);
    } catch (e) {
      push({ title: 'Cannot read token', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    setBusy(true);
    try {
      const res = await api(`/capsules/${id}/revoke`, { body: {} });
      setConfirmRevoke(false);
      push({ title: 'Task Capsule revoked', message: res.chainTxHash ? `Revocation anchored in tx ${res.chainTxHash.slice(0, 14)}…` : 'Revocation recorded locally; chain revocation was queued.' });
      await load();
    } catch (e) {
      push({ title: 'Revoke failed', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const retryChain = async () => {
    setBusy(true);
    try {
      const res = await api(`/capsules/${id}/retry-chain`, { body: {} });
      push({ title: 'Chain retry finished', message: res.result?.error ?? res.result?.status ?? 'done', tone: res.result?.error ? 'warn' : 'ok' });
      await load();
    } catch (e) {
      push({ title: 'Chain retry failed', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) return <><div className="breadcrumb"><Link to="/capsules">Task Capsules</Link> /</div><ErrorAlert error={error} /></>;
  if (!data) return <Loading />;
  const c = data.capsule;
  const budgetPct = Math.round((c.usedExecutions / Math.max(1, c.maxExecutions)) * 100);

  return (
    <>
      <div className="breadcrumb"><Link to="/capsules">Task Capsules</Link> / <span className="mono">{c.id}</span></div>
      <PageHead
        title={c.title}
        sub={c.description || 'Task-scoped cryptographic authorization.'}
        actions={<>
          <Button icon="refresh" variant="ghost" onClick={() => void load()}>Refresh</Button>
          {c.status === 'active' ? <Button icon="key" loading={busy} onClick={() => void showToken()}>Show token</Button> : null}
          {c.status === 'active' ? <Button icon="ban" variant="danger" onClick={() => setConfirmRevoke(true)}>Revoke</Button> : null}
        </>}
      />

      <div className="grid grid-4 mb-3">
        <div className="card stat">
          <span className="stat-label">Status</span>
          <div><StatusBadge status={c.status} /></div>
          <span className="stat-sub">{c.status === 'active' ? `ends ${remaining}` : c.revokedAt ? `revoked ${fmtDate(c.revokedAt)}` : `expired ${fmtDate(c.expiresAt)}`}</span>
        </div>
        <div className="card stat">
          <span className="stat-label">Execution budget</span>
          <span className="stat-value">{c.remainingExecutions}<span className="muted" style={{ fontSize: 14, fontWeight: 500 }}> / {c.maxExecutions} left</span></span>
          <div className={`progress${budgetPct >= 90 ? ' danger' : budgetPct >= 70 ? ' warn' : ''}`}><span style={{ width: `${Math.min(100, budgetPct)}%` }} /></div>
        </div>
        <div className="card stat">
          <span className="stat-label">Expires</span>
          <span className="stat-value" style={{ fontSize: 18 }}>{fmtDate(c.expiresAt)}</span>
          <span className="stat-sub">issued {timeAgo(c.createdAt)}</span>
        </div>
        <div className="card stat">
          <span className="stat-label">Blockchain commitment</span>
          <div><StatusBadge status={c.blockchainStatus} /></div>
          <span className="stat-sub truncate" title={c.chainTxHash ?? ''}>{c.chainTxHash ? `tx ${c.chainTxHash.slice(0, 18)}…` : 'hash registered on-chain (no personal data)'}</span>
        </div>
      </div>

      <div className="split mb-3">
        <div className="card">
          <div className="card-head"><h3>Capsule identity</h3><span className="hint">Ed25519 signed</span></div>
          <div className="card-body">
            <dl className="kv">
              <dt>Capsule ID</dt><dd><Hash value={c.id} full /></dd>
              <dt>Issuing identity</dt><dd>{c.issuedByName ?? 'API key'} <span className="tiny faint mono">{c.issuedBy ?? ''}</span></dd>
              <dt>Assigned agent</dt><dd><Link to={`/agents/${c.agentId}`}>{c.agentName ?? c.agentId}</Link></dd>
              <dt>Policy</dt><dd>{data.policy ? <>{data.policy.name} v{data.policy.version} <Link to={`/policies/${data.policy.id}`} className="small">(open)</Link></> : 'unknown'}</dd>
              <dt>Policy hash</dt><dd><Hash value={c.policyHash} full /></dd>
              <dt>Payload hash</dt><dd><Hash value={c.payloadHash} full /></dd>
              <dt>Issuer key</dt><dd className="mono small">{c.issuerKeyId}</dd>
              <dt>Signature</dt><dd><code className="hash">{c.signature}</code></dd>
              <dt>Signing public key</dt><dd><code className="hash">{c.signingPublicKey}</code></dd>
              <dt>Created</dt><dd>{fmtDate(c.createdAt)}</dd>
              <dt>Expires</dt><dd>{fmtDate(c.expiresAt)}</dd>
              <dt>Revoked</dt><dd>{c.revokedAt ? fmtDate(c.revokedAt) : 'not revoked'}</dd>
            </dl>
          </div>
        </div>

        <div className="stack">
          {c.blockchainStatus !== 'confirmed' ? (
            <Alert tone={c.blockchainStatus === 'failed' ? 'warn' : 'info'}>
              <strong>On-chain status: {c.blockchainStatus}.</strong> Enforcement does not depend on the chain. {c.blockchainStatus === 'failed' ? 'Start a chain node or check the RPC configuration, then retry.' : 'The registration transaction is being confirmed.'}
              <div className="mt-2"><Button size="sm" icon="refresh" loading={busy} onClick={() => void retryChain()}>Retry on-chain registration</Button></div>
            </Alert>
          ) : null}
          <div className="card">
            <div className="card-head"><h3>Recent receipts</h3><Link to={`/audit?capsuleId=${encodeURIComponent(c.id)}`} className="small">All receipts →</Link></div>
            {data.recentReceipts.length === 0 ? (
              <EmptyState icon="receipt" title="No executions yet" text="Receipts appear here after the agent calls permitted tools through the gateway." />
            ) : (
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th>Decision</th><th>Tool</th><th>Time</th><th>Anchored</th></tr></thead>
                  <tbody>
                    {data.recentReceipts.map((r: any) => (
                      <tr key={r.receiptId}>
                        <td><StatusBadge status={r.decision} /></td>
                        <td><Link to={`/audit?receipt=${encodeURIComponent(r.receiptId)}`} className="mono small">{r.toolName}</Link><div className="sub">{r.reason.slice(0, 70)}</div></td>
                        <td className="muted nowrap">{timeAgo(r.timestamp)}</td>
                        <td>{r.anchored ? <Badge tone="cyan">Batched</Badge> : <span className="faint">-</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="card mb-3">
        <div className="card-head"><h3>Allowed operations</h3><span className="hint">{data.permissions.length} permitted tools</span></div>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Tool</th><th>Server</th><th>Resource restrictions</th><th>Argument constraints</th><th>Human approval</th><th>Schema</th></tr></thead>
            <tbody>
              {data.permissions.map((p: any) => (
                <tr key={p.id}>
                  <td className="strong mono">{p.toolName}</td>
                  <td>{p.serverName ?? p.serverId}</td>
                  <td style={{ maxWidth: 260 }}>
                    {Object.keys(p.resourceRules ?? {}).length === 0 ? <span className="faint">none</span> : (
                      <div className="stack" style={{ gap: 3 }}>
                        {Object.entries(p.resourceRules).map(([k, v]) => (
                          <div key={k} className="small"><span className="faint">{k}:</span> <code className="hash">{Array.isArray(v) ? v.join(', ') : JSON.stringify(v)}</code></div>
                        ))}
                      </div>
                    )}
                  </td>
                  <td style={{ maxWidth: 260 }}>
                    {(p.argConstraints ?? []).length === 0 ? <span className="faint">none</span> : (
                      <div className="stack" style={{ gap: 3 }}>
                        {p.argConstraints.map((con: any, i: number) => (
                          <div key={i} className="small"><code className="hash">{con.path} {con.op}{con.value !== undefined ? ` ${JSON.stringify(con.value)}` : ''}</code></div>
                        ))}
                      </div>
                    )}
                  </td>
                  <td>{p.requiresApproval ? <Badge tone="warn">Required</Badge> : <span className="faint small">policy decides</span>}</td>
                  <td>{p.schemaApproved === false ? <Badge tone="red">Changed</Badge> : p.schemaApproved ? <Badge tone="green">Approved</Badge> : <span className="faint">unknown</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data.forbiddenOperations.length > 0 ? (
          <div className="card-foot">
            <strong className="small">Forbidden operations:</strong>{' '}
            {data.forbiddenOperations.map((f: any, i: number) => (
              <span key={i} className="tag" style={{ marginRight: 4 }}>{f.toolName}</span>
            ))}
          </div>
        ) : null}
      </div>

      <div className="split">
        <div className="card">
          <div className="card-head"><h3>Blockchain transactions</h3></div>
          {data.chainTransactions.length === 0 ? (
            <EmptyState icon="link" title="No chain transactions" text="Registration transactions for this capsule appear here." />
          ) : (
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Kind</th><th>Transaction</th><th>Status</th><th>Block</th><th>Time</th></tr></thead>
                <tbody>
                  {data.chainTransactions.map((t: any) => (
                    <tr key={t.id}>
                      <td className="small">{t.kind.replace(/_/g, ' ')}</td>
                      <td>{t.txHash ? <Hash value={t.txHash} chars={12} /> : <span className="faint">-</span>}{t.error ? <div className="sub" style={{ color: 'var(--danger)' }}>{t.error}</div> : null}</td>
                      <td><StatusBadge status={t.status} /></td>
                      <td>{t.blockNumber ?? '-'}</td>
                      <td className="muted nowrap">{timeAgo(t.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-head"><h3>Signed payload (decoded)</h3><CopyButton value={pretty(data.payload)} label="Copy JSON" /></div>
          <div className="card-body">
            <pre className="code-block" style={{ maxHeight: 320, overflow: 'auto' }}>{pretty(data.payload)}</pre>
          </div>
        </div>
      </div>

      <Modal
        open={confirmRevoke}
        onClose={() => setConfirmRevoke(false)}
        title={`Revoke ${c.title}?`}
        footer={<><Button variant="ghost" onClick={() => setConfirmRevoke(false)}>Cancel</Button><Button variant="danger" icon="ban" loading={busy} onClick={() => void revoke()}>Revoke immediately</Button></>}
      >
        <Alert tone="error">Revocation takes effect on the next gateway request. Pending approval requests for this capsule are expired, and the revocation is submitted to the CapsuleRevocationRegistry. This cannot be undone.</Alert>
      </Modal>

      <Modal
        open={Boolean(tokenModal)}
        onClose={() => setTokenModal(null)}
        title="Signed Task Capsule token"
        footer={<Button variant="primary" onClick={() => setTokenModal(null)}>Close</Button>}
      >
        <Alert tone="warn"><strong>Treat this token like a password.</strong> Anyone who has it together with an agent credential can present this capsule to the gateway. Revoke the capsule if it leaks.</Alert>
        <pre className="code-block" style={{ maxHeight: 160, overflow: 'auto' }}>{tokenModal ?? ''}</pre>
        <div className="row"><CopyButton value={tokenModal ?? ''} label="Copy token" size="default" /></div>
        <div className="small muted">Use it as <code>x-vericordon-capsule</code> (or <code>VERICORDON_CAPSULE_TOKEN</code> for the STDIO proxy).</div>
      </Modal>
    </>
  );
}
