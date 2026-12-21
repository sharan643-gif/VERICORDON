import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useLive } from '../live';
import { Icon } from '../components/Icon';
import { Alert, Badge, Button, CopyButton, EmptyState, ErrorAlert, Field, Hash, Loading, Modal, PageHead, Pagination, StatusBadge, fmtDate, pretty, timeAgo, useCountdown, useToast } from '../components/ui';

interface Approval {
  id: string;
  capsuleId: string;
  capsuleTitle: string | null;
  agentId: string;
  agentName: string | null;
  serverId: string;
  serverName: string | null;
  toolName: string;
  arguments: unknown;
  argumentsRedacted: unknown;
  operationHash: string;
  status: string;
  expiresAt: string;
  createdAt: string;
  decidedAt: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  approvalSignature: string | null;
  approvalKeyId: string | null;
  consumedAt: string | null;
  consumedReceiptId: string | null;
  requestId: string | null;
}

const STATUS_TABS = ['pending', 'approved', 'rejected', 'expired', 'consumed', 'all'];

function Countdown({ to }: { to: string }) {
  const text = useCountdown(to);
  return <span className="small"><Icon name="clock" size={13} /> {text}</span>;
}

export function Approvals() {
  const { version } = useLive();
  const { push } = useToast();
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ approvals: Approval[]; total: number; pendingCount: number } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [detail, setDetail] = useState<Approval | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [decision, setDecision] = useState<{ kind: 'approve' | 'reject'; approval: Approval } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [issuedToken, setIssuedToken] = useState<{ token: string; approval: Approval; expiresAt: string; signature: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams({ page: String(page), limit: '20' });
      if (status !== 'all') q.set('status', status);
      const res = await api(`/approvals?${q.toString()}`);
      setData(res);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [status, page]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const openDetail = async (a: Approval) => {
    setDetail(a);
    setDetailBusy(true);
    try {
      const res = await api(`/approvals/${a.id}`);
      setDetail(res.approval);
    } catch (e) {
      push({ title: 'Could not load approval', message: errorMessage(e), tone: 'error' });
    } finally {
      setDetailBusy(false);
    }
  };

  const startDecision = (kind: 'approve' | 'reject', approval: Approval) => {
    setNote('');
    setDecisionError(null);
    setDecision({ kind, approval });
  };

  const submitDecision = async () => {
    if (!decision) return;
    setBusy(true);
    setDecisionError(null);
    try {
      if (decision.kind === 'approve') {
        const res = await api(`/approvals/${decision.approval.id}/approve`, { body: { note } });
        setDecision(null);
        setDetail(null);
        setIssuedToken({ token: res.approvalToken, approval: decision.approval, expiresAt: res.expiresAt, signature: res.signature });
      } else {
        await api(`/approvals/${decision.approval.id}/reject`, { body: { note } });
        const rejected = decision.approval;
        setDecision(null);
        setDetail(null);
        push({ title: 'Request rejected', message: `${rejected.toolName} denied for ${rejected.agentName ?? rejected.agentId}` });
      }
      await load();
    } catch (e) {
      setDecisionError(errorMessage(e));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const pendingCount = data?.pendingCount ?? 0;

  return (
    <>
      <PageHead
        title="Approvals"
        sub="Single-use human approvals for operations that require one. An approval token is bound to the exact operation hash, expires with the request, and works once."
        actions={<Button icon="refresh" variant="ghost" onClick={() => void load()}>Refresh</Button>}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}

      <div className="row-between mb-3 wrap">
        <div className="pills">
          {STATUS_TABS.map((s) => (
            <button key={s} className={`pill${status === s ? ' active' : ''}`} onClick={() => { setStatus(s); setPage(1); }}>
              {s === 'all' ? 'All' : s[0].toUpperCase() + s.slice(1)}
              {s === 'pending' && pendingCount > 0 ? <span className="pill-count">{pendingCount}</span> : null}
            </button>
          ))}
        </div>
      </div>

      {!data ? (
        <Loading />
      ) : data.approvals.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="checkCircle"
            title={status === 'pending' ? 'No pending approvals' : `No ${status === 'all' ? '' : status + ' '}approval requests`}
            text={status === 'pending' ? 'When an agent calls a tool that the capsule or policy gates on human approval, the request appears here and as a live notification.' : 'Choose another status filter.'}
          />
        </div>
      ) : (
        <div className="stack">
          {data.approvals.map((a) => (
            <div className="card" key={a.id}>
              <div className="card-body stack" style={{ gap: 12 }}>
                <div className="row-between wrap" style={{ gap: 10 }}>
                  <div className="row" style={{ gap: 10, minWidth: 0 }}>
                    <span className={`stat-icon ${a.status === 'pending' ? 'warn' : a.status === 'approved' || a.status === 'consumed' ? 'green' : 'red'}`}><Icon name={a.status === 'pending' ? 'clock' : a.status === 'approved' || a.status === 'consumed' ? 'checkCircle' : 'ban'} size={15} /></span>
                    <div style={{ minWidth: 0 }}>
                      <div className="row wrap" style={{ gap: 8 }}>
                        <strong className="mono">{a.toolName}</strong>
                        <span className="muted small">on {a.serverName ?? a.serverId}</span>
                        <StatusBadge status={a.status} />
                      </div>
                      <div className="small muted mt-1">
                        Agent <strong>{a.agentName ?? a.agentId}</strong> · Capsule <Link to={`/capsules/${a.capsuleId}`}>{a.capsuleTitle ?? a.capsuleId}</Link> · requested {timeAgo(a.createdAt)}
                      </div>
                    </div>
                  </div>
                  <div className="row wrap">
                    {a.status === 'pending' ? (
                      <>
                        <span className="muted"><Countdown to={a.expiresAt} /></span>
                        <Button size="sm" variant="ghost" icon="eye" onClick={() => void openDetail(a)}>Details</Button>
                        <Button size="sm" variant="danger" icon="x" onClick={() => startDecision('reject', a)}>Reject</Button>
                        <Button size="sm" variant="primary" icon="check" onClick={() => startDecision('approve', a)}>Approve</Button>
                      </>
                    ) : (
                      <Button size="sm" variant="ghost" icon="eye" onClick={() => void openDetail(a)}>Details</Button>
                    )}
                  </div>
                </div>

                <div className="split" style={{ gap: 14 }}>
                  <div>
                    <div className="label mb-1">Operation arguments (redacted)</div>
                    <pre className="code-block" style={{ maxHeight: 120, overflow: 'auto', fontSize: 11.5 }}>{pretty(a.argumentsRedacted ?? a.arguments)}</pre>
                  </div>
                  <div>
                    <div className="label mb-1">Operation binding</div>
                    <dl className="kv">
                      <dt>Operation hash</dt><dd><Hash value={a.operationHash} full /></dd>
                      <dt>Requested</dt><dd>{fmtDate(a.createdAt)}</dd>
                      <dt>Expires</dt><dd>{fmtDate(a.expiresAt)}</dd>
                      {a.decidedAt ? <><dt>Decided</dt><dd>{fmtDate(a.decidedAt)} by {a.decidedByName ?? 'user'}</dd></> : null}
                      {a.decisionNote ? <><dt>Note</dt><dd>{a.decisionNote}</dd></> : null}
                      {a.consumedReceiptId ? <><dt>Consumed by receipt</dt><dd><Link to={`/audit?receipt=${encodeURIComponent(a.consumedReceiptId)}`} className="mono small">{a.consumedReceiptId}</Link></dd></> : null}
                    </dl>
                  </div>
                </div>
              </div>
            </div>
          ))}
          <div className="card"><Pagination page={page} limit={20} total={data.total} onPage={setPage} /></div>
        </div>
      )}

      {/* Detail modal */}
      <Modal
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail ? `Approval request · ${detail.toolName}` : 'Approval request'}
        wide
        footer={detail ? (
          <>
            <Button variant="ghost" onClick={() => setDetail(null)}>Close</Button>
            {detail.status === 'pending' ? (
              <>
                <Button variant="danger" icon="x" onClick={() => startDecision('reject', detail)}>Reject</Button>
                <Button variant="primary" icon="check" onClick={() => startDecision('approve', detail)}>Approve operation</Button>
              </>
            ) : null}
          </>
        ) : null}
      >
        {detail ? (
          <div className="stack">
            {detailBusy ? <Loading label="Refreshing…" /> : null}
            <div className="row wrap">
              <StatusBadge status={detail.status} />
              <span className="small muted">Agent <strong>{detail.agentName ?? detail.agentId}</strong></span>
              <span className="small muted">Capsule <Link to={`/capsules/${detail.capsuleId}`}>{detail.capsuleTitle ?? detail.capsuleId}</Link></span>
              <span className="small muted">Server {detail.serverName ?? detail.serverId}</span>
            </div>
            <div>
              <div className="label mb-1">Redacted arguments</div>
              <pre className="code-block" style={{ maxHeight: 200, overflow: 'auto' }}>{pretty(detail.argumentsRedacted ?? detail.arguments)}</pre>
            </div>
            <dl className="kv">
              <dt>Approval ID</dt><dd><Hash value={detail.id} full /></dd>
              <dt>Operation hash</dt><dd><Hash value={detail.operationHash} full /></dd>
              <dt>Request ID</dt><dd className="mono small">{detail.requestId ?? '-'}</dd>
              <dt>Created</dt><dd>{fmtDate(detail.createdAt)}</dd>
              <dt>Expires</dt><dd>{fmtDate(detail.expiresAt)} {detail.status === 'pending' ? <span className="muted">(<Countdown to={detail.expiresAt} />)</span> : null}</dd>
              <dt>Decided</dt><dd>{detail.decidedAt ? `${fmtDate(detail.decidedAt)} by ${detail.decidedByName ?? 'user'}` : 'not decided'}</dd>
              <dt>Decision note</dt><dd>{detail.decisionNote || <span className="faint">none</span>}</dd>
              <dt>Approval signature</dt><dd>{detail.approvalSignature ? <code className="hash">{detail.approvalSignature}</code> : <span className="faint">-</span>}</dd>
              <dt>Approval key</dt><dd className="mono small">{detail.approvalKeyId ?? '-'}</dd>
              <dt>Consumed</dt><dd>{detail.consumedAt ? `${fmtDate(detail.consumedAt)} · receipt ${detail.consumedReceiptId}` : 'not consumed'}</dd>
            </dl>
            {detail.status === 'pending' ? (
              <Alert tone="warn">Approving binds a one-time token to <strong>this exact operation</strong> (tool, server, agent, arguments hash, capsule). It cannot authorize any other operation and cannot be reused.</Alert>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {/* Approve / reject confirm modal */}
      <Modal
        open={Boolean(decision)}
        onClose={() => setDecision(null)}
        title={decision?.kind === 'approve' ? `Approve ${decision.approval.toolName}?` : `Reject ${decision?.approval.toolName ?? ''}?`}
        footer={<>
          <Button variant="ghost" onClick={() => setDecision(null)}>Cancel</Button>
          <Button variant={decision?.kind === 'approve' ? 'primary' : 'danger'} loading={busy} icon={decision?.kind === 'approve' ? 'check' : 'x'} onClick={() => void submitDecision()}>
            {decision?.kind === 'approve' ? 'Approve and issue token' : 'Reject request'}
          </Button>
        </>}
      >
        {decision ? (
          <div className="stack">
            {decisionError ? <Alert tone="error">{decisionError}</Alert> : null}
            <Alert tone={decision.kind === 'approve' ? 'warn' : 'info'}>
              {decision.kind === 'approve'
                ? 'Approval issues a single-use token bound to this operation hash. The agent (or an operator) must retry the call with a new request ID and the x-vericordon-approval header before the request expires.'
                : 'Rejecting permanently denies this request. The agent must start a new request to try again.'}
            </Alert>
            <div className="small muted">Agent <strong>{decision.approval.agentName ?? decision.approval.agentId}</strong> · Capsule <strong>{decision.approval.capsuleTitle ?? decision.approval.capsuleId}</strong></div>
            <pre className="code-block" style={{ maxHeight: 140, overflow: 'auto' }}>{pretty(decision.approval.argumentsRedacted ?? decision.approval.arguments)}</pre>
            <dl className="kv">
              <dt>Operation hash</dt><dd><Hash value={decision.approval.operationHash} full /></dd>
              <dt>Expires</dt><dd>{fmtDate(decision.approval.expiresAt)}</dd>
            </dl>
            <Field label={decision.kind === 'approve' ? 'Approval note (optional)' : 'Rejection note (optional)'}>
              <textarea className="textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={decision.kind === 'approve' ? 'Why is this operation approved?' : 'Why is this operation rejected?'} maxLength={500} />
            </Field>
          </div>
        ) : null}
      </Modal>

      {/* Token issued modal */}
      <Modal
        open={Boolean(issuedToken)}
        onClose={() => setIssuedToken(null)}
        title="Operation approved · token issued"
        footer={<Button variant="primary" onClick={() => setIssuedToken(null)}>Done</Button>}
      >
        {issuedToken ? (
          <div className="stack">
            <Alert tone="ok"><strong>{issuedToken.approval.toolName}</strong> approved for <strong>{issuedToken.approval.agentName ?? issuedToken.approval.agentId}</strong>.</Alert>
            <Alert tone="warn"><strong>Copy the token now.</strong> It is shown once and stored only as a hash. It is bound to operation hash <code className="hash">{issuedToken.approval.operationHash.slice(0, 16)}…</code> and expires {fmtDate(issuedToken.expiresAt)}.</Alert>
            <div>
              <div className="label mb-2">Approval token</div>
              <div className="code-block">{issuedToken.token}</div>
              <div className="row mt-2"><CopyButton value={issuedToken.token} label="Copy approval token" size="default" /></div>
            </div>
            <div className="small muted">
              Retry the call through the gateway with the <strong>same arguments</strong>, a <strong>new request ID</strong>, and the header:
              <pre className="code-block mt-2" style={{ fontSize: 12 }}>x-vericordon-approval: {issuedToken.token}</pre>
            </div>
            <dl className="kv">
              <dt>Approval ID</dt><dd><Hash value={issuedToken.approval.id} full /></dd>
              <dt>Signature</dt><dd><code className="hash">{issuedToken.signature}</code></dd>
            </dl>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
