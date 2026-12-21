import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useLive } from '../live';
import { Icon } from '../components/Icon';
import { StackedBarChart, LineChart } from '../components/Charts';
import { Alert, Button, EmptyState, ErrorAlert, Loading, PageHead, SeverityBadge, StatusBadge, fmtShort, timeAgo } from '../components/ui';

interface Summary {
  metrics: Record<string, number>;
  recentActivity: any[];
  decisionSeries: { day: string; allowed: number; denied: number; approval: number }[];
  eventSeries: { day: string; count: number; incidents: number }[];
  recentEvents: any[];
  blockchain: { available: boolean; mode: string; chainId: number; blockNumber: number | null; receiptsAnchored: number; batchesAnchored: number; batchesPending: number; batchesFailed: number };
  onboarding: Record<string, boolean>;
}

export default function Dashboard() {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(true);
  const { version } = useLive();
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const res = await api<Summary>('/dashboard/summary');
      setData(res);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, version]);

  const chainAction = async (path: string, label: string) => {
    setBusy(label);
    try {
      await api(path, { body: {} });
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  if (error && !data) return <><PageHead title="Dashboard" /><ErrorAlert error={error} /></>;
  if (!data) return <Loading label="Loading dashboard from the backend…" />;

  const m = data.metrics;
  const o = data.onboarding;
  const steps = [
    { label: 'Register an AI agent', done: o.hasAgent, to: '/agents' },
    { label: 'Connect an MCP server', done: o.hasServer, to: '/mcp' },
    { label: 'Discover tools', done: o.hasTools, to: '/mcp' },
    { label: 'Issue a Task Capsule', done: o.hasCapsule, to: '/capsules/new' },
    { label: 'Run a mediated tool call', done: o.hasExecution, to: '/docs' },
    { label: 'Anchor a receipt', done: o.hasAnchoredReceipt, to: '/blockchain' },
  ];
  const completed = steps.filter((s) => s.done).length;
  const allDone = completed === steps.length;

  const stats = [
    { label: 'Registered agents', value: m.registeredAgents, sub: `${m.activeAgents} active`, icon: 'bot', tone: 'cyan', to: '/agents' },
    { label: 'Connected MCP servers', value: m.mcpServers, sub: `${m.healthyServers} healthy · ${m.discoveredTools} tools`, icon: 'plug', tone: 'cyan', to: '/mcp' },
    { label: 'Active Task Capsules', value: m.activeCapsules, sub: `${m.totalCapsules} issued in total`, icon: 'key', tone: 'accent', to: '/capsules' },
    { label: 'Blocked operations', value: m.blockedOperations, sub: `${m.allowedOperations} allowed`, icon: 'ban', tone: 'danger', to: '/audit' },
    { label: 'Pending approvals', value: m.pendingApprovals, sub: 'waiting for a human decision', icon: 'checkSquare', tone: 'warn', to: '/approvals' },
    { label: 'Security incidents', value: m.securityIncidents, sub: `${m.policyViolations} policy violations`, icon: 'alert', tone: 'danger', to: '/security' },
  ];

  const anchoredPct = m.receiptsAnchored + m.receiptsUnbatched > 0 ? Math.round((m.receiptsAnchored / Math.max(1, m.receiptsAnchored + m.receiptsUnbatched)) * 100) : 0;

  return (
    <>
      <PageHead
        title="Dashboard"
        sub="Live security posture for your organisation. Every number comes from database records."
        actions={<>
          <Button icon="refresh" variant="ghost" size="sm" onClick={() => void load()}>Refresh</Button>
          <Button icon="plus" variant="primary" onClick={() => navigate('/capsules/new')}>New Task Capsule</Button>
        </>}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}

      {showOnboarding && !allDone ? (
        <div className="card card-pad onboarding mb-4">
          <div className="row-between mb-3">
            <div>
              <h3>Get your first agent under control</h3>
              <p className="muted small mt-1">{completed} of {steps.length} steps complete. Each step uses real backend features - nothing here is simulated.</p>
            </div>
            <Button variant="ghost" size="sm" icon="x" onClick={() => setShowOnboarding(false)}>Dismiss</Button>
          </div>
          <div className="onboard-steps">
            {steps.map((s, i) => (
              <Link key={s.label} to={s.to} className={`onboard-step${s.done ? ' done' : ''}`} style={{ textDecoration: 'none' }}>
                <span className="step-num">{s.done ? <Icon name="check" size={11} /> : i + 1}</span>
                <span>{s.label}</span>
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      <div className="grid grid-6 mb-3">
        {stats.map((s) => (
          <Link to={s.to} key={s.label} className="card stat clickable" style={{ textDecoration: 'none', color: 'inherit' }}>
            <div className="stat-top">
              <span className="stat-label">{s.label}</span>
              <span className={`stat-icon ${s.tone}`}><Icon name={s.icon} size={15} /></span>
            </div>
            <span className="stat-value">{s.value}</span>
            <span className="stat-sub">{s.sub}</span>
          </Link>
        ))}
      </div>

      <div className="split mb-3">
        <div className="card">
          <div className="card-head">
            <h3>Execution decisions - last 7 days</h3>
            <span className="hint">{m.executions24h} executions in the last 24h</span>
          </div>
          <div className="card-body">
            {data.decisionSeries.some((d) => d.allowed + d.denied + d.approval > 0) ? (
              <StackedBarChart
                data={data.decisionSeries.map((d) => ({ label: d.day.slice(5), values: { allowed: d.allowed, denied: d.denied, approval: d.approval } }))}
                series={[
                  { key: 'allowed', label: 'Allowed', color: '#2fd6a3' },
                  { key: 'denied', label: 'Denied', color: '#fb5b6e' },
                  { key: 'approval', label: 'Approval required', color: '#f5a524' },
                ]}
              />
            ) : (
              <EmptyState icon="activity" title="No executions yet" text="Send a tool call through the security gateway to see decisions here." action={<Link className="btn btn-sm" to="/docs">Open integration guide</Link>} />
            )}
          </div>
        </div>
        <div className="card">
          <div className="card-head">
            <h3>Security events - last 7 days</h3>
            <span className="hint">{m.events24h} events in the last 24h</span>
          </div>
          <div className="card-body">
            {data.eventSeries.some((d) => d.count > 0) ? (
              <LineChart
                data={data.eventSeries.map((d) => ({ label: d.day.slice(5), values: { count: d.count, incidents: d.incidents } }))}
                series={[
                  { key: 'count', label: 'All events', color: '#4cc9f0' },
                  { key: 'incidents', label: 'High / critical', color: '#fb5b6e' },
                ]}
              />
            ) : (
              <EmptyState icon="shield" title="No security events yet" text="Deterministic findings and blocked calls will appear here." />
            )}
          </div>
        </div>
      </div>

      <div className="split mb-3">
        <div className="card">
          <div className="card-head">
            <h3>Recent execution activity</h3>
            <Link to="/audit" className="small">Open audit ledger →</Link>
          </div>
          {data.recentActivity.length === 0 ? (
            <EmptyState icon="receipt" title="No mediated executions yet" text="Once an agent calls a tool through the gateway, signed receipts appear here." />
          ) : (
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Decision</th><th>Tool</th><th>Agent</th><th>Time</th><th>Receipt</th></tr></thead>
                <tbody>
                  {data.recentActivity.map((r) => (
                    <tr key={r.receiptId} className="clickable" onClick={() => navigate(`/audit?receipt=${encodeURIComponent(r.receiptId)}`)}>
                      <td><StatusBadge status={r.decision} /></td>
                      <td><span className="strong">{r.toolName}</span><div className="sub">{r.serverName ?? 'unknown server'}</div></td>
                      <td>{r.agentName ?? <span className="faint">unknown</span>}</td>
                      <td className="nowrap muted" title={r.timestamp}>{timeAgo(r.timestamp)}</td>
                      <td><code className="hash">{String(r.receiptId).slice(0, 12)}…</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head">
              <h3>Recent security events</h3>
              <Link to="/security" className="small">All events →</Link>
            </div>
            {data.recentEvents.length === 0 ? (
              <EmptyState icon="shield" title="No security events" text="Findings and blocked operations show up here in real time." />
            ) : (
              <div className="stack" style={{ gap: 0 }}>
                {data.recentEvents.map((e) => (
                  <Link key={e.id} to={`/security?event=${encodeURIComponent(e.id)}`} style={{ textDecoration: 'none', color: 'inherit', padding: '11px 18px', borderBottom: '1px solid var(--border)' }}>
                    <div className="row-between">
                      <span className="row" style={{ gap: 8 }}><SeverityBadge severity={e.severity} /><span className="small strong truncate">{e.title}</span></span>
                      <span className="tiny faint nowrap">{timeAgo(e.createdAt)}</span>
                    </div>
                    <div className="tiny faint mt-1">{e.category} · {e.enforcementResult}</div>
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-head">
              <h3>Blockchain anchoring</h3>
              <StatusBadge status={data.blockchain.mode} />
            </div>
            <div className="card-body stack" style={{ gap: 12 }}>
              <div className="row-between">
                <span className="muted small">Chain</span>
                <span className="small mono">chain {data.blockchain.chainId}{data.blockchain.blockNumber !== null ? ` · block ${data.blockchain.blockNumber}` : ''}</span>
              </div>
              <div>
                <div className="row-between small mb-2">
                  <span className="muted">Allow receipts anchored on-chain</span>
                  <span className="strong">{m.receiptsAnchored} / {m.receiptsAnchored + m.receiptsUnbatched}</span>
                </div>
                <div className="progress"><span style={{ width: `${anchoredPct}%` }} /></div>
              </div>
              <div className="row-between small">
                <span className="muted">Batches anchored / pending / failed</span>
                <span>{data.blockchain.batchesAnchored} / {data.blockchain.batchesPending} / {data.blockchain.batchesFailed}</span>
              </div>
              {!data.blockchain.available ? (
                <Alert tone="warn">
                  <strong>Chain node not reachable.</strong> Authorization enforcement still works. Start a local chain with <code>npm run chain:local</code>, then retry anchoring. Failed batches are kept and can be retried.
                </Alert>
              ) : null}
              <div className="row wrap">
                <Button size="sm" icon="refresh" loading={busy === 'sync'} onClick={() => void chainAction('/blockchain/sync', 'sync')}>Sync chain</Button>
                <Button size="sm" icon="link" loading={busy === 'retry'} onClick={() => void chainAction('/blockchain/retry-failed', 'retry')}>Retry failed</Button>
                <Link to="/blockchain" className="btn btn-sm btn-ghost">Open blockchain page</Link>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="row wrap small muted">
        <span><Icon name="clock" size={13} /> Updated {fmtShort(data.metrics ? (data as any).generatedAt : undefined)}</span>
        <span>·</span>
        <span>{m.eventsTotal} total security events</span>
        <span>·</span>
        <span>{m.transactionsConfirmed} confirmed chain transactions</span>
      </div>
    </>
  );
}
