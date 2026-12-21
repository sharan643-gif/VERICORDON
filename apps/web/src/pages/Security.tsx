import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useLive } from '../live';
import { Icon } from '../components/Icon';
import { Donut, HBarList, LineChart } from '../components/Charts';
import { Alert, Badge, Button, CopyButton, EmptyState, ErrorAlert, Hash, Loading, Modal, PageHead, Pagination, SeverityBadge, StatusBadge, fmtDate, pretty, timeAgo } from '../components/ui';

interface SecurityEvent {
  id: string;
  agentId: string | null;
  agentName: string | null;
  capsuleId: string | null;
  serverId: string | null;
  serverName: string | null;
  toolName: string | null;
  findingId: string | null;
  category: string;
  severity: string;
  detectionSource: string;
  title: string;
  description: string;
  evidence: unknown;
  remediation: string | null;
  enforcementResult: string;
  requestId: string | null;
  createdAt: string;
}

const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
const SEV_COLORS: Record<string, string> = { critical: '#e5484d', high: '#f76b15', medium: '#f5a524', low: '#3b82f6', info: '#8b949e' };

export function SecurityEvents() {
  const { version } = useLive();
  const [searchParams, setSearchParams] = useSearchParams();
  const [summary, setSummary] = useState<any>(null);
  const [data, setData] = useState<{ events: SecurityEvent[]; total: number } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [severity, setSeverity] = useState('');
  const [enforcement, setEnforcement] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<SecurityEvent | null>(null);
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<any>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const eventId = searchParams.get('event');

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
      if (severity) q.set('severity', severity);
      if (enforcement) q.set('enforcement', enforcement);
      if (search) q.set('search', search);
      const [list, sum] = await Promise.all([api(`/security/events?${q.toString()}`), api('/security/summary')]);
      setData(list);
      setSummary(sum);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [page, severity, enforcement, search]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const openEvent = useCallback(async (id: string) => {
    setAiResult(null);
    setAiError(null);
    setAiAvailable(null);
    try {
      const res = await api(`/security/events/${id}`);
      setSelected(res.event);
      setAiAvailable(Boolean(res.aiAvailable));
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => {
    if (eventId) void openEvent(eventId);
  }, [eventId, openEvent]);

  const closeEvent = () => {
    setSelected(null);
    setAiResult(null);
    setAiError(null);
    if (eventId) {
      const next = new URLSearchParams(searchParams);
      next.delete('event');
      setSearchParams(next, { replace: true });
    }
  };

  const analyze = async () => {
    if (!selected) return;
    setAiBusy(true);
    setAiError(null);
    setAiResult(null);
    try {
      const res = await api(`/security/events/${selected.id}/analyze`, { body: {} });
      setAiResult(res);
    } catch (e) {
      setAiError(errorMessage(e));
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <>
      <PageHead
        title="Security events"
        sub="Deterministic findings raised by the VeriCordon detectors and policy engine. Detection and enforcement never depend on an LLM."
        actions={<Link to="/threat-intel" className="btn btn-ghost">Threat intelligence <Icon name="arrowRight" size={14} /></Link>}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}

      {summary ? (
        <div className="grid grid-4 mb-3">
          <div className="card stat"><span className="stat-label">Total findings</span><span className="stat-value">{summary.total}</span><span className="stat-sub"><Icon name="clock" size={12} /> {summary.last24h} in the last 24h</span></div>
          <div className="card stat"><span className="stat-label">High &amp; critical</span><span className="stat-value" style={{ color: summary.incidents > 0 ? 'var(--danger)' : undefined }}>{summary.incidents}</span><span className="stat-sub">blocked automatically</span></div>
          <div className="card stat"><span className="stat-label">Denied at gateway</span><span className="stat-value">{summary.blocked}</span><span className="stat-sub">operation never executed</span></div>
          <div className="card stat">
            <span className="stat-label">By severity</span>
            <div className="row wrap" style={{ gap: 5, marginTop: 4 }}>
              {SEVERITIES.map((s) => <Badge key={s} tone={s === 'critical' ? 'red' : s === 'high' ? 'red' : s === 'medium' ? 'warn' : s === 'low' ? 'cyan' : 'gray'}>{s}: {summary.bySeverity?.[s] ?? 0}</Badge>)}
            </div>
          </div>
        </div>
      ) : null}

      <div className="card mb-3">
        <div className="card-body row wrap" style={{ gap: 10 }}>
          <select className="select" style={{ width: 160 }} value={severity} onChange={(e) => { setSeverity(e.target.value); setPage(1); }} aria-label="Filter by severity">
            <option value="">All severities</option>
            {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select className="select" style={{ width: 190 }} value={enforcement} onChange={(e) => { setEnforcement(e.target.value); setPage(1); }} aria-label="Filter by enforcement">
            <option value="">All enforcement results</option>
            <option value="blocked">blocked</option>
            <option value="approval_required">approval_required</option>
            <option value="allowed">allowed</option>
          </select>
          <div className="search grow" style={{ minWidth: 220 }}>
            <Icon name="search" />
            <input className="input" placeholder="Search title, tool or event id…" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </div>
        </div>
      </div>

      {!data ? (
        <Loading />
      ) : data.events.length === 0 ? (
        <div className="card"><EmptyState icon="shield" title="No security events match" text="Findings appear when the gateway detects prompt injection, traversal, destructive tools, SSRF, secret exposure or similar patterns." /></div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Severity</th><th>Finding</th><th>Agent</th><th>Tool</th><th>Detector</th><th>Enforcement</th><th>Time</th><th /></tr></thead>
              <tbody>
                {data.events.map((e) => (
                  <tr key={e.id} className="clickable" onClick={() => void openEvent(e.id)}>
                    <td><SeverityBadge severity={e.severity} /></td>
                    <td style={{ maxWidth: 360 }}>
                      <div className="strong">{e.title}</div>
                      <div className="sub mono">{e.id} · {e.category}</div>
                    </td>
                    <td>{e.agentName ?? <span className="faint">-</span>}</td>
                    <td className="mono small">{e.toolName ?? '-'}</td>
                    <td className="small muted">{e.detectionSource}</td>
                    <td><StatusBadge status={e.enforcementResult} /></td>
                    <td className="muted nowrap">{timeAgo(e.createdAt)}</td>
                    <td className="right"><Icon name="chevronRight" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} limit={20} total={data.total} onPage={setPage} />
        </div>
      )}

      <Modal open={Boolean(selected)} onClose={closeEvent} title={selected?.title ?? 'Security event'} wide footer={<Button variant="ghost" onClick={closeEvent}>Close</Button>}>
        {selected ? (
          <div className="stack">
            <div className="row wrap">
              <SeverityBadge severity={selected.severity} />
              <StatusBadge status={selected.enforcementResult} />
              <Badge tone="gray" plain>{selected.category}</Badge>
              <span className="small muted">{fmtDate(selected.createdAt)}</span>
            </div>
            <p className="small" style={{ margin: 0 }}>{selected.description}</p>
            <dl className="kv">
              <dt>Event ID</dt><dd><Hash value={selected.id} full /></dd>
              <dt>Detector</dt><dd>{selected.detectionSource}{selected.findingId ? ` · ${selected.findingId}` : ''}</dd>
              <dt>Agent</dt><dd>{selected.agentId ? <Link to={`/agents/${selected.agentId}`}>{selected.agentName ?? selected.agentId}</Link> : <span className="faint">-</span>}</dd>
              <dt>Task Capsule</dt><dd>{selected.capsuleId ? <Link to={`/capsules/${selected.capsuleId}`} className="mono small">{selected.capsuleId}</Link> : <span className="faint">-</span>}</dd>
              <dt>Tool / server</dt><dd><span className="mono small">{selected.toolName ?? '-'}</span> on {selected.serverName ?? selected.serverId ?? '-'}</dd>
              <dt>Request ID</dt><dd className="mono small">{selected.requestId ?? '-'}</dd>
              <dt>Enforcement</dt><dd><StatusBadge status={selected.enforcementResult} /> <span className="small muted">decided deterministically before any LLM</span></dd>
            </dl>
            <div>
              <div className="row-between mb-1"><span className="label">Evidence</span><CopyButton value={pretty(selected.evidence)} label="Copy" /></div>
              <pre className="code-block" style={{ maxHeight: 220, overflow: 'auto' }}>{pretty(selected.evidence)}</pre>
            </div>
            {selected.remediation ? (
              <div>
                <div className="label mb-1">Recommended remediation</div>
                <div className="alert"><span>{selected.remediation}</span></div>
              </div>
            ) : null}

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
              <div className="row-between mb-2 wrap">
                <div>
                  <div className="label">AI analyst (advisory only)</div>
                  <div className="tiny faint">Explains the finding. Its output is never used to allow or deny an operation.</div>
                </div>
                <Button size="sm" icon="sparkles" loading={aiBusy} disabled={aiAvailable === false} onClick={() => void analyze()}>Analyze with AI</Button>
              </div>
              {aiAvailable === false ? (
                <Alert tone="info">The AI analyst is not configured on this API server. Set <code>GEMINI_API_KEY</code> to enable it. Deterministic detection and enforcement work without it.</Alert>
              ) : null}
              {aiError ? <Alert tone="error">{aiError}</Alert> : null}
              {aiResult ? (
                <div className="stack" style={{ gap: 8 }}>
                  <Alert tone="ok">{aiResult.explanation}</Alert>
                  {aiResult.likelyCause ? <div className="small"><strong>Likely cause:</strong> {aiResult.likelyCause}</div> : null}
                  {aiResult.recommendedActions?.length ? (
                    <div>
                      <div className="label mb-1">Recommended actions</div>
                      <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{aiResult.recommendedActions.map((a: string, i: number) => <li key={i}>{a}</li>)}</ul>
                    </div>
                  ) : null}
                  <div className="tiny faint">Model: {aiResult.model ?? 'n/a'} · confidence: {aiResult.confidence ?? 'n/a'} · {aiResult.note ?? 'Advisory only.'}</div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}

const SEV_SERIES = [
  { key: 'critical', label: 'Critical', color: SEV_COLORS.critical },
  { key: 'high', label: 'High', color: SEV_COLORS.high },
  { key: 'medium', label: 'Medium', color: SEV_COLORS.medium },
  { key: 'low', label: 'Low', color: SEV_COLORS.low },
  { key: 'info', label: 'Info', color: SEV_COLORS.info },
];

export function ThreatIntel() {
  const { version } = useLive();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try {
      const res = await api('/security/threat-intel');
      setData(res);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, version]);

  if (error && !data) return <><ErrorAlert error={error} /></>;
  if (!data) return <Loading />;

  const trendData = (data.trend ?? []).map((t: any) => ({ label: t.day.slice(5), values: { count: t.count, incidents: t.incidents } }));
  const donutSegments = SEVERITIES.map((s) => ({ label: s, value: data.bySeverity?.[s] ?? 0, color: SEV_COLORS[s] }));
  const hasEvents = (data.categories?.length ?? 0) > 0;

  return (
    <>
      <PageHead title="Threat intelligence" sub="Local detection coverage and observed findings for your organisation. Computed from your own security events only - no external feed and no invented data." />
      {!hasEvents ? (
        <div className="card"><EmptyState icon="radar" title="No threat intelligence yet" text="Once agents start calling tools through the gateway, findings are aggregated here by technique, tool, agent, detector and day." action={<Link to="/mcp" className="btn btn-primary btn-sm">Open MCP integrations</Link>} /></div>
      ) : (
        <>
          <div className="grid grid-3 mb-3">
            <div className="card"><div className="card-head"><h3>Severity distribution</h3></div><div className="card-body"><Donut segments={donutSegments} /></div></div>
            <div className="card" style={{ gridColumn: 'span 2' }}>
              <div className="card-head"><h3>Findings trend (14 days)</h3></div>
              <div className="card-body">
                {trendData.length ? (
                  <LineChart
                    data={trendData}
                    series={[
                      { key: 'count', label: 'All findings', color: '#3b82f6' },
                      { key: 'incidents', label: 'High / critical', color: '#e5484d' },
                    ]}
                  />
                ) : <div className="faint small">No findings in the last 14 days.</div>}
              </div>
            </div>
          </div>

          <div className="card mb-3">
            <div className="card-head"><h3>Detected techniques</h3><span className="hint">{data.categories.length} technique{data.categories.length === 1 ? '' : 's'} observed</span></div>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Technique</th><th>Category</th><th>Findings</th><th>Blocked</th><th>Last seen</th></tr></thead>
                <tbody>
                  {data.categories.map((c: any) => (
                    <tr key={c.category}>
                      <td style={{ maxWidth: 340 }}><div className="strong">{c.technique?.name ?? c.category}</div><div className="sub" style={{ whiteSpace: 'normal' }}>{c.technique?.description}</div></td>
                      <td><Badge tone="gray" plain>{c.category}</Badge></td>
                      <td className="strong">{c.count}</td>
                      <td>{c.blocked}</td>
                      <td className="muted nowrap">{timeAgo(c.lastSeen)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-3 mb-3">
            <div className="card"><div className="card-head"><h3>Top targeted tools</h3></div><div className="card-body"><HBarList items={data.topTools.map((t: any) => ({ label: t.toolName, value: t.count, hint: `${t.blocked} denied` }))} /></div></div>
            <div className="card"><div className="card-head"><h3>Agents with most findings</h3></div><div className="card-body"><HBarList items={data.topAgents.map((a: any) => ({ label: a.agentName, value: a.count, hint: `${a.incidents} high/critical` }))} color="#f76b15" /></div></div>
            <div className="card"><div className="card-head"><h3>Detectors triggered</h3></div><div className="card-body"><HBarList items={data.detectors.map((d: any) => ({ label: d.source, value: d.count }))} color="#8b5cf6" /></div></div>
          </div>

          <div className="card">
            <div className="card-head"><h3>Detection coverage</h3></div>
            <div className="card-body">
              <div className="grid grid-2">
                {[
                  ['prompt_injection', 'Prompt injection patterns in tool arguments'],
                  ['secret_exposure', 'Secrets and credential formats in arguments (redacted before storage)'],
                  ['credential_access', 'Access to .env, SSH keys, cloud credential stores'],
                  ['suspicious_path', 'Sensitive OS paths (/etc/shadow, /proc, system directories)'],
                  ['path_traversal', 'Parent-directory traversal and encoded traversal'],
                  ['dangerous_shell', 'Destructive shell commands (rm -rf, curl | sh, reverse shells)'],
                  ['destructive_operation', 'Destructive tool names and arguments (delete, drop, truncate, force push)'],
                  ['suspicious_network', 'Dangerous URL schemes (file:, gopher:, data:)'],
                  ['ssrf', 'Loopback, private networks and cloud metadata endpoints'],
                  ['tool_description_manipulation', 'Tool poisoning instructions or hidden Unicode in tool descriptions'],
                  ['tool_schema_change', 'Tool input schema changed after approval'],
                  ['unusual_execution_sequence', 'Bursts of denied calls or execution anomalies'],
                ].map(([id, text]) => (
                  <div key={id} className="row small" style={{ gap: 8, alignItems: 'flex-start', padding: '6px 0' }}>
                    <span className="stat-icon green" style={{ width: 24, height: 24, flex: '0 0 24px' }}><Icon name="check" size={12} /></span>
                    <div><div className="strong mono small">{id}</div><div className="tiny faint">{text}</div></div>
                  </div>
                ))}
              </div>
              <div className="tiny faint mt-2">Detectors are deterministic local rules. They raise findings; the policy engine and gateway decide enforcement. No data leaves your deployment for detection.</div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
