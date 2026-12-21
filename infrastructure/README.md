# Infrastructure

This folder holds the local deployment configuration.

| Path | Purpose |
| --- | --- |
| `opa/policies/vericordon.rego` | Baseline OPA/Rego policy (default deny). The API tests it against the built-in default policy in `tests/unit/policy.test.ts`. |
| `docker/api.Dockerfile` | Image for `apps/api` and `apps/gateway`. |
| `docker/web.Dockerfile` | Builds the React web app and serves it with nginx. |
| `docker/nginx.conf` | Serves the SPA and proxies `/api`, `/health` and `/ws` to the API. |
| `docker/chain-entrypoint.sh` | Starts Anvil, deploys the contracts and writes `deployments.json` for the API. |

The primary database is hosted Supabase PostgreSQL (configured through environment
variables; there is no local Postgres container in `docker-compose.yml`). Redis uses
the official image for local parity. The database schema lives in `supabase/migrations`
and is applied automatically at API startup
or with `npm run db:migrate`.

Redis is started by Compose for local parity, but the current API keeps rate-limit
buckets in process memory. It is not required for the API to work.
