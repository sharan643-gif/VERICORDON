import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useLive } from '../live';
import { Icon } from '../components/Icon';
import { Alert, Badge, Button, CopyButton, EmptyState, ErrorAlert, Field, Hash, Loading, Modal, PageHead, StatusBadge, fmtDate, pretty, timeAgo, useToast } from '../components/ui';

interface ServerRow {
  id: string;
  name: string;
  description: string;
  transport: 'stdio' | 'http';
  command: string | null;
  args: string[];
  envKeys: string[];
  cwd: string | null;
  url: string | null;
  headerKeys: string[];
  containerImage: string | null;
  status: string;
  healthStatus: string | null;
  lastHealthAt: string | null;
  lastError: string | null;
  toolCount?: number;
  createdAt: string;
}

function parseLines(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

function parseKeyValues(lines: string[], sep: '=' | ':'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of lines) {
    const i = line.indexOf(sep);
    if (i <= 0) throw new Error(`Invalid line "${line}". Expected KEY${sep}VALUE.`);
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

export function McpServers() {
  const [servers, setServers] = useState<ServerRow[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [showNew, setShowNew] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    description: '',
    transport: 'stdio' as 'stdio' | 'http',
    command: '',
    args: '',
    env: '',
    cwd: '',
    containerImage: '',
    url: '',
    headers: '',
  });
  const { version } = useLive();
  const { push } = useToast();
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const res = await api('/mcp-servers');
      setServers(res.servers);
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
    setBusy('create');
    try {
      const body: Record<string, unknown> = { name: form.name, description: form.description, transport: form.transport };
      if (form.transport === 'stdio') {
        body.command = form.command;
        body.args = parseLines(form.args);
        if (form.cwd.trim()) body.cwd = form.cwd.trim();
        if (form.containerImage.trim()) body.containerImage = form.containerImage.trim();
        const env = parseKeyValues(parseLines(form.env), '=');
        if (Object.keys(env).length) body.env = env;
      } else {
        body.url = form.url;
        const headers = parseKeyValues(parseLines(form.headers), ':');
        if (Object.keys(headers).length) body.headers = headers;
      }
      const res = await api('/mcp-servers', { body });
      setShowNew(false);
      setForm({ name: '', description: '', transport: 'stdio', command: '', args: '', env: '', cwd: '', containerImage: '', url: '', headers: '' });
      push({ title: 'MCP server registered', message: 'Run "Discover tools" to inspect its tools and pin their schemas.' });
      navigate(`/mcp/${res.server.id}`);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const test = async (s: ServerRow) => {
    setBusy(`test:${s.id}`);
    try {
      const res = await api(`/mcp-servers/${s.id}/test`, { body: {} });
      if (res.ok) push({ title: 'Connection healthy', message: `${s.name}: ${res.toolCount} tools in ${res.latencyMs}ms` });
      else push({ title: 'Connection failed', message: res.error, tone: 'error' });
      await load();
    } catch (err) {
      push({ title: 'Connection test failed', message: errorMessage(err), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const discover = async (s: ServerRow) => {
    setBusy(`disc:${s.id}`);
    try {
      const res = await api(`/mcp-servers/${s.id}/discover`, { body: {} });
      push({ title: 'Discovery complete', message: `${res.discovered} tools (${res.added} new, ${res.changed} changed, ${res.unchanged} unchanged)`, tone: res.changed > 0 ? 'warn' : 'ok' });
      await load();
    } catch (err) {
      push({ title: 'Discovery failed', message: errorMessage(err), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHead
        title="MCP integrations"
        sub="MCP servers your agents can reach through the security gateway. Tools are discovered and schema-pinned before they can be permitted."
        actions={<Button icon="plus" variant="primary" onClick={() => setShowNew(true)}>Connect server</Button>}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}
      {!servers ? (
        <Loading />
      ) : servers.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="plug"
            title="No MCP servers connected"
            text="Connect a STDIO or Streamable HTTP MCP server. VeriCordon starts it (or calls it) from the gateway only, and every tools/call is checked first."
            action={<Button variant="primary" icon="plus" onClick={() => setShowNew(true)}>Connect server</Button>}
          />
        </div>
      ) : (
        <div className="grid grid-2">
          {servers.map((s) => (
            <div className="card" key={s.id}>
              <div className="card-head">
                <div className="row" style={{ gap: 10, minWidth: 0 }}>
                  <span className="stat-icon cyan"><Icon name={s.transport === 'http' ? 'globe' : 'terminal'} size={15} /></span>
                  <div style={{ minWidth: 0 }}>
                    <h3 className="truncate">{s.name}</h3>
                    <div className="tiny faint mono">{s.id}</div>
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <Badge tone="gray" plain>{s.transport.toUpperCase()}</Badge>
                  <StatusBadge status={s.healthStatus ?? 'unconfigured'} />
                </div>
              </div>
              <div className="card-body stack" style={{ gap: 10 }}>
                {s.description ? <p className="small muted">{s.description}</p> : null}
                <div className="small mono muted truncate" title={s.transport === 'http' ? s.url ?? '' : `${s.command ?? ''} ${(s.args ?? []).join(' ')}`}>
                  {s.transport === 'http' ? s.url : `${s.command ?? ''} ${(s.args ?? []).join(' ')}`}
                </div>
                {s.lastError ? <Alert tone="error"><span className="small">{s.lastError}</span></Alert> : null}
                <div className="row-between small muted">
                  <span>{s.toolCount ?? 0} discovered tools</span>
                  <span>checked {timeAgo(s.lastHealthAt)}</span>
                </div>
              </div>
              <div className="card-foot row wrap" style={{ justifyContent: 'space-between' }}>
                <div className="row wrap">
                  <Button size="sm" icon="zap" loading={busy === `test:${s.id}`} onClick={() => void test(s)}>Test</Button>
                  <Button size="sm" icon="refresh" loading={busy === `disc:${s.id}`} onClick={() => void discover(s)}>Discover tools</Button>
                </div>
                <Link to={`/mcp/${s.id}`} className="btn btn-sm btn-ghost">Manage <Icon name="chevronRight" size={13} /></Link>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={showNew}
        onClose={() => setShowNew(false)}
        title="Connect an MCP server"
        wide
        footer={<><Button variant="ghost" onClick={() => setShowNew(false)}>Cancel</Button><Button variant="primary" loading={busy === 'create'} icon="plug" onClick={(e) => void create(e as any)}>Register server</Button></>}
      >
        <form className="stack" onSubmit={create}>
          {formError ? <Alert tone="error">{formError}</Alert> : null}
          <div className="form-row">
            <Field label="Server name" required>
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="docs-github" required autoFocus />
            </Field>
            <Field label="Transport" required>
              <div className="pills" style={{ marginTop: 3 }}>
                <button type="button" className={`pill${form.transport === 'stdio' ? ' active' : ''}`} onClick={() => setForm({ ...form, transport: 'stdio' })}>STDIO</button>
                <button type="button" className={`pill${form.transport === 'http' ? ' active' : ''}`} onClick={() => setForm({ ...form, transport: 'http' })}>Streamable HTTP</button>
              </div>
            </Field>
          </div>
          <Field label="Description">
            <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What does this server expose?" />
          </Field>

          {form.transport === 'stdio' ? (
            <>
              <div className="form-row">
                <Field label="Command" help="Executable started by the gateway (not by the browser)." required>
                  <input className="input code" value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="node" required />
                </Field>
                <Field label="Working directory" help="Optional. Leave empty for the gateway working directory.">
                  <input className="input code" value={form.cwd} onChange={(e) => setForm({ ...form, cwd: e.target.value })} placeholder="/path/to/server" />
                </Field>
              </div>
              <Field label="Arguments" help="One argument per line.">
                <textarea className="textarea code" rows={3} value={form.args} onChange={(e) => setForm({ ...form, args: e.target.value })} placeholder={'/path/to/mcp-server.js\n--verbose'} />
              </Field>
              <div className="form-row">
                <Field label="Environment variables" help="One KEY=VALUE per line. Stored encrypted at rest and never shown again.">
                  <textarea className="textarea code" rows={2} value={form.env} onChange={(e) => setForm({ ...form, env: e.target.value })} placeholder="API_TOKEN=..." />
                </Field>
                <Field label="Container image (optional)" help="When set, the STDIO server runs in Docker with networking disabled instead of on the host.">
                  <input className="input code" value={form.containerImage} onChange={(e) => setForm({ ...form, containerImage: e.target.value })} placeholder="ghcr.io/acme/mcp-server:1.2.3" />
                </Field>
              </div>
              <Alert tone="warn">
                A STDIO server launched directly runs as a host process with the gateway's user rights. <strong>Proxying does not sandbox a malicious process.</strong> Use a container image for OS-level isolation, and connect remote servers over HTTP where possible.
              </Alert>
            </>
          ) : (
            <>
              <Field label="Endpoint URL" help="Streamable HTTP MCP endpoint (POST JSON-RPC 2.0)." required>
                <input className="input code" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://mcp.example.com/mcp" required />
              </Field>
              <Field label="Request headers" help="One 'Header-Name: value' per line. Stored encrypted at rest and never shown again.">
                <textarea className="textarea code" rows={3} value={form.headers} onChange={(e) => setForm({ ...form, headers: e.target.value })} placeholder="Authorization: Bearer ..." />
              </Field>
            </>
          )}
        </form>
      </Modal>
    </>
  );
}

const CLIENT_TABS = [
  { id: 'generic', label: 'Generic HTTP' },
  { id: 'claude-desktop', label: 'Claude Desktop (proxy)' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'vscode', label: 'VS Code' },
];

export function McpServerDetail() {
  const { id } = useParams();
  const { version } = useLive();
  const { push } = useToast();
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [expandedTool, setExpandedTool] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [client, setClient] = useState('generic');
  const [clientConfig, setClientConfig] = useState<any>(null);
  const [clientError, setClientError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api(`/mcp-servers/${id}`);
      setData(res);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load, version]);

  useEffect(() => {
    let cancelled = false;
    setClientError(null);
    api(`/mcp-servers/${id}/client-config?client=${encodeURIComponent(client)}`)
      .then((r) => {
        if (!cancelled) setClientConfig(r);
      })
      .catch((e) => {
        if (!cancelled) setClientError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [id, client, version]);

  const test = async () => {
    setBusy('test');
    try {
      const res = await api(`/mcp-servers/${id}/test`, { body: {} });
      if (res.ok) push({ title: 'Connection healthy', message: `${res.toolCount} tools in ${res.latencyMs}ms` });
      else push({ title: 'Connection failed', message: res.error, tone: 'error' });
      await load();
    } catch (e) {
      push({ title: 'Connection test failed', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const discover = async () => {
    setBusy('discover');
    try {
      const res = await api(`/mcp-servers/${id}/discover`, { body: {} });
      push({ title: 'Discovery complete', message: `${res.discovered} tools (${res.added} new, ${res.changed} changed, ${res.unchanged} unchanged)`, tone: res.changed > 0 ? 'warn' : 'ok' });
      await load();
    } catch (e) {
      push({ title: 'Discovery failed', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const approve = async (toolId: string) => {
    setBusy(`approve:${toolId}`);
    try {
      await api(`/mcp-servers/${id}/tools/${toolId}/approve`, { body: {} });
      push({ title: 'Tool schema approved', message: 'New calls use the approved schema hash.' });
      await load();
    } catch (e) {
      push({ title: 'Approval failed', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('delete');
    try {
      await api(`/mcp-servers/${id}`, { method: 'DELETE' });
      navigate('/mcp');
    } catch (e) {
      push({ title: 'Delete failed', message: errorMessage(e), tone: 'error' });
      setConfirmDelete(false);
    } finally {
      setBusy(null);
    }
  };

  if (error && !data) return <><div className="breadcrumb"><Link to="/mcp">MCP integrations</Link> /</div><ErrorAlert error={error} /></>;
  if (!data) return <Loading />;
  const s: ServerRow = data.server;

  return (
    <>
      <div className="breadcrumb"><Link to="/mcp">MCP integrations</Link> / <span className="mono">{s.id}</span></div>
      <PageHead
        title={s.name}
        sub={s.description || 'MCP server connected to the VeriCordon security gateway.'}
        actions={<>
          <Button icon="zap" loading={busy === 'test'} onClick={() => void test()}>Test connection</Button>
          <Button icon="refresh" loading={busy === 'discover'} onClick={() => void discover()}>Discover tools</Button>
          <Button icon="trash" variant="danger" onClick={() => setConfirmDelete(true)}>Delete</Button>
        </>}
      />

      <div className="split mb-3">
        <div className="card">
          <div className="card-head">
            <h3>Connection</h3>
            <div className="row" style={{ gap: 6 }}><Badge tone="gray" plain>{s.transport.toUpperCase()}</Badge><StatusBadge status={s.healthStatus ?? 'unconfigured'} /></div>
          </div>
          <div className="card-body">
            <dl className="kv">
              <dt>Server ID</dt><dd><Hash value={s.id} full /></dd>
              {s.transport === 'stdio' ? (
                <>
                  <dt>Command</dt><dd className="mono small">{s.command} {(s.args ?? []).join(' ')}</dd>
                  <dt>Working directory</dt><dd className="mono small">{s.cwd || '(gateway default)'}</dd>
                  <dt>Environment keys</dt><dd>{s.envKeys.length ? s.envKeys.map((k) => <span className="tag" key={k} style={{ marginRight: 4 }}>{k}</span>) : <span className="faint">none</span>}</dd>
                  <dt>Container isolation</dt><dd>{s.containerImage ? <span className="mono small">{s.containerImage}</span> : <span className="muted">off (host process)</span>}</dd>
                </>
              ) : (
                <>
                  <dt>Endpoint URL</dt><dd className="mono small" style={{ wordBreak: 'break-all' }}>{s.url}</dd>
                  <dt>Header keys</dt><dd>{s.headerKeys.length ? s.headerKeys.map((k) => <span className="tag" key={k} style={{ marginRight: 4 }}>{k}</span>) : <span className="faint">none</span>}</dd>
                </>
              )}
              <dt>Last health check</dt><dd>{s.lastHealthAt ? `${fmtDate(s.lastHealthAt)} (${timeAgo(s.lastHealthAt)})` : 'never'}</dd>
              <dt>Registered</dt><dd>{fmtDate(s.createdAt)}</dd>
            </dl>
            {s.lastError ? <div className="mt-3"><Alert tone="error">{s.lastError}</Alert></div> : null}
          </div>
        </div>

        <div className="card">
          <div className="card-head"><h3>MCP client configuration</h3><span className="hint">Gateway: POST /mcp</span></div>
          <div className="card-body stack">
            <div className="pills" style={{ flexWrap: 'wrap' }}>
              {CLIENT_TABS.map((t) => (
                <button key={t.id} className={`pill${client === t.id ? ' active' : ''}`} onClick={() => setClient(t.id)}>{t.label}</button>
              ))}
            </div>
            {clientError ? <Alert tone="error">{clientError}</Alert> : null}
            {clientConfig ? (
              <>
                <div style={{ position: 'relative' }}>
                  <pre className="code-block" style={{ maxHeight: 300, overflow: 'auto' }}>{JSON.stringify(clientConfig.config, null, 2)}</pre>
                  <div style={{ position: 'absolute', top: 6, right: 6 }}><CopyButton value={JSON.stringify(clientConfig.config, null, 2)} label="Copy" /></div>
                </div>
                <div className="stack" style={{ gap: 6 }}>
                  {(clientConfig.notes ?? []).map((n: string, i: number) => (
                    <div className="small muted" key={i}>• {n}</div>
                  ))}
                </div>
              </>
            ) : !clientError ? <Loading label="Generating configuration…" /> : null}
            <Alert tone="info">
              These snippets are generated from the real gateway endpoint. Clients must support Streamable HTTP with custom headers, or use the included STDIO proxy. Placeholder tokens must be replaced with a real agent token and Task Capsule token.
            </Alert>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Discovered tools</h3>
          <span className="hint">{data.tools.length} tools · schema hashes are pinned at discovery</span>
        </div>
        {data.tools.length === 0 ? (
          <EmptyState icon="refresh" title="No tools discovered yet" text="Run discovery to fetch tools/list from this server and pin every input schema." action={<Button size="sm" variant="primary" icon="refresh" loading={busy === 'discover'} onClick={() => void discover()}>Discover tools</Button>} />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Tool</th><th>Version</th><th>Schema status</th><th>Schema hash</th><th /></tr></thead>
              <tbody>
                {data.tools.map((t: any) => (
                  <Fragment key={t.id}>
                    <tr>
                      <td style={{ maxWidth: 420 }}>
                        <div className="strong mono">{t.name}</div>
                        <div className="sub" style={{ whiteSpace: 'normal' }}>{t.description || 'No description.'}</div>
                      </td>
                      <td>v{t.version}</td>
                      <td>
                        {t.changed ? <Badge tone="red">Changed - blocked</Badge> : t.approved ? <Badge tone="green">Approved</Badge> : <Badge tone="warn">Not approved</Badge>}
                      </td>
                      <td><code className="hash">{t.schemaHash.slice(0, 16)}…</code></td>
                      <td className="right nowrap">
                        <Button size="sm" variant="ghost" icon={expandedTool === t.id ? 'x' : 'eye'} onClick={() => setExpandedTool(expandedTool === t.id ? null : t.id)}>{expandedTool === t.id ? 'Hide' : 'Schema'}</Button>
                        {t.changed ? <Button size="sm" variant="primary" loading={busy === `approve:${t.id}`} onClick={() => void approve(t.id)}>Approve schema</Button> : null}
                      </td>
                    </tr>
                    {expandedTool === t.id ? (
                      <tr>
                        <td colSpan={5} style={{ background: 'var(--bg-elev-2)', padding: '12px 16px' }}>
                          <div className="small muted mb-2">Input schema (untrusted server metadata - never executed):</div>
                          <pre className="code-block" style={{ maxHeight: 260, overflow: 'auto' }}>{pretty(t.inputSchema)}</pre>
                          <div className="row wrap mt-2 small muted">
                            <span>Current: <code className="hash">{t.schemaHash}</code></span>
                            <span>Approved: <code className="hash">{t.approvedSchemaHash ?? 'none'}</code></span>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${s.name}?`}
        footer={<><Button variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button><Button variant="danger" icon="trash" loading={busy === 'delete'} onClick={() => void remove()}>Delete server</Button></>}
      >
        <Alert tone="error">Deleting this server removes its stored tools and connection configuration. Revoke any active Task Capsules that use it first. Existing receipts stay in the ledger.</Alert>
      </Modal>
    </>
  );
}
