# Deployment

## Prerequisites

- Node.js >= 22.5, npm
- Optional: OPA binary (`.tools/bin/opa`) or OPA server (`OPA_URL`)
- Optional: Foundry (`anvil`, `forge`, `cast`) for contracts and local chain
- Optional: Docker + Docker Compose

## Native local deployment (verified)

```bash
cp .env.example .env
# Fill SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL
npm install
npm run db:migrate
npm run seed          # optional demo account: demo@vericordon.dev / Demo-Password-12345
npm run chain:local   # optional: starts Anvil and deploys contracts, writes data/deployments.local.json
npm run dev           # API :4000, gateway :4010, web :5173
```

Health checks: `GET http://127.0.0.1:4000/health` and `GET http://127.0.0.1:4010/health`.
The API prints its database dialect, policy engine mode, blockchain mode and gateway key id.

Application data is stored in Supabase PostgreSQL. `VERICORDON_DATA_DIR` (default `./data`)
holds only local runtime files:

- `master.key` — generated encryption key when `MASTER_KEY` is empty.
- `deployments.local.json` — local chain deployment addresses.

## Supabase

Set the four Supabase variables and restart the API:

- `SUPABASE_URL` — project URL.
- `SUPABASE_ANON_KEY` — public anon key (safe for the browser Realtime subscription).
- `SUPABASE_SERVICE_ROLE_KEY` — service-role key, API server only (never frontend code).
- `DATABASE_URL` — Supabase PostgreSQL connection string with SSL.

Migrations in `supabase/migrations` apply automatically at startup or with
`npm run db:migrate`. They create all tables, enable Row Level Security on every tenant
table, add Supabase Auth user sync and add Realtime publication tables. Full setup steps
are in the README section "Supabase setup".

Automated tests use a test-only embedded database when Supabase is not configured. Do not
use that fallback as the product database.

## Docker Compose

```bash
docker compose up --build
docker compose run --rm api node --import tsx scripts/seed.ts
```

Services:

| Service | Host port | Notes |
| --- | --- | --- |
| web | 5173 | nginx serving the built dashboard and proxying API/WebSocket |
| api | 4000 | Runs migrations against Supabase at startup |
| gateway | 4010 | MCP endpoint `/mcp` |
| redis | 6379 | Started for local parity; not used by the API yet |
| opa | 8181 | Loads `infrastructure/opa/policies/vericordon.rego` |
| chain | 8545 | Anvil; deploys contracts and writes `/data/deployments.json` |

The API reads `deployments.json` from the shared `vericordon-data` volume.

**Verification note:** Docker was not installed in the development environment where this
repository was completed, so `docker compose up --build` was not executed or syntax-checked
with Docker here. If a container fails to start, check `docker compose logs <service>`; the
native local stack and all test suites are verified.

For a real environment change at least:

- `MASTER_KEY` (32-byte hex)
- `INTERNAL_SERVICE_TOKEN`
- Supabase URL, keys and `DATABASE_URL` (service-role key server-side only)
- `WEB_ORIGIN` and TLS termination
- Chain relayer/deployer keys (never the public Anvil key)

## Public testnet deployment

1. Fund a testnet account and export `DEPLOYER_PRIVATE_KEY` (keep it out of source control
   and the database).
2. Deploy contracts:

   ```bash
   node scripts/contracts.mjs deploy --rpc-url "$CHAIN_RPC_URL" --private-key "$DEPLOYER_PRIVATE_KEY" --broadcast
   ```

3. Set `CHAIN_ID`, `CHAIN_RPC_URL`, `REGISTRY_ADDRESS`, `REVOCATION_REGISTRY_ADDRESS`,
   `RECEIPT_ANCHOR_ADDRESS`, `CHAIN_RELAYER_PRIVATE_KEY`, `CHAIN_EXPLORER_URL` to the deployed
   values. Use a dedicated relayer key with limited funds, not the deployer key, where
   possible.
4. Restart the API. `GET /health` reports `blockchain.mode: "testnet"`. The dashboard labels
   the environment and links transactions through the explorer URL.

Do not invent addresses. The service reports the chain as unavailable when addresses or RPC
are missing; authorization and offline receipt verification keep working.

## Production checklist

- [ ] TLS in front of web/API; `NODE_ENV=production`; Secure cookies
- [ ] Strong unique `MASTER_KEY`; backed up securely (losing it makes encrypted secrets unreadable)
- [ ] Strong `INTERNAL_SERVICE_TOKEN`
- [ ] Supabase project with backups, RLS policies applied and restricted network access
- [ ] Service-role key present only in the API server environment, never in frontend code
- [ ] OPA reachable; monitoring on `/health` (`policyEngine.available`)
- [ ] Chain relayer key isolated; monitor failed anchors and use **Retry failed**
- [ ] Reverse proxy request-size limits aligned with `MAX_REQUEST_BYTES`
- [ ] Log collection without request bodies; alert on high/critical security events
- [ ] Review known limitations in the README; the product is not independently audited
