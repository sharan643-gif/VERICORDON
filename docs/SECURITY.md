# Security

VeriCordon is security-critical software. This document describes the controls that are
implemented, where they live and their boundaries. It is **not** a certification or audit
report.

## Cryptography

| Purpose | Implementation |
| --- | --- |
| Task Capsule signature | Ed25519 per organisation (`organizations.signing_private_key_enc`) |
| Receipt signature | Ed25519 gateway key (`gateway_keys`, one active key) |
| Signature input | Canonical JSON (`packages/shared` `canonicalize`) |
| Token hashing | SHA-256 (`hashToken`); sessions, API keys and agent tokens are stored hashed |
| Password hashing | scrypt with random salt (`hashPassword` / `verifyPassword`) |
| Secret encryption | AES-256-GCM (`encryptSecret` / `decryptSecret`) with master key |
| Receipt batching | Merkle tree over receipt leaf hashes; inclusion proofs verified offline and on-chain |
| Idempotency / concat | `safeEqualHex` constant-time comparison for hex digests |

The master key comes from `MASTER_KEY` or is generated and stored in
`VERICORDON_DATA_DIR/master.key` (mode 0600). Encrypted fields: organisation signing private
keys, MCP server `env` and request `headers`, gateway private key.

## Authentication and authorization

- Passwords: at least 10 characters, scrypt hashed. Login and registration are rate-limited.
- Sessions: 32-byte random token, stored hashed, 7-day expiry, HTTP-only SameSite=Lax cookie
  (`Secure` when `NODE_ENV=production`).
- CSRF: cookie-authenticated state-changing requests require the `x-csrf-token` header that
  matches the session. API-key and gateway internal calls are exempt because they do not rely
  on cookies.
- API keys: `vc_live_...` tokens stored hashed, scoped `read`/`write`/`admin`, mapped to
  effective roles viewer/member/admin, revocable.
- RBAC: `viewer` read-only, `member` operates agents/capsules/servers, `admin` configures
  policies, API keys, members, `owner` manages ownership; last owner cannot be removed.
- Every data query includes `org_id` scoping; cross-tenant IDs return not found/forbidden.
- Gateway credentials: agent token (`vc_agt_...`), capsule token (`vc_cap_...`) and target
  server id are all required and verified server-side.

## Runtime enforcement

- Default deny: unknown tools, unlisted tools, forbidden tools, expired/revoked capsules,
  inactive agents, exhausted budgets, out-of-scope resources and expired or missing
  approvals are denied.
- Resource rules normalize paths (blocking traversal, backslash and alternate separators) and
  check globs for paths, repositories, hosts and databases.
- Argument constraints support length, regex, equality and set checks (validated on creation).
- Replay protection: each `x-vericordon-request-id` is recorded per capsule; duplicates are
  denied. Capsule tokens include a random nonce; gateway authorization ids are single-use.
- Tool-schema pinning: discovered tool schema hashes are stored; a changed schema raises a
  security event and blocks calls until a user approves the new schema. User-visible tool
  descriptions are scanned for poisoning patterns.
- Approvals are bound to the exact operation hash (agent, capsule, server, tool, arguments,
  request id) and capsule, expire after `APPROVAL_TTL_MINUTES`, and are single-use.
- Security detectors are deterministic. High/critical findings can block an operation through
  the OPA policy. An LLM explanation can never override a deterministic decision.
- Fail closed: if the API is unreachable, OPA fails/times out, capsule verification fails or
  the policy decision is missing, the gateway denies the call. Blocked calls are never
  forwarded to the upstream MCP server.
- Body size limits (`MAX_REQUEST_BYTES`, default 1mb), strict CORS allowlist, CSP and
  standard security headers, rate limits (login, register, API, gateway).
- Structured request logs include method, path, status and duration only; no bodies or
  secrets. Sensitive values are redacted before events are stored (`redact.ts`) and before
  optional AI analysis.

## Data and secrets

- Application data lives in Supabase PostgreSQL. Row Level Security is enabled on every
  tenant table; policies restrict anon/authenticated access to the caller's organisations
  through `auth.uid()` and membership checks.
- Supabase Auth verifies user passwords. The `SUPABASE_SERVICE_ROLE_KEY` is used only in
  the API server process, never in frontend code or browser bundles. The browser receives
  only `SUPABASE_URL` and `SUPABASE_ANON_KEY` for Realtime.
- No plaintext secrets in the database: password hashes (test fallback), token hashes and
  AES-GCM encrypted secret fields.
- Wallet/relayer private keys are read from environment variables only, never stored in the
  database, never logged and never returned by APIs.
- Only hashes and minimal metadata are written on-chain (capsule hash, issuer address,
  policy hash, expiry, revocation record, Merkle root, sequence numbers).
- Session cookie is HTTP-only; CSP restricts scripts, frames, forms and connections.
- Gateway and API secrets are never displayed in the dashboard after creation; agent tokens,
  API keys and capsule tokens are shown once.

## Infrastructure

- Docker Compose runs Redis, OPA, Anvil, API, gateway and web; the database is hosted
  Supabase configured through environment variables. Local defaults use public development
  keys; change `MASTER_KEY`, `INTERNAL_SERVICE_TOKEN` and relayer keys for any real
  environment.
- In production, run behind TLS so Secure cookies apply, restrict network access to
  Supabase/OPA/Redis and keep the API internal service token secret.

## Explicit security boundaries and limitations

- **STDIO proxying is not OS sandboxing.** `vericordon mcp proxy` forwards messages to the
  gateway, which enforces authorization. A malicious local STDIO process launched outside
  VeriCordon is outside that boundary. The gateway offers a container-image launch option
  (Docker with network disabled) for stronger isolation, which still depends on the host
  container runtime.
- **The policy engine relies on OPA.** If OPA is unavailable every call is denied; this is
  intentional but means OPA availability is part of the enforcement path.
- **In-memory rate limits** reset on restart and are per process.
- **Redis is not currently used** for rate limits or nonces (see Compose note).
- **AI analyst is advisory** and disabled without `GEMINI_API_KEY`; it receives redacted
  summaries, not raw credentials or confidential payloads.
- **No formal certification, penetration test or independent audit** has been performed.
  Do not describe VeriCordon as certified or independently audited.
- Demo credentials in scripts, tests and Compose are public development values only.
