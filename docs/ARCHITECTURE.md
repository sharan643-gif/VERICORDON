# Architecture

VeriCordon is a TypeScript monorepo with clear service boundaries:

```
apps/
  api/       Management API + internal gateway authorization + receipt ledger + chain service
  gateway/   MCP security gateway (Streamable HTTP) and STDIO-to-HTTP proxy
  web/       React dashboard
packages/
  shared/            Shared types, canonical JSON, constants
  crypto/            Ed25519, hashing, AES-256-GCM, scrypt, Merkle trees
  policy-engine/     OPA/Rego evaluation (binary or OPA server) + default policy
  mcp-adapters/      MCP STDIO and Streamable HTTP clients
  receipt-verifier/  Offline receipt signature + Merkle verification
  sdk/               TypeScript SDK
  db/                Supabase adapter (Postgres queries, Auth and Realtime helpers)
supabase/           Supabase SQL migrations (schema, RLS, Auth sync, Realtime)
contracts/          Solidity contracts, Foundry tests and deploy script
cli/                vericordon CLI
examples/           Runnable SDK example
infrastructure/     OPA policy, Dockerfiles, nginx, chain entrypoint
scripts/            dev, migrate, seed, chain, contracts, tests, setup scripts
tests/              unit, integration, security, e2e
docs/               documentation and screenshots
```

## Components

### Web app (`apps/web`)

React 18 single-page application built by Vite. In development Vite proxies `/api`,
`/health` and `/ws` to the API. In Docker it is served by nginx with the same proxies.
All metrics come from backend endpoints; the UI has no hardcoded statistics.

### API (`apps/api`)

- Express 4 app on `PORT` (default 4000), API version prefix `/api/v1`.
- Authentication: Supabase Auth verifies email/password (admin API creates users); the
  API issues a cookie session (`vc_session`, HTTP-only, SameSite=Lax) and CSRF token.
  API keys (`vc_live_...`, stored hashed, scoped read/write/admin) map to capped roles.
  A Supabase Auth access token is also accepted as a Bearer token.
- Tenant isolation: every query filters by `org_id` from the authenticated context, and
  Supabase Row Level Security restricts anon/authenticated access to the caller's orgs.
- RBAC: `viewer < member < admin < owner`.
- Rate limiters: login, register, API, gateway (in-process fixed windows).
- WebSocket hub (`/ws`) pushes live org-scoped events after mutations. Events are also
  published to the Supabase Realtime channel `org:<orgId>` (service-role key server-side).
  The dashboard subscribes with the public URL and anon key from `/api/v1/meta`.
- Health endpoint `/health` reports database, policy engine, blockchain, AI analyst status.
- Internal endpoints `/internal/*` are authenticated with `INTERNAL_SERVICE_TOKEN` and only
  used by the gateway.

### MCP security gateway (`apps/gateway`)

- Streamable HTTP endpoint `POST /mcp` plus `GET /health`.
- Reads credentials from `Authorization: Bearer vc_agt_...` (or `x-vericordon-agent-token`),
  `x-vericordon-capsule`, `x-vericordon-server`, `x-vericordon-request-id`,
  `x-vericordon-approval`.
- `initialize` and `tools/list` validate the capsule context; `tools/list` is filtered to
  capsule-permitted tools.
- `tools/call` always calls the API `/internal/gateway/authorize` before contacting the
  upstream MCP server. After execution it calls `/internal/gateway/complete`, which
  consumes budget and creates the signed receipt.
- Upstream clients support STDIO (spawn) and Streamable HTTP.
- Any failure of the authorization service, policy engine or approval validation denies the
  call (fail closed). Denied calls never reach the MCP server.
- Rate limit: 300 requests per minute per agent token hash.

### Authorization engine (`apps/api/src/services/gateway.ts`)

Order of checks for a tool call:

1. Resolve agent credential (hash lookup, not revoked, agent active).
2. Decode and verify the Task Capsule token: issuer public key + Ed25519 signature, payload
   hash, capsule status, revocation, expiry, agent binding, org binding, server binding.
3. Verify tool permission, forbidden operations, resource rules (paths, repositories, hosts,
   databases) and argument constraints.
4. Check execution budget (`used < max`).
5. Replay protection: request id / nonce recorded per capsule; duplicate ids are denied.
6. Verify tool-schema pinning (unapproved schema changes block calls).
7. Run deterministic security detectors on tool name, arguments and metadata.
8. Evaluate OPA policy with capsule, tool, findings, approval state and context.
9. If approval is required and not satisfied, create an expiring approval request bound to
   the exact operation hash and return `approval_required` without executing.
10. Return allow/deny. On allow, the gateway executes upstream and `complete` consumes
    budget and writes a signed receipt.

### Persistence (`packages/db`)

SQL migrations in `supabase/migrations` create: organizations, users, memberships,
sessions, agents, agent_credentials, mcp_servers, mcp_tools, policies, policy_versions,
task_capsules, capsule_permissions, approvals, security_events, execution_receipts,
receipt_batches, blockchain_transactions, chain_deployments, api_keys, audit_logs,
gateway_nonces, gateway_authorizations, gateway_keys, schema_migrations.

They also enable Row Level Security on every table with organisation-scoped policies
(`vc_is_org_member`, `vc_has_org_role`), sync Supabase Auth users into `public.users`, and
add dashboard tables to the `supabase_realtime` publication.

`createDb` connects to Supabase PostgreSQL through `DATABASE_URL` (`pg` pool) and creates
Supabase clients for Auth and Realtime. Every query remains parameterized SQL with a
`Db` adapter. The service-role key is used only on the server. A test-only embedded
database is used only when automated tests set `NODE_ENV=test`/`VERICORDON_TEST_EMBEDDED_DB=1`.
Migrations run automatically at startup and via `npm run db:migrate`.

### Blockchain (`apps/api/src/services/chain.ts`)

- viem clients talk to the configured RPC.
- Capsule registration/revocation transactions are sent asynchronously and never block
  enforcement.
- Signed receipts are batched, Merkle roots computed, and anchored via `ReceiptAnchor`.
- Transaction status, block numbers and events are persisted in `blockchain_transactions`
  and `receipt_batches` and shown in the UI.
- Relayer keys come from the environment only; they are never stored in the database.

### Receipts (`apps/api/src/services/receipts.ts`, `packages/crypto`)

Each receipt contains receipt id, org id, agent id, capsule id, server id, tool name,
operation category, decision, reason, policy hash, timestamp, nonce, previous hash,
result hash, arguments hash, gateway key id and signature. The signing input is canonical
JSON. A per-org lock serialises sequence numbers and previous-hash chaining.

## Data flow for capsule issuance

1. UI/CLI/SDK sends capsule parameters to `POST /api/v1/capsules`.
2. API validates agent, server, discovered and schema-approved tools, resource rules,
   argument constraints, forbidden operations, budget and expiry.
3. API binds the capsule to the current published policy version hash.
4. API signs the capsule payload with the organisation's Ed25519 key and stores the payload,
   token, hash, signature and issuer key id.
5. API returns the capsule and its token once; the token is required by the gateway.

## Trust boundaries

- Browser ↔ API: untrusted network; authenticated by session/API key + CSRF.
- Agent ↔ Gateway: untrusted; authenticated by agent token + capsule token + server id.
- Gateway ↔ API internal: trusted shared-secret channel; not exposed publicly.
- API ↔ OPA: policy decision boundary; failure is fail-closed.
- API ↔ MCP servers: upstream tools are untrusted; their outputs are not executed by the API.
- API ↔ Database / Chain: storage boundaries; encrypted secrets at rest.
