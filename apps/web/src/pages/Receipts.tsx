import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, downloadFile, errorMessage } from '../api';
import { useLive } from '../live';
import { Icon } from '../components/Icon';
import { Alert, Badge, Button, CopyButton, EmptyState, ErrorAlert, Hash, Loading, Modal, PageHead, Pagination, StatusBadge, fmtDate, pretty, timeAgo, useToast } from '../components/ui';

interface ReceiptRow {
  receiptId: string;
  seq: number;
  agentId: string;
  agentName: string | null;
  capsuleId: string;
  serverId: string;
  serverName: string | null;
  toolName: string;
  operationCategory: string;
  decision: string;
  reason: string;
  policyHash: string;
  timestamp: string | null;
  gatewayKeyId: string;
  signature: string;
  batchId: string | null;
  argumentsHash: string;
  resultHash: string | null;
  prevEventHash: string | null;
  nonce: string;
}

function CheckRow({ label, value }: { label: string; value: boolean | null | undefined }) {
  return (
    <div className="row-between" style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
      <span className="small muted">{label}</span>
      {value === null || value === undefined ? <Badge tone="gray">n/a</Badge> : value ? <Badge tone="green"><Icon name="check" size={11} /> pass</Badge> : <Badge tone="red"><Icon name="x" size={11} /> fail</Badge>}
    </div>
  );
}

function VerificationResult({ result }: { result: any }) {
  if (!result) return null;
  const c = result.checks ?? {};
  return (
    <div className="stack" style={{ gap: 10 }}>
      <Alert tone={result.valid ? 'ok' : 'error'}>
        <strong>{result.valid ? 'Receipt is valid' : 'Receipt verification failed'}</strong>
        {result.valid ? ' - structure, Ed25519 signature and available Merkle/ledger/on-chain checks passed.' : ''}
      </Alert>
      <div className="grid grid-2" style={{ gap: 16 }}>
        <div>
          <div className="label mb-1">Local checks</div>
          <CheckRow label="Structure & required fields" value={c.structure} />
          <CheckRow label="Ed25519 signature" value={c.signature} />
          <CheckRow label="Merkle inclusion proof (local)" value={c.merkle} />
          <CheckRow label="Matches stored ledger receipt" value={c.ledgerMatch} />
        </div>
        <div>
          <div className="label mb-1">On-chain checks</div>
          <CheckRow label="Batch Merkle root matches contract" value={c.onChainRoot} />
          <CheckRow label="Merkle proof verified by ReceiptAnchor contract" value={c.onChainProof} />
          <div className="tiny faint mt-2">Leaf hash: <code className="hash">{c.leafHash ?? '-'}</code></div>
        </div>
      </div>
      {result.errors?.length ? (
        <div>
          <div className="label mb-1">Errors</div>
          <div className="stack" style={{ gap: 5 }}>
            {result.errors.map((e: string, i: number) => <div key={i} className="alert alert-error small">{e}</div>)}
          </div>
        </div>
      ) : null}
      {result.batch ? (
        <dl className="kv">
          <dt>Batch</dt><dd className="mono small">{result.batch.batchId}</dd>
          <dt>Batch status</dt><dd><StatusBadge status={result.batch.status} /></dd>
          <dt>Merkle root</dt><dd><Hash value={result.batch.merkleRoot} full /></dd>
          <dt>Anchor tx</dt><dd>{result.batch.txHash ? <Hash value={result.batch.txHash} chars={16} /> : <span className="faint">not anchored yet</span>}</dd>
        </dl>
      ) : (
        <div className="small faint">This receipt is not in an anchored batch yet. Merkle and on-chain checks are unavailable until the next anchor run.</div>
      )}
    </div>
  );
}

export function AuditLedger() {
  const { version } = useLive();
  const { push } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [data, setData] = useState<{ receipts: ReceiptRow[]; total: number } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [decision, setDecision] = useState('');
  const [capsuleId, setCapsuleId] = useState(searchParams.get('capsuleId') ?? '');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [verify, setVerify] = useState<any>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const receiptParam = searchParams.get('receipt');
  const openedParam = useRef<string | null>(null);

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
      if (decision) q.set('decision', decision);
      if (capsuleId) q.set('capsuleId', capsuleId);
      if (search) q.set('search', search);
      const res = await api(`/receipts?${q.toString()}`);
      setData(res);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [page, decision, capsuleId, search]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const openReceipt = useCallback(async (receiptId: string) => {
    setDetail(null);
    setVerify(null);
    setVerifyError(null);
    setDetailLoading(true);
    try {
      const res = await api(`/receipts/${encodeURIComponent(receiptId)}`);
      setDetail(res);
      try {
        const v = await api('/receipts/verify', { body: { receipt: res.receipt } });
        setVerify(v);
      } catch (e) {
        setVerifyError(errorMessage(e));
      }
    } catch (e) {
      push({ title: 'Could not load receipt', message: errorMessage(e), tone: 'error' });
    } finally {
      setDetailLoading(false);
    }
  }, [push]);

  useEffect(() => {
    if (receiptParam && openedParam.current !== receiptParam) {
      openedParam.current = receiptParam;
      void openReceipt(receiptParam);
    }
  }, [receiptParam, openReceipt]);

  const closeDetail = () => {
    setDetail(null);
    setVerify(null);
    setVerifyError(null);
    if (receiptParam) {
      const next = new URLSearchParams(searchParams);
      next.delete('receipt');
      setSearchParams(next, { replace: true });
    }
  };

  const clearCapsuleFilter = () => {
    setCapsuleId('');
    setPage(1);
    const next = new URLSearchParams(searchParams);
    next.delete('capsuleId');
    setSearchParams(next, { replace: true });
  };

  const exportJson = async () => {
    setBusy('export');
    try {
      const q = capsuleId ? `?capsuleId=${encodeURIComponent(capsuleId)}` : '';
      await downloadFile(`/receipts/export${q}`, `vericordon-receipts-${new Date().toISOString().slice(0, 10)}.json`);
      push({ title: 'Ledger exported', message: 'The export includes receipts and gateway public keys for offline verification.' });
    } catch (e) {
      push({ title: 'Export failed', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const anchorNow = async () => {
    setBusy('anchor');
    try {
      const res = await api('/receipts/anchor', { body: {} });
      const r = res.result;
      if (!r) push({ title: 'Anchor run already in progress', message: 'Wait for the current run to finish, then refresh.' });
      else if (r.anchored) push({ title: 'Batch anchored on-chain', message: `Batch ${r.batchId} confirmed.` });
      else if (r.error) push({ title: 'Batch created but not confirmed', message: r.error, tone: 'warn' });
      else push({ title: 'No pending receipts', message: 'Nothing new to anchor right now.' });
      await load();
    } catch (e) {
      push({ title: 'Anchor run failed', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHead
        title="Audit ledger"
        sub="Every mediated tool call produces a gateway-signed receipt. Signatures and Merkle proofs allow independent verification without trusting this server."
        actions={<>
          <Button icon="refresh" loading={busy === 'anchor'} onClick={() => void anchorNow()}>Anchor pending now</Button>
          <Button icon="download" loading={busy === 'export'} onClick={() => void exportJson()}>Export JSON</Button>
        </>}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}

      <div className="card mb-3">
        <div className="card-body row wrap" style={{ gap: 10 }}>
          <select className="select" style={{ width: 190 }} value={decision} onChange={(e) => { setDecision(e.target.value); setPage(1); }} aria-label="Filter by decision">
            <option value="">All decisions</option>
            <option value="allow">allow</option>
            <option value="deny">deny</option>
            <option value="approval_required">approval_required</option>
          </select>
          <div className="search grow" style={{ minWidth: 220 }}>
            <Icon name="search" />
            <input className="input" placeholder="Search receipt id, tool or capsule id…" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </div>
          {capsuleId ? (
            <span className="tag row" style={{ gap: 6 }}>
              Capsule: <Link to={`/capsules/${capsuleId}`} className="mono">{capsuleId}</Link>
              <button type="button" className="icon-btn" aria-label="Clear capsule filter" onClick={clearCapsuleFilter}><Icon name="x" size={12} /></button>
            </span>
          ) : null}
        </div>
      </div>

      {!data ? (
        <Loading />
      ) : data.receipts.length === 0 ? (
        <div className="card"><EmptyState icon="receipt" title="No receipts match" text="Receipts are written when an agent calls a tool through the VeriCordon gateway." action={<Link to="/docs#quickstart" className="btn btn-primary btn-sm">Gateway quickstart</Link>} /></div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Seq</th><th>Decision</th><th>Receipt</th><th>Tool</th><th>Agent</th><th>Reason</th><th>Anchored</th><th>Time</th></tr></thead>
              <tbody>
                {data.receipts.map((r) => (
                  <tr key={r.receiptId} className="clickable" onClick={() => void openReceipt(r.receiptId)}>
                    <td className="mono faint">#{r.seq}</td>
                    <td><StatusBadge status={r.decision} /></td>
                    <td>
                      <div className="mono small strong">{r.receiptId}</div>
                      <div className="sub">capsule <Link to={`/capsules/${r.capsuleId}`} onClick={(e) => e.stopPropagation()} className="mono">{r.capsuleId}</Link></div>
                    </td>
                    <td className="mono small">{r.toolName}</td>
                    <td>{r.agentName ?? <span className="faint">-</span>}</td>
                    <td style={{ maxWidth: 260 }}><span className="small muted truncate" style={{ display: 'block' }} title={r.reason}>{r.reason}</span></td>
                    <td>{r.batchId ? <Badge tone="cyan">batched</Badge> : <span className="faint small">pending</span>}</td>
                    <td className="muted nowrap">{timeAgo(r.timestamp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} limit={20} total={data.total} onPage={setPage} />
        </div>
      )}

      <Modal
        open={Boolean(receiptParam) || detailLoading || Boolean(detail)}
        onClose={closeDetail}
        title={detail ? `Receipt ${detail.meta.receiptId}` : 'Receipt'}
        wide
        footer={<>
          <Button variant="ghost" onClick={closeDetail}>Close</Button>
          {detail ? <Button variant="ghost" icon="key" onClick={() => void openReceipt(detail.meta.receiptId)}>Re-verify</Button> : null}
          {detail ? <CopyButton value={JSON.stringify(detail.receipt, null, 2)} label="Copy receipt JSON" size="default" /> : null}
        </>}
      >
        {detailLoading && !detail ? <Loading label="Loading receipt…" /> : null}
        {detail ? (
          <div className="stack">
            <div className="row wrap">
              <StatusBadge status={detail.meta.decision} />
              <span className="small muted">{fmtDate(detail.meta.timestamp)}</span>
              <span className="small muted">#{detail.meta.seq}</span>
              <span className="small muted">Agent <strong>{detail.meta.agentName ?? detail.meta.agentId}</strong></span>
            </div>
            <p className="small" style={{ margin: 0 }}><strong>Reason:</strong> {detail.meta.reason}</p>
            {verifyError ? <Alert tone="error">Verification request failed: {verifyError}</Alert> : null}
            {verify ? <VerificationResult result={verify} /> : <Loading label="Verifying receipt…" />}

            <div className="split" style={{ gap: 16, alignItems: 'start' }}>
              <div>
                <div className="label mb-1">Receipt fields</div>
                <dl className="kv">
                  <dt>Receipt ID</dt><dd><Hash value={detail.meta.receiptId} full /></dd>
                  <dt>Decision</dt><dd><StatusBadge status={detail.meta.decision} /></dd>
                  <dt>Operation</dt><dd><span className="mono small">{detail.meta.toolName}</span> · {detail.meta.operationCategory}</dd>
                  <dt>Agent</dt><dd><Link to={`/agents/${detail.meta.agentId}`}>{detail.meta.agentName ?? detail.meta.agentId}</Link></dd>
                  <dt>Task Capsule</dt><dd><Link to={`/capsules/${detail.meta.capsuleId}`} className="mono small">{detail.meta.capsuleId}</Link></dd>
                  <dt>Server</dt><dd>{detail.meta.serverName ?? detail.meta.serverId}</dd>
                  <dt>Arguments hash</dt><dd><code className="hash">{detail.meta.argumentsHash}</code></dd>
                  <dt>Result hash</dt><dd>{detail.meta.resultHash ? <code className="hash">{detail.meta.resultHash}</code> : <span className="faint">none (not executed)</span>}</dd>
                  <dt>Policy hash</dt><dd><code className="hash">{detail.meta.policyHash}</code></dd>
                  <dt>Timestamp</dt><dd>{fmtDate(detail.meta.timestamp)}</dd>
                  <dt>Gateway key</dt><dd className="mono small">{detail.meta.gatewayKeyId}</dd>
                  <dt>Signature</dt><dd><code className="hash">{detail.meta.signature}</code></dd>
                  <dt>Nonce</dt><dd className="mono small">{detail.meta.nonce}</dd>
                  <dt>Previous event hash</dt><dd><code className="hash">{detail.meta.prevEventHash ?? '-'}</code></dd>
                </dl>
              </div>
              <div className="stack">
                <div>
                  <div className="row-between mb-1"><span className="label">Signed receipt JSON</span><CopyButton value={JSON.stringify(detail.receipt, null, 2)} label="Copy" /></div>
                  <pre className="code-block" style={{ maxHeight: 240, overflow: 'auto', fontSize: 11.5 }}>{pretty(detail.receipt)}</pre>
                </div>
                <div>
                  <div className="row-between mb-1"><span className="label">Merkle proof</span><CopyButton value={pretty(detail.proof ?? null)} label="Copy" /></div>
                  {detail.proof ? (
                    <>
                      <dl className="kv">
                        <dt>Batch</dt><dd className="mono small">{detail.proof.batchId}</dd>
                        <dt>Merkle root</dt><dd><Hash value={detail.proof.merkleRoot} full /></dd>
                        <dt>Leaf index</dt><dd>{detail.proof.proof?.index ?? detail.proof.index ?? '-'}</dd>
                      </dl>
                      <pre className="code-block" style={{ maxHeight: 160, overflow: 'auto', fontSize: 11.5 }}>{pretty(detail.proof.proof ?? detail.proof)}</pre>
                    </>
                  ) : (
                    <div className="small faint">No Merkle proof yet. Receipts enter the next anchor batch automatically (or use "Anchor pending now").</div>
                  )}
                </div>
                <div className="small muted">
                  Verify this receipt independently with the CLI: <code className="hash">vericordon receipt verify --remote &lt;receiptId&gt;</code>, or offline from an exported bundle: <code className="hash">vericordon receipt verify --bundle export.json --receipt &lt;receiptId&gt;</code>.
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}

// ---------------------------------------------------------------------------
// Standalone receipt verification
// ---------------------------------------------------------------------------

export function VerifyReceipt() {
  const { push } = useToast();
  const [text, setText] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [single, setSingle] = useState<any>(null);
  const [multi, setMulti] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadLatest = async () => {
    setBusy('latest');
    try {
      const res = await api('/receipts?limit=1');
      if (!res.receipts?.length) {
        push({ title: 'No receipts in the ledger', message: 'Execute a tool call through the gateway first.', tone: 'warn' });
        return;
      }
      const full = await api(`/receipts/${encodeURIComponent(res.receipts[0].receiptId)}`);
      setText(JSON.stringify(full.receipt, null, 2));
      setSingle(null);
      setMulti(null);
      setError(null);
      push({ title: 'Loaded latest receipt', message: full.meta.receiptId });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const content = await file.text();
      setText(content);
      setSingle(null);
      setMulti(null);
      setError(null);
    } catch {
      setError('Could not read the selected file.');
    }
  };

  const verify = async () => {
    setError(null);
    setSingle(null);
    setMulti(null);
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      setError('The pasted content is not valid JSON.');
      return;
    }
    setBusy('verify');
    try {
      if (Array.isArray(parsed?.receipts)) {
        // Export bundle: verify every receipt, using the bundled gateway keys unless a key was supplied.
        const keys = new Map<string, string>();
        for (const k of parsed.gatewayKeys ?? []) if (k?.keyId && k?.publicKey) keys.set(k.keyId, k.publicKey);
        const results: any[] = [];
        for (const receipt of parsed.receipts) {
          try {
            const res = await api('/receipts/verify', { body: { receipt, publicKey: publicKey.trim() || keys.get(receipt.gatewayKeyId) || undefined } });
            results.push({ receiptId: receipt.receiptId, ok: true, result: res });
          } catch (e) {
            results.push({ receiptId: receipt?.receiptId ?? 'unknown', ok: false, error: errorMessage(e) });
          }
        }
        setMulti(results);
      } else {
        const receipt = parsed?.receipt && parsed?.meta ? parsed.receipt : parsed;
        const res = await api('/receipts/verify', { body: { receipt, ...(publicKey.trim() ? { publicKey: publicKey.trim() } : {}) } });
        setSingle(res);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const validCount = multi?.filter((m) => m.ok && m.result.valid).length ?? 0;
  const invalidCount = multi ? multi.length - validCount : 0;

  return (
    <>
      <PageHead
        title="Verify a receipt"
        sub="Check a receipt's Ed25519 signature, Merkle inclusion proof and ledger match. Use an exported bundle for offline checks via CLI or SDK."
        actions={<Button icon="download" loading={busy === 'latest'} onClick={() => void loadLatest()}>Load latest from ledger</Button>}
      />
      <div className="split" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-head"><h3>Receipt input</h3><span className="hint">Single receipt or export bundle</span></div>
          <div className="card-body stack">
            {error ? <Alert tone="error">{error}</Alert> : null}
            <div className="row wrap">
              <Button icon="upload" onClick={() => fileRef.current?.click()}>Choose JSON file</Button>
              <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
              <Button icon="x" variant="ghost" onClick={() => { setText(''); setSingle(null); setMulti(null); setError(null); }} disabled={!text}>Clear</Button>
            </div>
            <textarea
              className="textarea code"
              style={{ minHeight: 300, fontSize: 12 }}
              spellCheck={false}
              placeholder={'Paste a signed receipt JSON object, or an exported bundle:\n{\n  "receiptId": "rcpt_...",\n  "orgId": "...",\n  ...\n}'}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="row wrap">
              <Button variant="primary" icon="shield" loading={busy === 'verify'} disabled={!text.trim()} onClick={() => void verify()}>Verify receipt</Button>
              <Button variant="ghost" icon="eye" onClick={() => setShowAdvanced((v) => !v)}>{showAdvanced ? 'Hide' : 'Show'} advanced options</Button>
            </div>
            {showAdvanced ? (
              <div>
                <div className="label mb-1">Gateway public key (optional, PEM or JWK JSON)</div>
                <textarea className="textarea code" rows={3} value={publicKey} onChange={(e) => setPublicKey(e.target.value)} placeholder="Leave empty to use the key registered for the receipt's gatewayKeyId." spellCheck={false} />
                <div className="tiny faint mt-1">Supplying the key makes the signature check independent of the server's key registry. For export bundles the bundled gatewayKeys are used automatically.</div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="card">
          <div className="card-head"><h3>Verification result</h3></div>
          <div className="card-body stack">
            {!single && !multi ? (
              <EmptyState icon="shield" title="Nothing verified yet" text="Paste a receipt or export bundle, or load the latest receipt from the ledger, then select Verify receipt." />
            ) : null}
            {single ? (
              <>
                <div className="row-between wrap"><span className="small muted">Receipt <span className="mono">{single.receiptId}</span></span></div>
                <VerificationResult result={single} />
                <div className="tiny faint">Public key used: <code className="hash">{single.publicKey ?? 'not found'}</code></div>
              </>
            ) : null}
            {multi ? (
              <>
                <div className="row wrap">
                  <Badge tone="green">{validCount} valid</Badge>
                  <Badge tone={invalidCount ? 'red' : 'gray'}>{multi.length - validCount} failed</Badge>
                  <span className="small muted">Export bundle · {multi.length} receipt{multi.length === 1 ? '' : 's'}</span>
                </div>
                {multi.length === 0 ? <EmptyState icon="receipt" title="Bundle is empty" text="The export file contains no receipts." /> : null}
                <div className="stack">
                  {multi.map((m, i) => (
                    <div key={i} className="permission-card">
                      <div className="row-between wrap">
                        <span className="mono small">{m.receiptId}</span>
                        {m.ok ? (m.result.valid ? <Badge tone="green">valid</Badge> : <Badge tone="red">invalid</Badge>) : <Badge tone="red">error</Badge>}
                      </div>
                      {m.ok ? (
                        <div className="small muted">
                          structure {String(m.result.checks?.structure)} · signature {String(m.result.checks?.signature)} · merkle {m.result.checks?.merkle === null ? 'n/a' : String(m.result.checks?.merkle)} · ledger {m.result.checks?.ledgerMatch === null ? 'n/a' : String(m.result.checks?.ledgerMatch)} · on-chain {m.result.checks?.onChainProof === null || m.result.checks?.onChainProof === undefined ? 'n/a' : String(m.result.checks?.onChainProof)}
                          {m.result.errors?.length ? <div style={{ color: 'var(--danger)' }}>{m.result.errors.join(' · ')}</div> : null}
                        </div>
                      ) : <div className="small" style={{ color: 'var(--danger)' }}>{m.error}</div>}
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>

      <Alert tone="info">
        <strong>What is checked:</strong> required fields and canonical form, Ed25519 signature by the gateway key, Merkle inclusion proof against the batch root (also verified on-chain when the batch is anchored), and equality with the stored ledger receipt. Raw tool arguments are never stored in receipts - only their hash.
      </Alert>
    </>
  );
}
