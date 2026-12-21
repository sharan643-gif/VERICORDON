# User guide

## First-time walkthrough

1. **Open the app** at http://localhost:5173 and choose **Get started** (or **Register**).
   Provide name, email, password (10+ characters) and organisation name.
2. **Dashboard** shows live counts from the database. New organisations start at zero with
   clear empty states.
3. **Agents → Register agent**. Give it a name such as `DocumentationAgent-01`. Open the
   agent, create a credential and copy the `vc_agt_...` token. It is shown once.
4. **MCP integrations → Add server**. Choose STDIO (command + arguments) or Streamable HTTP
   (URL). Use **Test connection** and **Discover tools**. Review tool schemas; if a schema
   changes later, approve the change there before creating new capsules.
5. **Task Capsules → New Task Capsule**:
   - Select the agent.
   - Select the MCP server and permitted tools.
   - Add resource rules (paths, repositories, hosts, databases) and argument constraints.
   - Set maximum executions and expiry.
   - Mark tools or categories that require human approval.
   - Review the summary and **Issue capsule**. Copy the capsule token and capsule id.
6. **Start the gateway** (it runs with `npm run dev` or Compose) and point your agent or MCP
   client at `http://localhost:4010/mcp` or use `vericordon mcp proxy --server <id>` for
   STDIO clients. Provide the agent token, capsule token and server id.
7. **Execute tool calls**. Permitted calls return results and a receipt id header. Blocked
   calls return a JSON-RPC error with the decision, reason and violations; they never reach
   the MCP server.
8. **Pending approvals**: when an operation requires approval, the agent receives
   `approval_required` with an approval id and operation hash. Open **Pending approvals** to
   see the exact action and arguments, then approve or reject. Approvals expire; an approval
   works for one operation only.
9. **Security events and Threat intelligence**: inspect findings, evidence, severity,
   affected agent/tool and remediation. Optionally run the AI analyst when Gemini is
   configured.
10. **Audit ledger**: filter receipts, export a receipt bundle, open a receipt and use
    **Verify receipt** to check signature, Merkle proof, ledger match and on-chain status.
11. **Blockchain verification**: see the active environment (local Anvil or testnet),
    contract addresses, batches, transaction status and explorer links.

## Roles

| Role | Can do |
| --- | --- |
| Viewer | Read everything in the organisation |
| Member | Operate agents, credentials, MCP servers, capsules, approvals, receipts, anchor |
| Admin | Also manage policies, API keys, members, organisation settings |
| Owner | Also manage ownership; last owner is protected |

API key scopes cap the role: `read` → viewer, `write` → member, `admin` → admin.

## Policy management

Open **Policies** to view the baseline policy. Create or edit Rego, save a draft, test it
against the built-in sample or your own input, publish a version, view history and roll back.
If the policy engine is unavailable, decisions fail closed.

## Common problems

- **All calls denied with policy engine unavailable**: confirm OPA is installed/configured
  (`vericordon doctor`, API `/health` shows `policyEngine.available`).
- **Capsule token lost**: create a new capsule; tokens are stored and can be revealed again
  from the capsule detail page by authorised users (`GET /capsules/:id/token`).
- **Tool missing from capsule wizard**: run **Discover tools** on the MCP server and approve
  any schema changes first.
- **Receipt verification invalid**: check you are using the right gateway public key for the
  receipt's `gatewayKeyId`; offline verification of an untampered imported receipt requires
  the key and optional proof.
- **Blockchain shows unavailable**: start `npm run chain:local` or configure a chain RPC and
  deployed contract addresses. Enforcement continues without the chain.
