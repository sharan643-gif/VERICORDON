import { Link } from 'react-router-dom';
import { BrandMark, Icon } from '../components/Icon';

const FLOW = [
  ['01', 'Identify agent', 'Agent credential is verified on every request.'],
  ['02', 'Verify capsule', 'Ed25519 signature, policy hash, expiry, revocation and budget.'],
  ['03', 'Inspect', 'Deterministic detectors scan arguments, paths, URLs, shell and schemas.'],
  ['04', 'OPA policy', 'Rego decision runs fail-closed. No policy answer means deny.'],
  ['05', 'Approval / execute', 'Sensitive calls pause for a human. Bound single-use approvals gate the retry.'],
  ['06', 'Sign receipt', 'An Ed25519 receipt is chained and batched into an on-chain Merkle root.'],
];

const FEATURES = [
  {
    icon: 'key',
    title: 'Task Capsules',
    text: 'Signed, short-lived permission objects for one task: allowed tools, resource scope, argument constraints, execution budget, expiry, approval rules and policy version binding.',
  },
  {
    icon: 'plug',
    title: 'MCP security gateway',
    text: 'A real MCP endpoint that intercepts initialize, tools/list and tools/call. Streamable HTTP upstreams and STDIO servers go through the same enforcement path.',
  },
  {
    icon: 'shield',
    title: 'OPA / Rego policies',
    text: 'Deterministic policy decisions with version history, test simulation, publishing and rollback. The policy engine is fail-closed.',
  },
  {
    icon: 'alert',
    title: 'Deterministic security intel',
    text: 'Detectors for secret exposure, credential access, path traversal, dangerous shell, SSRF, tool poisoning, schema changes and prompt injection.',
  },
  {
    icon: 'receipt',
    title: 'Verifiable receipts',
    text: 'Every decision creates an Ed25519-signed receipt with a hash chain. Export, import and verify receipts independently of the platform.',
  },
  {
    icon: 'link',
    title: 'Blockchain anchoring',
    text: 'Task Capsule hashes, revocations and Merkle roots of receipt batches are anchored on-chain. Inclusion proofs verify on-chain and off-chain.',
  },
];

export default function Landing() {
  return (
    <div className="landing">
      <div className="landing-bg" />
      <nav className="landing-nav">
        <div className="row" style={{ gap: 10 }}>
          <BrandMark size={30} />
          <span className="brand-name" style={{ fontSize: 17 }}>Veri<span style={{ color: 'var(--accent)' }}>Cordon</span></span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Link to="/login" className="btn btn-ghost">Sign in</Link>
          <Link to="/register" className="btn btn-primary">Get started</Link>
        </div>
      </nav>

      <header className="landing-hero">
        <div>
          <span className="eyebrow"><Icon name="shield" size={13} /> AI agent security infrastructure</span>
          <h1>Every AI action deserves permission.<br /><em>Every permission deserves proof.</em></h1>
          <p className="landing-lead">
            VeriCordon sits between autonomous AI agents and their connected tools. It evaluates every mediated tool call against
            temporary cryptographic permissions, deterministic policies and human approvals - then signs the evidence and anchors it.
          </p>
          <div className="landing-cta">
            <Link to="/register" className="btn btn-primary btn-lg">Start securing agents <Icon name="arrowRight" size={15} /></Link>
            <a href="#architecture" className="btn btn-lg">See the architecture</a>
          </div>
          <div className="landing-meta">
            <span>Task-scoped cryptographic authorization</span>
            <span>MCP native</span>
            <span>OPA / Rego</span>
            <span>Local-first</span>
          </div>
        </div>

        <div className="hero-terminal">
          <div className="term-head">
            <span className="term-dot" style={{ background: '#fb5b6e' }} />
            <span className="term-dot" style={{ background: '#f5a524' }} />
            <span className="term-dot" style={{ background: '#2fd6a3' }} />
            <span className="faint small" style={{ marginLeft: 8 }}>vericordon - task capsule + gateway</span>
          </div>
          <pre>{`$ vericordon capsule create --agent agt_docs01 \\
    --server srv_github --tool read_file --tool create_pr \\
    --path "docs/*" --repo acme/docs \\
    --approval-tool create_pr \\
    --max-executions 30 --expires-minutes 30

capsule  cap_7f3a91c2e8b4   status active
policy   baseline-default v3  2f743cf2349e…
budget   0 / 30 executions     expires in 30m

$ vericordon mcp proxy --server srv_github

# agent -> gateway: tools/call create_pr { repo: "acme/docs" }
< -32003 approval_required  apr_9c21e4  (paused)
# human approves in Approval Center -> single-use token

# agent retries with approval token
< 200 OK  receipt rcpt_41b2e8f0  ✓ signed
   merkle root anchored  tx 0x8a1f… block 42`}</pre>
        </div>
      </header>

      <section className="landing-section" id="architecture">
        <h2>Authorization at the tool boundary</h2>
        <p className="section-lead">
          VeriCordon does not trust an agent because it is registered. Every tool call is verified from identity to receipt, and unknown operations are denied by default.
        </p>
        <div className="flow">
          {FLOW.map(([n, title, text]) => (
            <div className="flow-step" key={n}>
              <span className="n">{n}</span>
              <strong>{title}</strong>
              {text}
            </div>
          ))}
        </div>
      </section>

      <section className="landing-section">
        <h2>Built for real agent deployments</h2>
        <p className="section-lead">A complete control plane for developers, MCP server authors and platform teams that deploy autonomous agents.</p>
        <div className="feature-grid">
          {FEATURES.map((f) => (
            <div className="feature" key={f.title}>
              <span className="f-icon"><Icon name={f.icon} size={17} /></span>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="landing-section">
        <div className="card card-pad" style={{ display: 'flex', gap: 24, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div style={{ maxWidth: 620 }}>
            <h2>Give your agents a cordon, not a blank cheque.</h2>
            <p className="section-lead">
              Create an organisation, register an agent, connect an MCP server and issue a Task Capsule in minutes. Start locally with no paid external API.
            </p>
          </div>
          <div className="row">
            <Link to="/register" className="btn btn-primary btn-lg">Create an account <Icon name="arrowRight" size={15} /></Link>
            <Link to="/docs" className="btn btn-lg">Read the docs</Link>
          </div>
        </div>
      </section>

      <footer className="landing-foot">
        <div className="landing-foot-inner">
          <span>VeriCordon - AI Agent Authorization &amp; Security Infrastructure</span>
          <span>Open source · MIT licence · Security boundaries documented in SECURITY.md</span>
        </div>
      </footer>
    </div>
  );
}
