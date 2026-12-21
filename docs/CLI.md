# CLI reference

Run from the repository root:

```bash
node cli/bin/vericordon.mjs <command>
# or link it once:
cd cli && npm link && cd ..
```

The CLI stores session/API-key credentials in `~/.vericordon/credentials.json` (mode 0600)
and reads project settings from `.vericordon.json` created by `init`. Environment overrides:
`VERICORDON_API_URL`, `VERICORDON_GATEWAY_URL`, `VERICORDON_API_KEY`,
`VERICORDON_API_TOKEN`, `VERICORDON_EMAIL`, `VERICORDON_PASSWORD`, `VERICORDON_AGENT_TOKEN`,
`VERICORDON_CAPSULE_TOKEN`.

## Setup commands

| Command | Description |
| --- | --- |
| `vericordon init [--api-url url] [--gateway-url url] [--force]` | Create `.vericordon.json` |
| `vericordon register --email e --password p --name n --org o` | Create user + organisation and log in |
| `vericordon login --email e --password p` or `--api-key vc_live_...` | Log in or store an API key |
| `vericordon logout` | Remove stored credentials |
| `vericordon whoami` | Show current user and organisation |
| `vericordon status` | Organisation status from the live backend |
| `vericordon doctor` | Check config, API, gateway, policy engine, blockchain and login |

## Agents

| Command | Description |
| --- | --- |
| `vericordon agent register --name <name> [--description <text>] [--with-credential]` | Register an agent |
| `vericordon agent list` | List agents |
| `vericordon agent cred --agent <id> [--label <label>]` | Generate a credential token |
| `vericordon agent revoke --agent <id>` | Revoke an agent |

## MCP

| Command | Description |
| --- | --- |
| `vericordon mcp connect --name <name> --transport stdio --command <cmd> [--arg v]... [--env K=V]... [--cwd dir] [--container-image img] [--discover]` | Register a STDIO server |
| `vericordon mcp connect --name <name> --transport http --url <url> [--header "K: V"]... [--discover]` | Register an HTTP server |
| `vericordon mcp discover --server <id>` | Discover tools and detect schema changes |
| `vericordon mcp approve --server <id> --tool <toolId>` | Approve a changed tool schema |
| `vericordon mcp config --server <id> --client <client>` | Print client configuration |
| `vericordon mcp proxy --server <id> [--agent-token t] [--capsule-token t] [--gateway-url url]` | STDIO proxy to the security gateway |

## Task Capsules

| Command | Description |
| --- | --- |
| `vericordon capsule create --agent <id> --title <title> --server <id> --tool <name>... [--path glob]... [--repo pattern]... [--host pattern]... [--database name]... [--approval-tool name]... [--max-executions n] [--expires-minutes n] [--description text] [--policy id] [--print-token]` | Create, sign and issue a capsule |
| `vericordon capsule inspect --capsule <id> [--json]` | Inspect capsule, permissions and activity |
| `vericordon capsule revoke --capsule <id>` | Revoke immediately |
| `vericordon capsule token --capsule <id>` | Print the signed capsule token |
| `vericordon capsule list` | List capsules |

## Policies

| Command | Description |
| --- | --- |
| `vericordon policy validate [--file policy.rego] [--policy <id>]` | Compile-check Rego and confirm a decision is returned |
| `vericordon policy test [--policy <id>] [--version <vid>] [--rego-file f] [--input-file f] [--json]` | Evaluate a policy against a sample or custom input |

## Approvals and receipts

| Command | Description |
| --- | --- |
| `vericordon approval list [--status pending]` | List approval requests |
| `vericordon approval approve --approval <id>` | Approve one exact operation and print its single-use token |
| `vericordon approval reject --approval <id>` | Reject a request |
| `vericordon receipt verify <file> [--public-key <jwk>] [--proof <file>] [--remote] [--json]` | Verify a receipt or export bundle offline or against the API |

## Exit codes

`0` success, `1` failure. Errors print a message and, where useful, a hint (for example to
run `vericordon login` or check `vericordon doctor`).
