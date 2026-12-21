# API reference

Base URL: `http://localhost:4000`. All management endpoints are under `/api/v1`.
Bodies are JSON. Errors use:

```json
{ "error": { "code": "validation_error", "message": "Human readable text", "details": null } }
```

## Authentication

- **Cookie session**: `POST /api/v1/auth/register` or `/login` sets `vc_session` (HTTP-only).
  For cookie-authenticated writes (`POST`, `PUT`, `PATCH`, `DELETE`), also send the
  `x-csrf-token` header returned by register/login/me.
- **API key**: `Authorization: Bearer vc_live_...`. Scopes cap the effective role
  (`read` = viewer, `write` = member, `admin` = admin).
- **Gateway only**: `x-internal-token` for `/internal/*`, provided by `INTERNAL_SERVICE_TOKEN`.

Pagination: `page` (1-based) and `limit` query parameters. Search: `search` where supported.
Run `GET /health` for service health and `GET /api/v1/meta` for product metadata.

## Auth

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/v1/auth/register` | Create user + organisation (`email`, `password`, `name`, `orgName`), starts session |
| POST | `/api/v1/auth/login` | Log in (`email`, `password`) |
| POST | `/api/v1/auth/logout` | Delete session and clear cookie |
| GET | `/api/v1/auth/me` | Current user, organisation and role |

## Organisation and team

| Method | Path | Role | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/org` | viewer | Organisation details |
| PATCH | `/api/v1/org` | admin | Update organisation settings |
| GET | `/api/v1/org/members` | viewer | List members |
| POST | `/api/v1/org/members` | admin | Add or invite a member |
| PATCH | `/api/v1/org/members/:id` | admin | Change a member role |
| DELETE | `/api/v1/org/members/:id` | admin | Remove a member (last owner protected) |
| POST | `/api/v1/org/ensure-baseline-policy` | admin | Recreate the baseline policy if missing |

## Agents

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v1/agents` | List agents with status and credential count |
| POST | `/api/v1/agents` | Register agent (`name`, optional `description`) |
| GET | `/api/v1/agents/:id` | Agent details, credentials, capsules |
| PATCH | `/api/v1/agents/:id` | Update agent |
| GET | `/api/v1/agents/:id/credentials` | List credentials |
| POST | `/api/v1/agents/:id/credentials` | Create credential (returns `token` once) |
| DELETE | `/api/v1/agents/:id/credentials/:credId` | Revoke credential |
| POST | `/api/v1/agents/:id/revoke` | Revoke agent, its credentials and active capsules |
| GET | `/api/v1/agents/:id/activity` | Recent agent activity |

## MCP servers

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v1/mcp-servers` | List servers |
| POST | `/api/v1/mcp-servers` | Register STDIO (`command`, `args`, `env`, `cwd`, `containerImage`) or HTTP (`url`, `headers`) |
| GET | `/api/v1/mcp-servers/:id` | Server details with tools and schema hashes |
| PATCH | `/api/v1/mcp-servers/:id` | Update server |
| DELETE | `/api/v1/mcp-servers/:id` | Delete server |
| POST | `/api/v1/mcp-servers/:id/test` | Test connection and latency |
| POST | `/api/v1/mcp-servers/:id/discover` | Discover tools; detects added/changed schemas |
| POST | `/api/v1/mcp-servers/:id/tools/:toolId/approve` | Approve the current tool schema hash |
| GET | `/api/v1/mcp-servers/:id/client-config?client=...` | Generate client configuration (`generic`, `claude-desktop`, `claude-code`, `vscode`, `cursor`, `stdio-proxy`) |

## Task Capsules

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v1/capsules/options` | Agents, servers and discoverable tools for the wizard |
| GET | `/api/v1/capsules` | List capsules with filters/pagination |
| POST | `/api/v1/capsules` | Create, sign and issue a capsule; returns capsule detail and `token` |
| GET | `/api/v1/capsules/:id` | Capsule detail, permissions, receipts, chain status |
| GET | `/api/v1/capsules/:id/token` | Reveal the signed capsule token |
| POST | `/api/v1/capsules/:id/revoke` | Revoke immediately (local + on-chain revocation) |
| POST | `/api/v1/capsules/:id/retry-chain` | Retry failed on-chain registration/revocation |

Create body:

```json
{
  "agentId": "agt_...",
  "title": "Update documentation",
  "description": "Optional",
  "maxExecutions": 30,
  "expiresInMinutes": 30,
  "permissions": [
    {
      "serverId": "srv_...",
      "toolName": "read_file",
      "resourceRules": { "paths": ["docs/*"], "repositories": [], "hosts": [], "databases": [] },
      "argConstraints": [{ "path": "path", "op": "max_length", "value": 200 }],
      "requiresApproval": false
    }
  ],
  "forbiddenOperations": [{ "serverId": "srv_...", "toolName": "delete_repo" }],
  "policyId": "pol_..."
}
```

Only discovered, schema-approved tools can be permitted.

## Policies

| Method | Path | Role | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/policies` | viewer | List policies |
| POST | `/api/v1/policies` | admin | Create policy with initial draft |
| GET | `/api/v1/policies/:id` | viewer | Policy with versions and audit history |
| PUT | `/api/v1/policies/:id` | admin | Save a new draft version |
| GET | `/api/v1/policies/:id/versions/:vid` | viewer | Read a version |
| POST | `/api/v1/policies/:id/versions/:vid/publish` | admin | Publish a version |
| POST | `/api/v1/policies/:id/versions/:vid/rollback` | admin | Roll back to a version |
| POST | `/api/v1/policies/:id/test` | member | Evaluate Rego or a version against an input |

## Approvals

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v1/approvals?status=pending` | List approvals (pending/approved/rejected/expired) |
| GET | `/api/v1/approvals/:id` | Approval detail with exact operation and arguments |
| POST | `/api/v1/approvals/:id/approve` | Approve; returns a single-use approval token bound to the operation |
| POST | `/api/v1/approvals/:id/reject` | Reject the request |

## Receipts, audit and verification

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v1/receipts` | List receipts (`decision`, `agentId`, `capsuleId`, `batchId`, `search`, pagination) |
| GET | `/api/v1/receipts/:receiptId` | Receipt body, metadata and Merkle proof |
| GET | `/api/v1/receipts/export` | Export receipts + gateway public keys as a verifiable bundle |
| GET | `/api/v1/receipts/batches` | List anchoring batches |
| POST | `/api/v1/receipts/batches/:id/retry` | Retry a failed batch |
| POST | `/api/v1/receipts/anchor` | Anchor pending receipts now |
| POST | `/api/v1/receipts/verify` | Verify a receipt (signature, Merkle, ledger match, on-chain root/proof) |
| GET | `/api/v1/audit-logs` | Organisation audit log |
| GET | `/api/v1/gateway-keys/:keyId` | Gateway public key for a key id |

## Security and dashboard

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v1/security/events` | Security events with filters |
| GET | `/api/v1/security/events/:id` | Event detail with findings and evidence |
| POST | `/api/v1/security/events/:id/analyze` | Optional AI analyst explanation (503 if not configured) |
| GET | `/api/v1/security/summary` | Aggregated security counts |
| GET | `/api/v1/security/threat-intel` | Threat intelligence summary |
| GET | `/api/v1/dashboard/summary` | Live dashboard metrics from the database |
| GET | `/api/v1/dashboard/activity` | Recent execution activity |
| GET | `/api/v1/blockchain/status` | Chain mode, availability, contracts, pending batches |
| GET | `/api/v1/blockchain/transactions` | Recorded chain transactions |
| POST | `/api/v1/blockchain/sync` | Re-read pending/submitted transactions |
| POST | `/api/v1/blockchain/retry-failed` | Retry failed on-chain operations |

## API keys

| Method | Path | Role | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/api-keys` | viewer | List keys (prefix and metadata only) |
| POST | `/api/v1/api-keys` | admin | Create key (`name`, `scopes`: `read`/`write`/`admin`); key shown once |
| DELETE | `/api/v1/api-keys/:id` | admin | Revoke key |

## Gateway MCP endpoint

`POST http://localhost:4010/mcp` — Streamable HTTP JSON-RPC 2.0 (`initialize`, `ping`,
`tools/list`, `tools/call`, notifications). Required headers:

- `Authorization: Bearer vc_agt_...` (or `x-vericordon-agent-token`)
- `x-vericordon-capsule: vc_cap_...`
- `x-vericordon-server: srv_...`
- `x-vericordon-request-id: <unique per tool call>`
- `x-vericordon-approval: vc_apr_...` (when resuming an approved operation)

Successful tool calls include the `x-vericordon-receipt-id` response header.
`GET http://localhost:4010/health` reports gateway health.

Internal endpoints used by the gateway (not for public use):
`POST /internal/gateway/authorize`, `POST /internal/gateway/complete`,
`GET /internal/servers/:id`, `GET /internal/gateway-keys`.
