# Threat model

## Assets

- Organisation accounts, sessions, API keys and agent credentials.
- Task Capsules (signed permission objects) and organisation signing keys.
- Gateway signing key and execution receipts.
- MCP server configurations, including encrypted environment variables and headers.
- Audit ledger, security events, approvals and blockchain commitments.
- Upstream tools, resources and data reachable through MCP servers.

## Actors

- **Insider user** with a valid account, possibly with a low role.
- **AI agent** controlled by the customer or influenced by untrusted content (prompt
  injection, tool poisoning).
- **Compromised MCP server** returning manipulated descriptions, schemas or outputs.
- **External attacker** without credentials, or with stolen tokens.
- **Malicious tenant** on the same deployment.

## Trust boundaries

| Boundary | Assumption |
| --- | --- |
| Browser → API | Untrusted; session/API key + CSRF, CORS, CSP |
| Agent → Gateway | Untrusted; agent token + capsule token + server id verified per request |
| Gateway → API internal | Trusted LAN path protected by shared internal token |
| API → OPA | Required for decisions; outage fails closed |
| API → DB / Redis / Chain | Trusted infrastructure; secrets encrypted at rest |
| Gateway → MCP server | Untrusted upstream; never bypasses authorization |
| On-chain data | Public; hashes and minimal metadata only |

## Threats and mitigations

| Threat | Mitigation |
| --- | --- |
| Agent calls an unlisted or forbidden tool | Capsule allowlist/denylist checked before execution; default deny |
| Agent exceeds its task scope (path traversal, other repo, other host) | Normalised resource globs for paths/repos/hosts/databases; argument constraints; traversal detectors |
| Agent exceeds execution budget | Atomic budget check and consumption (`used_executions < max_executions`) |
| Expired or revoked capsule reused | Expiry and revocation checked server-side on every call; agent revocation revokes capsules |
| Forged or tampered capsule token | Ed25519 signature over canonical payload + payload hash + issuer key lookup + agent/org binding |
| Stolen agent token without capsule | Both tokens plus server id are required; agent status and credential revocation are checked |
| Replayed request or approval | Per-capsule request-id replay store; single-use approvals bound to exact operation hash with expiry |
| Approval reused for a different operation | Approval stores the operation hash (tool + arguments + server + capsule + request id) and is consumed once |
| Tool poisoning / malicious tool description | Deterministic description detectors, schema pinning; description shown to user for approval; never auto-approved |
| MCP tool schema silently changed | Schema hash compared to approved hash; change event raised and calls blocked until approval |
| Prompt injection in tool results or descriptions | Detectors flag injection indicators; enforcement is deterministic, never delegated to an LLM |
| Secret exfiltration in arguments | Redaction, secret/credential detectors, sensitive-path blocks, high-severity findings block via policy |
| SSRF through tool arguments | URL validation, private/link-local/implicit metadata host detection |
| Dangerous shell / destructive operations | Dangerous command and destructive-category detectors; approval or block |
| Policy engine outage | Fail closed: gateway denies when OPA/API is unavailable; security test covers this |
| Cross-tenant access | Every query is org-scoped; receipt verification rejects receipts from another org |
| Stolen session cookie | HTTP-only SameSite=Lax cookie, CSRF token, Secure in production, expiry |
| Brute force | Rate limits on login/register; scrypt hashing |
| SQL injection | Parameterized queries everywhere |
| Malicious STDIO MCP process | Gateway enforces authorization; optional container launch with network disabled; documented boundary: proxying alone does not sandbox a local process |
| Database or config leakage | Secrets encrypted with AES-256-GCM; tokens stored hashed; logs omit bodies/secrets |
| Fake or fabricated blockchain evidence | Addresses/transactions come from real deployments/RPC only; UI shows local/unavailable state; verification checks on-chain root and proof |
| LLM analyst abuse | Optional, advisory only; redacted/payload-free prompts; cannot authorize or override deterministic rules |

## Residual risks

- A compromised API host or database administrator can read secrets in memory or bypass
  application logic.
- In-memory rate limits and replay checks are per process and reset on restart (replay nonces
  for capsules are stored in the database; request-rate limits are in memory).
- STDIO servers run by the host outside the container option are not OS-sandboxed.
- Local development keys (Anvil account #0, Compose defaults) must never be used for real
  assets.
- The system has not undergone independent penetration testing or formal audit.
