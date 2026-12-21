import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useLive } from '../live';
import { Icon } from '../components/Icon';
import { Alert, Badge, Button, EmptyState, ErrorAlert, Hash, Loading, PageHead, Pagination, StatusBadge, fmtDate, timeAgo, useToast } from '../components/ui';

export function BlockchainPage() {
  const { version } = useLive();
  const { push } = useToast();
  const [status, setStatus] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<'batches' | 'transactions'>('batches');
  const [batches, setBatches] = useState<any>(null);
  const [batchPage, setBatchPage] = useState(1);
  const [txs, setTxs] = useState<any>(null);
  const [txPage, setTxPage] = useState(1);
  const [txKind, setTxKind] = useState('');
  const [txStatus, setTxStatus] = useState('');

  const loadStatus = useCallback(async () => {
    try {
      const res = await api('/blockchain/status');
      setStatus(res);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);
  const loadBatches = useCallback(async () => {
    try {
      setBatches(await api(`/receipts/batches?page=${batchPage}&limit=10`));
    } catch (e) {
      setError(e);
    }
  }, [batchPage]);
  const loadTxs = useCallback(async () => {
    try {
      const q = new URLSearchParams({ page: String(txPage), limit: '15' });
      if (txKind) q.set('kind', txKind);
      if (txStatus) q.set('status', txStatus);
      setTxs(await api(`/blockchain/transactions?${q.toString()}`));
    } catch (e) {
      setError(e);
    }
  }, [txPage, txKind, txStatus]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus, version]);
  useEffect(() => {
    void loadBatches();
  }, [loadBatches, version]);
  useEffect(() => {
    void loadTxs();
  }, [loadTxs, version]);

  const run = async (kind: string) => {
    setBusy(kind);
    try {
      if (kind === 'sync') {
        const res = await api('/blockchain/sync', { body: {} });
        push({ title: 'Chain sync complete', message: `${res.transactionsUpdated} transactions updated, ${res.eventsIndexed} events indexed${res.chainAvailable ? '' : ' (chain unavailable)'}`, tone: res.chainAvailable ? 'ok' : 'warn' });
      } else if (kind === 'retry') {
        const res = await api('/blockchain/retry-failed', { body: {} });
        push({ title: 'Retry finished', message: `${res.capsulesRetried} capsules retried (${res.capsulesConfirmed} confirmed), ${res.batchesRetried} batches retried (${res.batchesAnchored} anchored)` });
      } else if (kind === 'anchor') {
        const res = await api('/receipts/anchor', { body: {} });
        const r = res.result;
        if (!r) push({ title: 'Anchor run already in progress', message: 'Wait for the current run to finish.' });
        else if (r.anchored) push({ title: 'Batch anchored', message: `Batch ${r.batchId} confirmed on-chain.` });
        else if (r.error) push({ title: 'Batch not confirmed', message: r.error, tone: 'warn' });
        else push({ title: 'Nothing to anchor', message: 'No pending receipts.' });
      }
      await Promise.all([loadStatus(), loadBatches(), loadTxs()]);
    } catch (e) {
      push({ title: 'Action failed', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const retryBatch = async (b: any) => {
    setBusy(`batch:${b.id}`);
    try {
      const res = await api(`/receipts/batches/${b.id}/retry`, { body: {} });
      if (res.anchored) push({ title: 'Batch anchored', message: `Batch ${b.id} confirmed on-chain.` });
      else push({ title: 'Batch still pending', message: res.error ?? 'Chain node did not confirm the transaction.', tone: 'warn' });
      await Promise.all([loadStatus(), loadBatches(), loadTxs()]);
    } catch (e) {
      push({ title: 'Retry failed', message: errorMessage(e), tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  if (error && !status) return <><ErrorAlert error={error} /></>;
  if (!status) return <Loading />;

  const s = status;
  const dep = s.deployment;
  const explorer = (txHash: string | null | undefined) => (txHash && s.explorerUrl ? `${String(s.explorerUrl).replace(/\/$/, '')}/tx/${txHash}` : null);
  const explorerAddr = (addr: string | null | undefined) => (addr && s.explorerUrl ? `${String(s.explorerUrl).replace(/\/$/, '')}/address/${addr}` : null);
  const modeLabel = s.mode === 'local' ? 'Local development chain (Anvil)' : s.mode === 'testnet' ? 'Public testnet' : s.mode === 'mainnet' ? 'Mainnet' : 'Not configured';

  return (
    <>
      <PageHead
        title="Blockchain anchoring"
        sub="Capsule hashes and Merkle roots of receipt batches are committed on-chain. The chain provides tamper-evident commitments, not the enforcement decision itself."
        actions={<>
          <Button icon="refresh" loading={busy === 'sync'} onClick={() => void run('sync')}>Sync chain state</Button>
          <Button icon="zap" loading={busy === 'anchor'} onClick={() => void run('anchor')}>Anchor pending receipts</Button>
          <Button icon="refresh" loading={busy === 'retry'} onClick={() => void run('retry')}>Retry failed commitments</Button>
        </>}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}

      {!s.available ? (
        <div className="mb-3">
          <Alert tone="warn">
            <strong>The chain node is not reachable.</strong> Enforcement, approvals and receipt signing still work. On-chain commitments are recorded as pending or failed and can be retried once an RPC endpoint is available. {s.error ? <div className="small mt-1 mono">{s.error}</div> : null}
          </Alert>
        </div>
      ) : null}

      <div className="grid grid-4 mb-3">
        <div className="card stat">
          <span className="stat-label">Chain status</span>
          <div className="row wrap" style={{ gap: 6 }}><StatusBadge status={s.available ? 'connected' : 'unavailable'} /><Badge tone="gray" plain>{modeLabel}</Badge></div>
          <span className="stat-sub">{s.available ? `chain id ${s.chainId} · block ${s.blockNumber ?? '-'}` : s.error ?? 'RPC unreachable'}</span>
        </div>
        <div className="card stat">
          <span className="stat-label">Capsules confirmed on-chain</span>
          <span className="stat-value">{s.counts.capsulesConfirmed}</span>
          <span className="stat-sub">registration / revocation committed</span>
        </div>
        <div className="card stat">
          <span className="stat-label">Receipt batches anchored</span>
          <span className="stat-value">{s.counts.batchesAnchored}</span>
          <span className="stat-sub">{s.counts.batchesPending} pending · {s.counts.batchesFailed} failed</span>
        </div>
        <div className="card stat">
          <span className="stat-label">Receipts covered</span>
          <span className="stat-value">{s.counts.receiptsAnchored}<span className="muted" style={{ fontSize: 14, fontWeight: 500 }}> / {s.counts.receiptsTotal}</span></span>
          <span className="stat-sub">inclusion-provable on-chain</span>
        </div>
      </div>

      <div className="split mb-3">
        <div className="card">
          <div className="card-head"><h3>Network &amp; relayer</h3></div>
          <div className="card-body">
            <dl className="kv">
              <dt>Mode</dt><dd>{modeLabel}</dd>
              <dt>Chain ID</dt><dd className="mono">{s.chainId ?? '-'}</dd>
              <dt>RPC URL</dt><dd className="mono small" style={{ wordBreak: 'break-all' }}>{s.rpcUrl || <span className="faint">not configured</span>}</dd>
              <dt>Explorer</dt><dd className="small" style={{ wordBreak: 'break-all' }}>{s.explorerUrl ? s.explorerUrl : <span className="faint">none configured</span>}</dd>
              <dt>Relayer address</dt><dd>{s.relayerAddress ? <Hash value={s.relayerAddress} chars={20} /> : <span className="faint">not configured</span>}</dd>
              <dt>Latest block</dt><dd className="mono">{s.blockNumber ?? '-'}</dd>
              <dt>Deployment recorded</dt><dd>{dep?.deployedAt ? fmtDate(dep.deployedAt) : <span className="faint">no deployment on file for this chain</span>}</dd>
            </dl>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Deployed contracts</h3><span className="hint">Solidity · Foundry</span></div>
          <div className="card-body stack">
            {[
              ['TaskCapsuleRegistry', dep?.registry ?? s.contracts?.registry, 'Registers capsule payload hashes, policy hashes and expiry; records revocations.'],
              ['CapsuleRevocationRegistry', dep?.revocationRegistry ?? s.contracts?.revocationRegistry, 'Permanent revocation records with reason and timestamp.'],
              ['ReceiptAnchor', dep?.receiptAnchor ?? s.contracts?.receiptAnchor, 'Stores receipt batch Merkle roots and verifies inclusion proofs.'],
            ].map(([name, addr, desc]) => (
              <div key={String(name)} style={{ padding: '10px 12px', border: '1px solid var(--border)', borderRadius: 9, background: 'var(--bg-elev-2)' }}>
                <div className="row-between wrap">
                  <span className="strong small">{name}</span>
                  {addr ? <Badge tone="green">deployed</Badge> : <Badge tone="gray">not set</Badge>}
                </div>
                <div className="tiny faint mt-1">{desc}</div>
                {addr ? (
                  <div className="row mt-1" style={{ gap: 8 }}>
                    <Hash value={String(addr)} chars={18} />
                    {explorerAddr(String(addr)) ? <a href={explorerAddr(String(addr))!} target="_blank" rel="noreferrer" className="small">Explorer ↗</a> : null}
                  </div>
                ) : null}
              </div>
            ))}
            <div className="tiny faint">No personal data, agent names, tool arguments or prompts are written on-chain. Only hashes, identifiers and timestamps.</div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
            <button className={`tab${tab === 'batches' ? ' active' : ''}`} onClick={() => setTab('batches')}>Receipt batches</button>
            <button className={`tab${tab === 'transactions' ? ' active' : ''}`} onClick={() => setTab('transactions')}>Transactions</button>
          </div>
          {tab === 'transactions' ? (
            <div className="row wrap">
              <select className="select" style={{ width: 160 }} value={txKind} onChange={(e) => { setTxKind(e.target.value); setTxPage(1); }} aria-label="Filter by kind">
                <option value="">All kinds</option>
                <option value="capsule_register">capsule register</option>
                <option value="capsule_revoke">capsule revoke</option>
                <option value="batch_anchor">batch anchor</option>
              </select>
              <select className="select" style={{ width: 140 }} value={txStatus} onChange={(e) => { setTxStatus(e.target.value); setTxPage(1); }} aria-label="Filter by status">
                <option value="">All status</option>
                <option value="pending">pending</option>
                <option value="confirmed">confirmed</option>
                <option value="failed">failed</option>
              </select>
            </div>
          ) : null}
        </div>

        {tab === 'batches' ? (
          !batches ? <Loading /> : batches.batches.length === 0 ? (
            <EmptyState icon="link" title="No receipt batches yet" text="Allowed and denied calls are batched and anchored when receipts exist. Use 'Anchor pending receipts' to run the anchor immediately." />
          ) : (
            <>
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th>Batch</th><th>Seq range</th><th>Leaves</th><th>Merkle root</th><th>Status</th><th>Transaction</th><th>Created</th><th /></tr></thead>
                  <tbody>
                    {batches.batches.map((b: any) => (
                      <tr key={b.id}>
                        <td className="mono small">{b.id}</td>
                        <td>#{b.fromSeq} – #{b.toSeq}</td>
                        <td>{b.leafCount}</td>
                        <td><Hash value={b.merkleRoot} chars={14} /></td>
                        <td><StatusBadge status={b.status} />{b.chainError ? <div className="sub" style={{ color: 'var(--danger)', whiteSpace: 'normal', maxWidth: 220 }}>{b.chainError}</div> : null}</td>
                        <td>
                          {b.txHash ? (
                            <>
                              <Hash value={b.txHash} chars={12} />
                              {b.blockNumber !== null ? <div className="sub">block {b.blockNumber}</div> : null}
                              {explorer(b.txHash) ? <a href={explorer(b.txHash)!} target="_blank" rel="noreferrer" className="tiny">Explorer ↗</a> : null}
                            </>
                          ) : <span className="faint">-</span>}
                        </td>
                        <td className="muted nowrap">{timeAgo(b.createdAt)}{b.anchoredAt ? <div className="sub">anchored {timeAgo(b.anchoredAt)}</div> : null}</td>
                        <td className="right">{b.status !== 'anchored' ? <Button size="sm" icon="refresh" loading={busy === `batch:${b.id}`} onClick={() => void retryBatch(b)}>Retry</Button> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={batchPage} limit={10} total={batches.total} onPage={setBatchPage} />
            </>
          )
        ) : !txs ? <Loading /> : txs.transactions.length === 0 ? (
          <EmptyState icon="link" title="No chain transactions" text="Registration, revocation and anchor transactions appear here once a capsule or receipt batch is submitted to the chain." />
        ) : (
          <>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Kind</th><th>Reference</th><th>Transaction hash</th><th>Contract</th><th>Status</th><th>Block</th><th>Created</th></tr></thead>
                <tbody>
                  {txs.transactions.map((t: any) => (
                    <tr key={t.id}>
                      <td className="small">{t.kind.replace(/_/g, ' ')}</td>
                      <td>{t.refId?.startsWith('vc_cap') || t.refId?.startsWith('cap_') ? <Link to={`/capsules/${t.refId}`} className="mono small">{t.refId}</Link> : <span className="mono small">{t.refId}</span>}</td>
                      <td>{t.txHash ? <><Hash value={t.txHash} chars={14} />{explorer(t.txHash) ? <div><a href={explorer(t.txHash)!} target="_blank" rel="noreferrer" className="tiny">Explorer ↗</a></div> : null}</> : <span className="faint">-</span>}{t.error ? <div className="sub" style={{ color: 'var(--danger)', whiteSpace: 'normal', maxWidth: 260 }}>{t.error}</div> : null}</td>
                      <td className="mono tiny">{t.contractAddress ? <Hash value={t.contractAddress} chars={10} /> : '-'}</td>
                      <td><StatusBadge status={t.status} /></td>
                      <td>{t.blockNumber ?? '-'}</td>
                      <td className="muted nowrap">{timeAgo(t.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={txPage} limit={15} total={txs.total} onPage={setTxPage} />
          </>
        )}
      </div>

      <div className="mt-3 small muted row" style={{ gap: 6 }}>
        <Icon name="info" size={14} />
        Chain confirmation is asynchronous and never blocks a tool call. Accepted receipts are signed by the gateway immediately and included in the next Merkle batch.
      </div>
    </>
  );
}
