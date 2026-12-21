import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { useLive } from '../live';
import { Icon } from '../components/Icon';
import { Alert, Badge, Button, CopyButton, EmptyState, ErrorAlert, Field, Loading, Modal, PageHead, StatusBadge, fmtDate, timeAgo, useToast } from '../components/ui';

const CATEGORIES = ['general', 'filesystem', 'github', 'database', 'network', 'shell', 'external_api', 'sensitive_data', 'destructive'];

export function Policies() {
  const [policies, setPolicies] = useState<any[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', category: 'general', publish: true });
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { version } = useLive();
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const res = await api('/policies');
      setPolicies(res.policies);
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
      const res = await api('/policies', { body: form });
      setShowNew(false);
      navigate(`/policies/${res.policyId}`);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead
        title="Policies"
        sub="OPA / Rego policies decide every mediated tool call. Each Task Capsule is bound to one policy version and hash. Evaluation fails closed."
        actions={<Button icon="plus" variant="primary" onClick={() => setShowNew(true)}>New policy</Button>}
      />
      {error ? <div className="mb-3"><ErrorAlert error={error} /></div> : null}
      {!policies ? (
        <Loading />
      ) : policies.length === 0 ? (
        <div className="card"><EmptyState icon="shield" title="No policies" text="Create a policy starting from the fail-closed baseline." action={<Button variant="primary" icon="plus" onClick={() => setShowNew(true)}>New policy</Button>} /></div>
      ) : (
        <div className="grid grid-2">
          {policies.map((p) => (
            <Link key={p.id} to={`/policies/${p.id}`} className="card" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="card-head">
                <div className="row" style={{ gap: 10 }}>
                  <span className="stat-icon accent"><Icon name="shield" size={15} /></span>
                  <div><h3>{p.name}</h3><div className="tiny faint mono">{p.id}</div></div>
                </div>
                <Badge tone="gray" plain>{p.category}</Badge>
              </div>
              <div className="card-body stack" style={{ gap: 8 }}>
                <p className="small muted">{p.description || 'No description.'}</p>
                <div className="row-between small">
                  <span className="muted">Current version</span>
                  <span>{p.currentVersion !== null ? <Badge tone="green">v{p.currentVersion} published</Badge> : <Badge tone="warn">No published version</Badge>}</span>
                </div>
                <div className="row-between small">
                  <span className="muted">Policy hash</span>
                  <code className="hash">{p.currentHash ? `${p.currentHash.slice(0, 16)}…` : '-'}</code>
                </div>
                <div className="row-between tiny faint">
                  <span>{p.versionCount} version{p.versionCount === 1 ? '' : 's'}</span>
                  <span>updated {timeAgo(p.updatedAt)}</span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      <Modal open={showNew} onClose={() => setShowNew(false)} title="New policy" footer={<><Button variant="ghost" onClick={() => setShowNew(false)}>Cancel</Button><Button variant="primary" loading={busy} icon="shield" onClick={(e) => void create(e as any)}>Create policy</Button></>}>
        <form className="stack" onSubmit={create}>
          {formError ? <Alert tone="error">{formError}</Alert> : null}
          <Field label="Policy name" required>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="github-docs-policy" required autoFocus />
          </Field>
          <Field label="Description">
            <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What does this policy control?" />
          </Field>
          <Field label="Category" help="Used for organisation and filtering. The Rego source controls the actual decision.">
            <select className="select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <label className="check"><input type="checkbox" checked={form.publish} onChange={(e) => setForm({ ...form, publish: e.target.checked })} />Publish version 1 immediately (starts from the fail-closed baseline policy)</label>
        </form>
      </Modal>
    </>
  );
}

const SAMPLE_INPUT = {
  agent: { id: 'agt_example', status: 'active' },
  capsule: {
    id: 'vc_cap_example',
    allowedOperations: [{ serverId: 'srv_example', toolName: 'read_file', requiresApproval: false }],
    forbiddenOperations: [],
    maxExecutions: 10,
    usedExecutions: 0,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    revoked: false,
  },
  tool: { name: 'read_file', serverId: 'srv_example', category: 'filesystem.read', description: '' },
  arguments: { path: 'docs/README.md' },
  findings: [],
  approval: { valid: false, operationHash: '' },
  context: { nowNs: Date.now() * 1_000_000, operationHash: '', requestId: 'req_example' },
};

const REFERENCE = `Input (data.vericordon.decision):

  input.agent      { id, status }
  input.capsule    { id, allowedOperations[{serverId, toolName, requiresApproval}],
                     forbiddenOperations[{serverId, toolName}], maxExecutions,
                     usedExecutions, expiresAt (RFC3339), revoked }
  input.tool       { name, serverId, category, description, schemaHash }
  input.arguments  redacted tool arguments
  input.findings   [{ category, severity, title }]
  input.approval   { valid, operationHash }
  input.context    { nowNs, operationHash, requestId }

Required output (object):

  {
    "allow": boolean,
    "requiresApproval": boolean,
    "approvalSatisfied": boolean,
    "reason": string,
    "category": string,
    "violations": [{ "rule": string, "message": string, "severity": string }]
  }

The gateway maps a decision to:
  allow               when allow = true and there are no violations
  approval_required   when the only violation is approval_required
  deny                in every other case, or when OPA fails (fail closed)`;

export function PolicyDetail() {
  const { id } = useParams();
  const { version: liveVersion } = useLive();
  const { push } = useToast();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<unknown>(null);
  const [rego, setRego] = useState('');
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [tab, setTab] = useState<'test' | 'versions' | 'reference'>('test');
  const [inputText, setInputText] = useState(JSON.stringify(SAMPLE_INPUT, null, 2));
  const [testResult, setTestResult] = useState<any>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmRollback, setConfirmRollback] = useState<any>(null);

  const applyVersion = useCallback((v: any, preferCurrent = false) => {
    if (!v) return;
    setRego(v.rego);
    setSelectedVersionId(v.id);
    setNote('');
  }, []);

  const load = useCallback(async (preferVersionId?: string) => {
    try {
      const res = await api(`/policies/${id}`);
      setData(res);
      setError(null);
      setSelectedVersionId((prev) => {
        const target = preferVersionId ? res.versions.find((v: any) => v.id === preferVersionId) : null;
        if (target) {
          setRego(target.rego);
          return target.id;
        }
        if (prev && res.versions.some((v: any) => v.id === prev)) {
          const cur = res.versions.find((v: any) => v.id === prev);
          if (cur && !cur.rego) return prev;
          return prev;
        }
        const current = res.versions.find((v: any) => v.id === res.policy.currentVersionId) ?? res.versions.find((v: any) => v.status === 'draft') ?? res.versions[0];
        if (current && !prev) setRego(current.rego);
        return current?.id ?? null;
      });
    } catch (e) {
      setError(e);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load, liveVersion]);

  const versions: any[] = data?.versions ?? [];
  const selected = useMemo(() => versions.find((v: any) => v.id === selectedVersionId), [versions, selectedVersionId]);
  const dirty = Boolean(selected && rego !== selected.rego);
  const isCurrent = data?.policy?.currentVersionId === selectedVersionId;

  if (error && !data) return <><div className="breadcrumb"><Link to="/policies">Policies</Link> /</div><ErrorAlert error={error} /></>;
  if (!data) return <Loading />;

  const runTest = async (useDraft: boolean) => {
    setTestError(null);
    setTestResult(null);
    let input: unknown = undefined;
    try {
      input = inputText.trim() ? JSON.parse(inputText) : undefined;
    } catch {
      setTestError('Sample input is not valid JSON.');
      return;
    }
    setBusy('test');
    try {
      const res = await api(`/policies/${id}/test`, { body: useDraft ? { rego, input } : { versionId: selectedVersionId, input } });
      setTestResult(res);
      setTab('test');
    } catch (e) {
      setTestError(errorMessage(e));
      setTab('test');
    } finally {
      setBusy(null);
    }
  };

  const saveDraft = async () => {
    setActionError(null);
    setBusy('save');
    try {
      const res = await api(`/policies/${id}`, { method: 'PUT', body: { rego, note: note || 'Draft saved from the policy editor' } });
      push({ title: `Draft v${res.version.version} saved`, message: 'Test it, then publish to make it available to new Task Capsules.' });
      setNote('');
      await load(res.version.id);
      setTab('versions');
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const publish = async (versionId: string) => {
    setActionError(null);
    setBusy('publish');
    try {
      const res = await api(`/policies/${id}/versions/${versionId}/publish`, { body: {} });
      push({ title: `Published v${res.version.version}`, message: `Policy hash ${res.version.hash.slice(0, 16)}… is now current. New capsules bind to this hash.` });
      await load(versionId);
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const rollback = async (v: any) => {
    setConfirmRollback(null);
    setBusy('rollback');
    try {
      const res = await api(`/policies/${id}/versions/${v.id}/rollback`, { body: {} });
      push({ title: `Rolled back to v${v.version}`, message: `Created and published v${res.version.version} with the same Rego source.` });
      await load(res.version.id);
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="breadcrumb"><Link to="/policies">Policies</Link> / <span className="mono">{data.policy.id}</span></div>
      <PageHead
        title={data.policy.name}
        sub={<>{data.policy.description || 'OPA/Rego authorization policy.'} <Badge tone="gray" plain>{data.policy.category}</Badge></>}
        actions={<>
          <Button icon="play" loading={busy === 'test'} onClick={() => void runTest(true)}>Test editor content</Button>
          <Button icon="plus" loading={busy === 'save'} onClick={() => void saveDraft()} disabled={!dirty}>Save as new draft</Button>
          {selected && selected.status !== 'published' ? (
            <Button icon="check" variant="primary" loading={busy === 'publish'} disabled={dirty} onClick={() => void publish(selected.id)} title={dirty ? 'Save the draft first' : ''}>Publish v{selected.version}</Button>
          ) : null}
        </>}
      />
      {actionError ? <div className="mb-3"><Alert tone="error">{actionError}</Alert></div> : null}

      <div className="split">
        <div className="card">
          <div className="card-head">
            <div className="row" style={{ gap: 8 }}>
              <h3>Rego editor</h3>
              {selected ? (
                <>
                  <Badge tone={selected.status === 'published' ? 'green' : selected.status === 'draft' ? 'cyan' : 'gray'}>{selected.status === 'published' ? `v${selected.version} published` : selected.status === 'draft' ? `v${selected.version} draft` : `v${selected.version} archived`}</Badge>
                  {isCurrent && selected.status === 'published' ? <Badge tone="green">current</Badge> : null}
                  {dirty ? <Badge tone="warn">unsaved changes</Badge> : null}
                </>
              ) : null}
            </div>
            <span className="hint mono">{selected?.hash ? selected.hash.slice(0, 18) + '…' : ''}</span>
          </div>
          <div className="card-body stack">
            <textarea
              className="textarea code"
              style={{ minHeight: 520, whiteSpace: 'pre', fontSize: 12.5, lineHeight: 1.55, tabSize: 2 }}
              value={rego}
              onChange={(e) => setRego(e.target.value)}
              spellCheck={false}
              aria-label="Rego policy source"
            />
            <div className="row wrap">
              <div className="grow"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for this draft (optional)" maxLength={300} /></div>
              <Button icon="play" loading={busy === 'test'} onClick={() => void runTest(true)}>Test draft</Button>
              <Button icon="plus" loading={busy === 'save'} disabled={!dirty} onClick={() => void saveDraft()}>Save draft</Button>
            </div>
            {selected ? (
              <div className="tiny faint">
                Viewing {selected.status} v{selected.version}{selected.publishedAt ? ` · published ${fmtDate(selected.publishedAt)}` : ` · created ${fmtDate(selected.createdAt)}`}. Editing the text and saving creates a new draft version; published versions are immutable.
              </div>
            ) : null}
          </div>
        </div>

        <div className="card">
          <div className="card-body">
            <div className="tabs">
              <button className={`tab${tab === 'test' ? ' active' : ''}`} onClick={() => setTab('test')}>Test &amp; simulate</button>
              <button className={`tab${tab === 'versions' ? ' active' : ''}`} onClick={() => setTab('versions')}>Versions ({versions.length})</button>
              <button className={`tab${tab === 'reference' ? ' active' : ''}`} onClick={() => setTab('reference')}>Reference</button>
            </div>

            {tab === 'test' ? (
              <div className="stack">
                <Field label="Sample input (JSON)" help="Defaults to a permitted read_file call. Change tool, capsule or arguments to simulate scenarios.">
                  <textarea className="textarea code" rows={14} value={inputText} onChange={(e) => setInputText(e.target.value)} spellCheck={false} />
                </Field>
                <div className="row">
                  <Button icon="play" variant="primary" loading={busy === 'test'} onClick={() => void runTest(true)}>Run test</Button>
                  <Button icon="refresh" variant="ghost" onClick={() => setInputText(JSON.stringify({ ...SAMPLE_INPUT, context: { ...SAMPLE_INPUT.context, nowNs: Date.now() * 1_000_000 } }, null, 2))}>Reset sample</Button>
                </div>
                {testError ? <Alert tone="error">{testError}</Alert> : null}
                {testResult ? (
                  testResult.ok ? (
                    <div className="stack" style={{ gap: 10 }}>
                      <Alert tone={testResult.decision.allow ? 'ok' : 'warn'}>
                        <strong>
                          {testResult.decision.allow ? 'ALLOW' : testResult.decision.requiresApproval && !testResult.decision.approvalSatisfied ? 'APPROVAL REQUIRED' : 'DENY'}
                        </strong>
                        {' - '}{testResult.decision.reason}
                      </Alert>
                      <dl className="kv">
                        <dt>Category</dt><dd>{testResult.decision.category}</dd>
                        <dt>Requires approval</dt><dd>{String(testResult.decision.requiresApproval)}</dd>
                        <dt>Approval satisfied</dt><dd>{String(testResult.decision.approvalSatisfied)}</dd>
                        <dt>Engine</dt><dd>OPA ({testResult.decision.engine})</dd>
                        <dt>Policy hash</dt><dd><code className="hash">{testResult.hash}</code></dd>
                      </dl>
                      {testResult.decision.violations?.length ? (
                        <div>
                          <div className="label mb-2">Violations</div>
                          <div className="stack" style={{ gap: 6 }}>
                            {testResult.decision.violations.map((v: any, i: number) => (
                              <div key={i} className="alert"><span className="tag">{v.rule}</span><span>{v.message}</span></div>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <Alert tone="error"><strong>Policy error:</strong> {testResult.error}</Alert>
                  )
                ) : null}
              </div>
            ) : null}

            {tab === 'versions' ? (
              <div className="stack">
                {versions.map((v) => (
                  <div key={v.id} className={`permission-card${v.id === selectedVersionId ? ' selected' : ''}`} style={v.id === selectedVersionId ? { borderColor: 'var(--accent)' } : undefined}>
                    <div className="row-between wrap">
                      <div className="row" style={{ gap: 8 }}>
                        <strong>v{v.version}</strong>
                        <StatusBadge status={v.status} />
                        {v.id === data.policy.currentVersionId ? <Badge tone="green">current</Badge> : null}
                      </div>
                      <span className="tiny faint">{fmtDate(v.publishedAt ?? v.createdAt)}</span>
                    </div>
                    <div className="small muted">{v.note || 'No note.'}</div>
                    <div className="tiny faint mono">hash {v.hash}</div>
                    <div className="row wrap">
                      <Button size="sm" variant="ghost" icon="eye" onClick={() => { applyVersion(v); setTab('test'); }}>Open in editor</Button>
                      {v.status !== 'published' ? <Button size="sm" icon="check" loading={busy === 'publish'} onClick={() => void publish(v.id)}>Publish</Button> : null}
                      {v.status === 'archived' || (v.status === 'published' && v.id !== data.policy.currentVersionId) ? (
                        <Button size="sm" variant="ghost" icon="refresh" onClick={() => setConfirmRollback(v)}>Rollback to this version</Button>
                      ) : null}
                      {v.id !== data.policy.currentVersionId && v.status !== 'archived' ? (
                        <Button size="sm" variant="ghost" icon="refresh" onClick={() => setConfirmRollback(v)}>Rollback</Button>
                      ) : null}
                    </div>
                  </div>
                ))}
                <Alert tone="info">Publishing a version archives the previous published version. New Task Capsules bind to the current published version and its hash; existing capsules keep the version they were issued with.</Alert>
              </div>
            ) : null}

            {tab === 'reference' ? (
              <div className="stack">
                <div className="row-between"><span className="label">Policy input / output contract</span><CopyButton value={REFERENCE} label="Copy" /></div>
                <pre className="code-block" style={{ fontSize: 11.5 }}>{REFERENCE}</pre>
                <Alert tone="info">Deterministic detectors run before OPA. High or critical findings add a <code>security_finding</code> entry to <code>input.findings</code> and are denied. An LLM can explain findings in Threat Intelligence, but it can never authorize an operation.</Alert>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <Modal
        open={Boolean(confirmRollback)}
        onClose={() => setConfirmRollback(null)}
        title={`Rollback to version ${confirmRollback?.version}?`}
        footer={<><Button variant="ghost" onClick={() => setConfirmRollback(null)}>Cancel</Button><Button variant="primary" icon="refresh" loading={busy === 'rollback'} onClick={() => confirmRollback && void rollback(confirmRollback)}>Create and publish rollback version</Button></>}
      >
        <Alert tone="warn">Rollback creates a new version with the same Rego source as v{confirmRollback?.version} and publishes it as current. Existing history is kept.</Alert>
      </Modal>
    </>
  );
}
