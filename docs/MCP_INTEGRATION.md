# MCP integration guide

VeriCordon prevents AI agents from calling MCP tools without an active, matching Task
Capsule. There are two connection modes.

## 1. Streamable HTTP servers

Register the upstream server in VeriCordon with its URL (and optional headers), then connect
your agent or MCP client to the VeriCordon gateway instead of the upstream server.

```bash
vericordon mcp connect --name docs-server --transport http --url http://upstream:8080/mcp --discover
```

Send JSON-RPC requests to `POST http://localhost:4010/mcp` with:

| Header | Value |
| --- | --- |
| `Authorization` | `Bearer vc_agt_...` (agent credential) |
| `x-vericordon-capsule` | `vc_cap_...` (Task Capsule token) |
| `x-vericordon-server` | `srv_...` (registered server id) |
| `x-vericordon-request-id` | unique id per tool call (replay protection) |
| `x-vericordon-approval` | single-use approval token when resuming an approved operation |

`initialize` and `tools/list` are validated against the capsule. `tools/list` returns only
capsule-permitted tools. Every `tools/call` is authorized before reaching the upstream
server; denied calls are never forwarded. Successful responses include the
`x-vericordon-receipt-id` header.

If approval is required, the response is a JSON-RPC error with `decision: "approval_required"`,
`approvalId`, `operationHash` and `approvalExpiresAt`. A user approves it in the dashboard or
with `vericordon approval approve`; the agent retries the identical call with the approval
token header.

## 2. STDIO servers

Register the STDIO server (command, arguments, optional environment, working directory, or a
container image). The VeriCordon gateway can launch it directly for remote clients, and for
STDIO-only MCP clients (for example Claude Desktop) run the local proxy:

```bash
vericordon mcp proxy --server srv_... \
  --agent-token vc_agt_... \
  --capsule-token vc_cap_...
```

The proxy forwards every JSON-RPC message to the gateway where authorization is enforced.

### Security boundary

Proxying STDIO traffic does **not** isolate a malicious local process by itself. The gateway
enforces what tools the agent may call, but a local process launched outside VeriCordon runs
with the user's privileges. For stronger isolation, register the server with a container
image (`--container-image`); VeriCordon launches it with Docker and networking disabled when
supported by the host. Clearly treat container isolation as an OS/container-runtime control,
not a proxy feature.

## Tool discovery and schema pinning

Run **Discover** (UI, CLI or `POST /api/v1/mcp-servers/:id/discover`). Each tool's input
schema is hashed and pinned. If a later discovery finds a different schema:

- a security event is recorded,
- the tool is marked as having an unapproved schema change,
- gateway calls to that tool are blocked until a user approves the new schema hash.

Tool descriptions are inspected for injection/poisoning patterns.

## Client configuration generators

`GET /api/v1/mcp-servers/:id/client-config?client=<name>` (or the MCP server detail page)
produces ready-to-paste configuration for:

- `claude-desktop` / `stdio-proxy` — `vericordon mcp proxy` command + env
- `claude-code` — HTTP server entry with placeholder headers
- `vscode` — `.vscode/mcp.json` `servers` entry
- `cursor` — `mcpServers` URL + headers entry
- `generic` — Streamable HTTP client entry

Replace placeholder tokens with real agent and capsule tokens. Configurations are accurate
for clients that support custom headers and/or the STDIO proxy; no untested client-specific
integration is claimed.

## Try it with the bundled mock server

```bash
vericordon mcp connect --name mock --transport stdio --command node --arg tests/fixtures/mock-mcp-server.mjs --discover
vericordon agent register --name DemoAgent --with-credential
vericordon capsule create --agent agt_... --title "Read docs" --server srv_... --tool read_file --path "docs/*" --print-token
```

Or run the complete SDK example in `examples/filesystem-agent/index.ts`.
