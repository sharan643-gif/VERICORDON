<div align="center">

```text
+==============================================================================+
|                                                                              |
|         #   # ##### ####  #####  ####  ###  ####  ####   ###  #   #          |
|         #   # #     #   #   #   #     #   # #   # #   # #   # ##  #          |
|         #   # ####  ####    #   #     #   # ####  #   # #   # # # #          |
|          # #  #     #  #    #   #     #   # #  #  #   # #   # #  ##          |
|           #   ##### #   # #####  ####  ###  #   # ####   ###  #   #          |
|                                                                              |
|   +----------+   +----------+   +----------+   +----------+   +----------+   |
|   |  SHIELD  |==>|  NEURAL  |==>|  SIGNED  |==>| GATEWAY  |==>|  PROOF   |   |
|   +----------+   +----------+   +----------+   +----------+   +----------+   |
|                                                                              |
|          T A S K - S C O P E D   A I   A G E N T   S E C U R I T Y           |
|                                                                              |
|   "Every AI action deserves permission. Every permission deserves proof."    |
|                                                                              |
+==============================================================================+
```

# VeriCordon

**Task-scoped cryptographic authorization and runtime security for AI agents.**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js >= 22.5](https://img.shields.io/badge/Node.js-%3E%3D22.5-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL%20%2B%20Auth%20%2B%20RLS%20%2B%20Realtime-3ECF8E?logo=supabase&logoColor=white)](https://supabase.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15+-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Open Policy Agent](https://img.shields.io/badge/Policy-OPA%20%2F%20Rego-7B61FF)](https://www.openpolicyagent.org/)
[![Solidity](https://img.shields.io/badge/Contracts-Solidity%200.8.28-363636?logo=solidity&logoColor=white)](https://soliditylang.org/)
[![Foundry](https://img.shields.io/badge/Contracts-Foundry-FC8A3A)](https://www.getfoundry.sh/)
[![License MIT](https://img.shields.io/badge/License-MIT-green)](LICENSE)
[![CI workflow](https://img.shields.io/badge/CI-GitHub%20Actions%20workflow-2088FF?logo=githubactions&logoColor=white)](.github/workflows/ci.yml)

**Status:** `v0.1.0` engineering preview. Core enforcement, receipts and test suites are implemented. VeriCordon is **not independently audited or certified**.

```text
+----------------------------------------------------------------------------+
|                                                                            |
|                         CORE SECURITY GUARANTEE                            |
|                                                                            |
|  NO CAPSULE / INVALID CAPSULE ......... NO EXECUTION                       |
|  EXPIRED / REVOKED / EXHAUSTED ........ NO EXECUTION                       |
|  OUT OF SCOPE / REPLAY / SCHEMA CHANGE NO EXECUTION                        |
|  POLICY ENGINE UNAVAILABLE ............ NO EXECUTION                       |
|  POLICY REQUIRES APPROVAL ............. WAIT FOR HUMAN                     |
|                                                                            |
|  ALLOWED CALL ......................... SIGNED RECEIPT                     |
|  MEDIATED DENY / APPROVAL ............ SIGNED RECEIPT                      |
|                                                                            |
+----------------------------------------------------------------------------+
```

<p align="center">
  <img src="screenshots/01b-landing-viewport.png" width="88%" alt="VeriCordon landing page hero with product headline, tagline and call to action.">
  <br>
  <sub><strong>VeriCordon landing page</strong> — Task-scoped permission, runtime enforcement and verifiable proof.</sub>
</p>

</div>

---

<p align="center"><sub><strong>THE CONTINUOUS SECURITY LOOP</strong> — every AI operation crosses a verifiable boundary.</sub></p>

```text
              +--------------+     +--------------+     +--------------+
              | 1. AI AGENT  |     | 2. TASK      |     | 3. SECURITY  |
   +--------->|              |---->|    CAPSULE   |---->|    GATEWAY   |
   |          +--------------+     +--------------+     +------+-------+
   |                                                           |
   |                                                           v
   |                                                    +------+-------+
   |                                                    | 4. POLICY    |
   |                                                    |    CHECK     |
   |                                                    +--------------+
   |                                                           |
   |                                                           v
   |          +--------------+     +--------------+     +--------------+
   |          | 7. BLOCK     |     | 6. SIGNED    |     | 5. MCP TOOL  |
   |          |    PROOF     |<----|    RECEIPT   |<----|    CALL      |
   |          +--------------+     +--------------+     +--------------+
   |                 |
   +-----------------+
```

---

## Table of Contents

1. [Project Introduction](#project-introduction)
2. [What Is VeriCordon?](#what-is-vericordon)
3. [The Problem](#the-problem)
4. [Our Approach](#our-approach)
5. [Core Security Guarantee](#core-security-guarantee)
6. [Key Capabilities](#key-capabilities)
7. [Product Screenshots](#product-screenshots)
8. [System Architecture](#system-architecture)
9. [How the Security Gateway Works](#how-the-security-gateway-works)
10. [Task Capsule Lifecycle](#task-capsule-lifecycle)
11. [Human Approval Workflow](#human-approval-workflow)
12. [Security Enforcement Engine](#security-enforcement-engine)
13. [Cryptographic Receipt System](#cryptographic-receipt-system)
14. [Blockchain Verification](#blockchain-verification)
15. [Supabase Architecture](#supabase-architecture)
16. [Technology Stack](#technology-stack)
17. [Project Structure](#project-structure)
18. [Installation](#installation)
19. [Environment Configuration](#environment-configuration)
20. [Supabase Setup](#supabase-setup)
21. [Running VeriCordon](#running-vericordon)
22. [MCP Integration](#mcp-integration)
23. [CLI and SDK](#cli-and-sdk)
24. [REST API](#rest-api)
25. [Smart Contracts](#smart-contracts)
26. [Testing](#testing)
27. [Threat Model](#threat-model)
28. [Known Limitations](#known-limitations)
29. [Roadmap](#roadmap)
30. [Contributing](#contributing)
31. [License](#license)
32. [Closing ASCII Artwork](#closing-ascii-artwork)

---

## Project Introduction

VeriCordon is open-source security infrastructure for AI agents that use the Model Context Protocol (MCP). It sits between an agent and its MCP tools.

Instead of giving an agent a long-lived credential with broad access, VeriCordon requires a **signed Task Capsule** for each task. The capsule binds one agent, one organisation, named MCP servers and tools, resource rules, argument constraints, an execution budget and an expiry time to a specific policy version. The MCP security gateway verifies that capsule on every call.

A call is allowed only after credential, capsule, scope, security and policy checks pass. Sensitive operations can pause for exact human approval. Decisions produce signed Ed25519 receipts with a per-organisation hash chain. Allowed receipts are batched into Merkle trees and can be anchored on-chain. Blockchain availability never blocks authorization enforcement.

VeriCordon is a TypeScript monorepo. Application data is stored in **Supabase PostgreSQL**, with Supabase Auth, Row Level Security (RLS), SQL migrations and Realtime.

## What Is VeriCordon?

| Area | Implemented | Partial / configuration-dependent | Planned / not implemented |
| --- | --- | --- | --- |
| Agent permissions | Signed Task Capsules, per-tool selection, resource globs, argument constraints, forbidden tools, execution budget, expiry and revocation | — | — |
| Runtime enforcement | MCP gateway over Streamable HTTP and STDIO proxy, fail-closed authorization, deterministic detectors, OPA/Rego decisions, tool-schema pinning, replay protection | Gateway container launch for a STDIO server needs Docker on the host | OS sandbox for arbitrary local processes |
| Human approval | Operation-bound, single-use, expiring approvals shown in dashboard and CLI | — | — |
| Evidence | Ed25519 receipts, canonical JSON, per-org hash chain, Merkle batches, offline/online verification, receipt export | On-chain anchoring needs deployed contracts and an RPC; contracts live in `contracts/` | — |
| Data layer | Supabase PostgreSQL, Supabase Auth, RLS policies, Auth user trigger, Realtime broadcast + publication, SQL migrations | Realtime falls back to the API WebSocket when Supabase values are not exposed | Redis-backed shared rate limits |
| Developer tools | Web dashboard, CLI, TypeScript SDK, bundled filesystem example, mock MCP server | Optional AI analyst needs `GEMINI_API_KEY`; it is advisory only | — |
| Delivery | Native local stack, Docker Compose files, CI workflow | Docker Compose was not run in the environment where this repository was completed | Independent security audit |

## The Problem

AI agents now call real tools: file systems, repositories, databases, shells, HTTP APIs and internal services. The common operating model creates several gaps:

- **Long-lived credentials** grant more access than one task needs.
- **Prompts are not a security boundary.** Untrusted content, poisoned tool descriptions or prompt injection can redirect an agent.
- **Tool calls are not scoped.** An agent may read outside an allowed directory, reach an internal URL or call a destructive operation.
- **Approvals are ambiguous.** A human may approve a vague request without seeing the exact operation.
- **Logs are not proof.** Application logs can be edited and do not provide cryptographic evidence for a third party.
- **Policy and identity drift.** A changed tool schema, expired task or revoked agent must stop execution immediately.

## Our Approach

1. **Permission is a signed object.** Each task gets an Ed25519-signed Task Capsule that is short-lived and limited to named tools, resources, arguments and executions.
2. **Enforce at the boundary.** The MCP security gateway authorizes every `tools/call` before contacting an upstream MCP server.
3. **Fail closed.** If the API, OPA policy engine, capsule verification or approval validation fails, the gateway denies the call.
4. **Keep decisions deterministic.** Security detectors and OPA/Rego decide allow, deny or approval. An optional LLM analyst is advisory and can never override a deterministic decision.
5. **Ask humans for exact operations.** Approval requests bind the operation hash: agent, capsule, server, tool, arguments and request ID.
6. **Leave verifiable evidence.** Allowed and mediated denied/approval decisions are recorded with Ed25519 signatures. Allowed receipts are chained and batched for independent verification.
7. **Use Supabase as the primary data platform.** PostgreSQL stores application state; Supabase Auth verifies users; RLS protects client access; Realtime broadcasts live updates.

## Core Security Guarantee

```text
+--------------------------------------------------------------------+
|                    HOW A DECISION IS ENFORCED                      |
|                                                                    |
|  agent credential  -> active, not revoked                          |
|  Task Capsule      -> Ed25519 signature + payload hash             |
|  task state        -> active, unexpired, within budget             |
|  scope             -> tool allowlist, resource globs, constraints  |
|  request           -> unique request id (replay protection)        |
|  tool schema       -> pinned hash unchanged                        |
|  detectors         -> deterministic risk findings                  |
|  policy            -> OPA / Rego allow, deny or approval_required  |
|  approval          -> exact operation hash, single use, expiry     |
|                                                                    |
|  ANY FAILED CHECK -> DENY; the upstream MCP server is not called.  |
+--------------------------------------------------------------------+
```

The gateway rejects malformed or invalid agent and capsule credentials before the receipt pipeline. Once a valid capsule context is resolved, denied and approval-required decisions receive signed receipts, and every allowed `tools/call` completes through the API, which consumes budget and writes a signed receipt. Receipt verification checks the signature, hash chain, Merkle proof, ledger match and, when available, the on-chain anchor.

## Key Capabilities

**Authorization and runtime enforcement**

- Task Capsules signed with a per-organisation Ed25519 key. Tokens bind the capsule id, agent, organisation, issuer key, policy version and hash, expiry and nonce.
- Streamable HTTP MCP gateway (`POST /mcp`) and STDIO-to-HTTP proxy. `initialize` and `tools/list` validate capsule context; `tools/list` returns only capsule-permitted tools.
- Per-call checks for credential status, capsule signature and payload hash, expiry, revocation, agent/org/server binding, tool allowlist/denylist, execution budget, resource rules, argument constraints, replay and tool-schema pinning.
- OPA/Rego policy versions, draft/publish/rollback and policy testing. A baseline default-deny policy is created per organisation.
- Deterministic security detectors for secret exposure, credential access, suspicious paths, path traversal, dangerous shell patterns, destructive operations, dangerous URL protocols, SSRF and cloud metadata access, tool-description manipulation, hidden Unicode characters, schema changes, prompt-injection indicators and repeated blocked calls.
- Fail-closed behavior, body-size limits, strict CORS allowlist, CSP and security headers, rate limits and redacted logs.

**Human approval**

- Approval requests appear for policy-required, capsule-required or high-risk tools.
- Each approval records the exact arguments (with a redacted copy), operation hash, capsule, agent, server, tool, request ID and expiry.
- Approval tokens are single-use and accepted only when the operation hash matches.

**Evidence and blockchain**

- Signed receipts with canonical JSON, sequence number, previous hash, result hash, argument hash and gateway key id.
- Offline verification library, exportable receipt bundles, Merkle inclusion proofs, batch anchoring and on-chain proof verification.
- Solidity contracts with Foundry tests for capsule registration, capsule revocation and receipt anchoring.

**Application platform**

- Supabase PostgreSQL schema, Supabase Auth integration, RLS policies and Auth user sync trigger.
- Supabase Realtime broadcast to `org:<orgId>` with WebSocket fallback in the dashboard.
- React dashboard, `vericordon` CLI, TypeScript SDK (`@vericordon/sdk`) and filesystem agent example.
- Roles (`owner > admin > member > viewer`), scoped API keys, organisation invites and audit logs.

## Product Screenshots

All 36 product screenshots are stored as PNG files in [`screenshots/`](screenshots/) and embedded below with relative paths so GitHub renders them in the repository view. The same original files are also kept in [`docs/screenshots/`](docs/screenshots/). The landing hero viewport (`01b-landing-viewport.png`) appears at the top of this README; the other 35 images appear in the gallery below.

### A. Product introduction

<p align="center">
  <img src="screenshots/01-landing.png" width="82%" alt="Full VeriCordon landing page with hero section, product explanation, capability cards and footer.">
  <br>
  <sub><strong>Landing page</strong> — the public product story and entry points into the application.</sub>
</p>

<p align="center">
  <img src="screenshots/02-login.png" width="72%" alt="VeriCordon login page with email and password fields and sign-in button.">
  <br>
  <sub><strong>Login</strong> — email/password authentication through Supabase Auth with an API-only session cookie.</sub>
</p>

### B. Dashboard

<p align="center">
  <img src="screenshots/03-dashboard.png" width="88%" alt="VeriCordon dark dashboard showing metric cards, charts, recent activity and a live status indicator.">
  <br>
  <sub><strong>Dark dashboard</strong> — live metric cards, charts, recent activity and connection state from backend endpoints.</sub>
</p>

<div align="center">
  <img src="screenshots/31-dashboard-light.png" width="62%" alt="VeriCordon dashboard in light theme with metric cards and activity charts.">
  <img src="screenshots/32-dashboard-mobile.png" width="26%" alt="VeriCordon dashboard on a narrow mobile viewport with stacked metric cards.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Light theme. &nbsp;·&nbsp; <strong>Right:</strong> Mobile layout with stacked cards.</sub>
</p>

### C. AI agent management

<div align="center">
  <img src="screenshots/04-agents.png" width="48%" alt="Agents page listing registered AI agents including DocumentationAgent-01 with status, credentials and active capsules.">
  <img src="screenshots/05-agent-detail.png" width="48%" alt="Agent detail page showing execution counts, credentials, active capsules, recent executions and security events.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Agent inventory. &nbsp;·&nbsp; <strong>Right:</strong> Agent detail with credentials, capsules and recent activity.</sub>
</p>

### D. MCP integration

<div align="center">
  <img src="screenshots/06-mcp.png" width="48%" alt="MCP integrations page showing a healthy STDIO server named docs-github with test and discover actions.">
  <img src="screenshots/07-mcp-detail.png" width="48%" alt="MCP server detail page with connection settings, client configuration and discovered tool list.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Registered MCP servers and health state. &nbsp;·&nbsp; <strong>Right:</strong> Server detail, client setup and discovered tools.</sub>
</p>

<p align="center">
  <img src="screenshots/29-mcp-schema.png" width="82%" alt="MCP tool schema inspection view displaying the approved input schema and schema hash controls.">
  <br>
  <sub><strong>Tool schema inspection</strong> — review discovered input schemas and approve changes before issuing capsules.</sub>
</p>

### E. Task Capsule authorization

<div align="center">
  <img src="screenshots/08-capsules.png" width="48%" alt="Task Capsules list showing issued capsules with status, agent, budget and expiry.">
  <img src="screenshots/09-capsule-new.png" width="48%" alt="New Task Capsule wizard start page for selecting an agent and configuring task permissions.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Issued Task Capsules. &nbsp;·&nbsp; <strong>Right:</strong> Start of the Task Capsule creation wizard.</sub>
</p>

<p align="center">
  <img src="screenshots/10-capsule-detail.png" width="82%" alt="Task Capsule detail page with permissions, execution budget, blockchain registration status and receipts.">
  <br>
  <sub><strong>Capsule detail</strong> — permissions, remaining budget, chain status and receipts for one signed task.</sub>
</p>

<div align="center">
  <img src="screenshots/25-wizard-step2.png" width="48%" alt="Task Capsule wizard step 2 for selecting an MCP server and permitted tools.">
  <img src="screenshots/26-wizard-step3.png" width="48%" alt="Task Capsule wizard step 3 for resource rules, argument constraints and approval settings.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Wizard step 2 — server and tool scope. &nbsp;·&nbsp; <strong>Right:</strong> Step 3 — resource rules, constraints and approval requirements.</sub>
</p>

<div align="center">
  <img src="screenshots/26b-wizard-step4.png" width="48%" alt="Task Capsule wizard step 4 for setting execution budget and expiry duration.">
  <img src="screenshots/26c-wizard-step5.png" width="48%" alt="Task Capsule wizard step 5 review page with the final permission summary and issue action.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Step 4 — budget and expiry. &nbsp;·&nbsp; <strong>Right:</strong> Step 5 — review and issue the signed capsule.</sub>
</p>

### F. Policy management

<div align="center">
  <img src="screenshots/11-policies.png" width="48%" alt="Policies list showing the baseline VeriCordon policy and published policy versions.">
  <img src="screenshots/12-policy-detail.png" width="48%" alt="Policy editor showing Rego source, version controls and publish actions.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Policy list. &nbsp;·&nbsp; <strong>Right:</strong> Rego policy editor with version controls.</sub>
</p>

<div align="center">
  <img src="screenshots/27-policy-test.png" width="48%" alt="Policy test screen showing a Rego evaluation input and resulting allow or deny decision.">
  <img src="screenshots/28-policy-versions.png" width="48%" alt="Policy version history page showing draft and published versions with rollback actions.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Policy test against sample or custom input. &nbsp;·&nbsp; <strong>Right:</strong> Version history and rollback.</sub>
</p>

### G. Human approvals

<div align="center">
  <img src="screenshots/13-approvals.png" width="48%" alt="Approval center listing pending and resolved approval requests with status and tool names.">
  <img src="screenshots/30-approvals-detail.png" width="48%" alt="Approval detail page showing the exact operation hash, arguments and approve or reject controls.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Approval queue. &nbsp;·&nbsp; <strong>Right:</strong> Approval detail with operation hash and arguments.</sub>
</p>

### H. Security intelligence

<div align="center">
  <img src="screenshots/14-security.png" width="48%" alt="Security events page listing detected findings with severity, affected agent, tool and enforcement result.">
  <img src="screenshots/15-threat-intel.png" width="48%" alt="Threat intelligence summary page grouping findings by category, severity and agent activity.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Security event stream. &nbsp;·&nbsp; <strong>Right:</strong> Threat intelligence summary.</sub>
</p>

<p align="center">
  <img src="screenshots/24-security-event.png" width="82%" alt="Security event detail page showing evidence, remediation guidance and an optional AI analyst explanation.">
  <br>
  <sub><strong>Security event detail</strong> — evidence, remediation and the optional advisory AI analyst.</sub>
</p>

### I. Cryptographic audit

<div align="center">
  <img src="screenshots/16-audit.png" width="48%" alt="Audit ledger page listing signed execution receipts with decision, tool and agent details.">
  <img src="screenshots/17-audit-receipt.png" width="48%" alt="Receipt detail page showing signature, hash chain fields, Merkle proof and blockchain anchor status.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Audit receipt ledger. &nbsp;·&nbsp; <strong>Right:</strong> Receipt detail with hash chain, Merkle proof and chain status.</sub>
</p>

### J. Verification

<div align="center">
  <img src="screenshots/18-verify.png" width="48%" alt="Receipt verification page with a JSON input area for checking a receipt or exported bundle.">
  <img src="screenshots/33-verify-result.png" width="48%" alt="Receipt verification result showing signature, Merkle proof, ledger match and on-chain checks.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Receipt verification input. &nbsp;·&nbsp; <strong>Right:</strong> Verification result with each check.</sub>
</p>

### K. Blockchain

<p align="center">
  <img src="screenshots/19-blockchain.png" width="84%" alt="Blockchain page showing the active environment, contract addresses, receipt batches and transaction status.">
  <br>
  <sub><strong>Blockchain verification</strong> — chain environment, contract addresses, anchored batches and transactions.</sub>
</p>

### L. Organisation administration

<div align="center">
  <img src="screenshots/20-team.png" width="48%" alt="Team management page listing organization members, roles and invite controls.">
  <img src="screenshots/21-api-keys.png" width="48%" alt="API keys page showing key prefixes, scopes creation and revocation controls.">
</div>

<p align="center">
  <sub><strong>Left:</strong> Team members and roles. &nbsp;·&nbsp; <strong>Right:</strong> Scoped API keys.</sub>
</p>

<p align="center">
  <img src="screenshots/22-settings.png" width="84%" alt="Settings page showing organisation details, signing identity, gateway configuration and enforcement options.">
  <br>
  <sub><strong>Settings</strong> — organisation, signing identity, gateway and enforcement configuration.</sub>
</p>

### M. Developer documentation

<p align="center">
  <img src="screenshots/23-docs.png" width="82%" alt="In-app documentation page with the long-form developer and API reference guide.">
  <br>
  <sub><strong>In-app documentation</strong> — the built-in developer reference inside the dashboard.</sub>
</p>

## System Architecture

VeriCordon separates the browser dashboard, management API, MCP security gateway, policy engine, persistence and chain services.

```text
+------------------+     +------------------------+     +------------------+
| AI AGENT /       |     | MCP SECURITY GATEWAY   |     | MCP SERVER       |
| MCP CLIENT       |---->| :4010  POST /mcp       |---->| STDIO / HTTP     |
+------------------+     +------------+-----------+     +------------------+
                                      |
                                      v
+------------------+    +-------------+------------+    +------------------+
| WEB DASHBOARD    |    | Express :4000            |    | OPA / REGO       |
| React+Vite :5173 |<-->| /api/v1 + /internal      |<-->| POLICY ENGINE    |
+------------------+    | capsules, approvals,     |    +------------------+
          | Supabase RT | receipts, signing        |
          | anon key    +---------+-----------+----+
          |                       | pg pool   | async anchor
          |                       |           +-------------+
          v                       v                         v
    +-----+-----------------------+------------+    +-------+--------------+
    | SUPABASE PROJECT                         |    | BLOCKCHAIN           |
    | PostgreSQL + Auth + RLS + Realtime       |    | TaskCapsuleRegistry  |
    | Realtime channel org:<orgId>             |    | CapsuleRevocationReg |
    | service-role key: API server only        |    | ReceiptAnchor        |
    +------------------------------------------+    +----------------------+
```

```mermaid
flowchart LR
  Agent["AI agent / MCP client"] -->|"agent token, capsule token, server id"| Gateway["MCP security gateway :4010"]
  Gateway -->|"allowed calls only"| Upstream["MCP server (STDIO / HTTP)"]
  Gateway -->|"internal authorize + complete"| API["Management API :4000"]
  API -->|"policy decision"| OPA["OPA / Rego"]
  Web["React dashboard :5173"] -->|"cookie session + CSRF"| API
  Web -.->|"Supabase Realtime URL + anon key"| Supabase["Supabase: PostgreSQL, Auth, RLS, Realtime"]
  API -->|"pg pool DATABASE_URL"| Supabase
  API -->|"Ed25519 signing + receipt chain"| Receipts["Receipts and Merkle batches"]
  Receipts -->|"async anchoring"| Chain["Solidity contracts"]
  API -->|"relayer transaction"| Chain
```

**Components**

| Path | Responsibility |
| --- | --- |
| `apps/web` | React 18 + Vite dashboard. All dashboard metrics come from backend endpoints. |
| `apps/api` | Express API on port 4000: authentication, organisation data, gateway authorization, receipt ledger, chain service, WebSocket hub and Supabase Realtime publisher. |
| `apps/gateway` | Streamable HTTP MCP endpoint on port 4010, STDIO proxy and upstream STDIO/HTTP client manager. Stateless with respect to policy; calls the API internal endpoints. |
| `packages/crypto` | Ed25519, SHA-256, AES-256-GCM, scrypt and Merkle tree helpers. |
| `packages/policy-engine` | OPA/Rego evaluation through an OPA server (`OPA_URL`) or binary, plus the default policy. |
| `packages/mcp-adapters` | MCP STDIO and Streamable HTTP clients. |
| `packages/receipt-verifier` | Offline receipt signature and Merkle proof verification. |
| `packages/sdk` | TypeScript client for management API and gateway calls. |
| `packages/db` | Supabase database adapter: `pg` connection pool, Supabase Auth and Realtime clients, migration runner, test-only embedded fallback. |
| `supabase/migrations` | PostgreSQL schema, auth integration, RLS policies and Realtime publication. |
| `contracts` | Solidity contracts, Foundry tests and deployment script. |
| `cli` | `vericordon` command-line interface. |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for trust boundaries and component detail.

## How the Security Gateway Works

The gateway is the enforcement point for MCP traffic. It supports Streamable HTTP at `POST /mcp` and a STDIO proxy for clients that speak STDIO.

```text
+----------------------------------------------------------------------+
|  MCP SECURITY GATEWAY :4010                                          |
|  POST /mcp                                                           |
|                                                                      |
|  initialize / tools/list  -> validate capsule, filter visible tools  |
|  tools/call               -> authorize BEFORE upstream call          |
|  allowed call             -> execute upstream, then complete         |
|  failure                  -> fail closed, no upstream call           |
|  response header          -> x-vericordon-receipt-id                 |
+----------------------------------------------------------------------+
```

**Required request headers**

| Header | Value |
| --- | --- |
| `Authorization` | `Bearer vc_agt_...` (or `x-vericordon-agent-token`) |
| `x-vericordon-capsule` | `vc_cap_...` capsule token |
| `x-vericordon-server` | Registered MCP server id (`srv_...`) |
| `x-vericordon-request-id` | Unique request id for replay protection |
| `x-vericordon-approval` | Optional single-use approval token when resuming an approved operation |

**Authorization lifecycle**

```text
+-----------+     +--------------+     +------------------+
| AI AGENT  |     | MCP GATEWAY  |     | AUTHORIZATION    |
| + capsule |---->| :4010        |---->| ENGINE (fail     |
|           |     |              |     | closed)          |
+-----------+     +------+-------+     +--------+---------+
                         |                      |
                         | allowed call only    | checks:
                         v                      | 1 credential
                  +--------------+              | 2 capsule signature
                  | MCP SERVER   |              | 3 expiry/revocation
                  | STDIO / HTTP |              | 4 budget/replay
                  +--------------+              | 5 scope/schema
                                                | 6 detectors
                                                | 7 OPA policy
                                                +-------+
```

The exact order in `apps/api/src/services/gateway.ts` is:

1. Resolve the agent credential hash; reject if the agent or credential is revoked or inactive.
2. Decode the capsule token; check organisation, agent binding, payload hash, Ed25519 signature and token match.
3. Check capsule status, revocation, expiry and execution budget.
4. For `initialize` and `tools/list` (context verification), return the capsule's allowed operations.
5. Validate request basics and the registered MCP server for the organisation. The gateway also applies a 300 request/minute rate limit per agent token hash, and the API applies a per-capsule rate limit.
6. Record the request id in `gateway_nonces`; duplicate request ids are denied.
7. Load tool metadata, detect schema changes, classify the operation category and run deterministic security detectors.
8. Check capsule tool permission, forbidden operations, resource rules (normalised paths, repositories, hosts, databases) and argument constraints.
9. Verify a supplied approval token against the exact operation hash, expiry and single-use status.
10. Evaluate the published OPA/Rego policy with capsule, tool, findings, approval state and context. Policy engine errors deny the call.
11. Combine deterministic scope violations and OPA violations. Allow only when there are no violations and OPA allows.
12. Persist findings as security events.
13. Deny path: create a signed deny receipt, emit an event and return a JSON-RPC error. The upstream MCP server is never called.
14. Approval path: create or reuse an expiring approval bound to the operation hash, create a signed `approval_required` receipt and return the approval id, operation hash and expiry.
15. Allow path: atomically consume capsule budget and any one-time approval. The gateway executes the upstream tool, then calls `/internal/gateway/complete` to write the signed allow receipt with the result hash.

If the API is unreachable, OPA is unavailable, capsule verification fails or the policy decision is missing, the gateway denies the request. A successful response includes `x-vericordon-receipt-id`.

## Task Capsule Lifecycle

A Task Capsule is a signed JSON payload stored in `task_capsules` and `capsule_permissions`. It binds one agent to one task.

```text
 +---------+   validate   +----------+   Ed25519   +------------+
 | WIZARD  |------------->| CAPSULE  |------------>| AGENT +    |
 | UI/CLI  |              | payload  |   sign      | GATEWAY    |
 +---------+              +----+-----+             +-----+------+
                              |                         |
                   binds: policy version hash    each call checks:
                   agent + server + tools        signature, expiry,
                   scope + budget + expiry       budget, scope, replay
                              |                         |
                              v                         v
                        REVOKED / EXPIRED     allowed call consumes budget
```

1. A user creates a capsule from the dashboard wizard, CLI or SDK. Only discovered tools with an approved schema hash can be permitted.
2. The API validates the agent, server, permissions, resource rules, argument constraints, forbidden operations, budget and expiry.
3. The API binds the capsule payload to the current published policy version hash.
4. The organisation's Ed25519 key signs the canonical payload. The API stores payload, token, payload hash, signature and issuer key id.
5. The capsule token is returned to the caller and is required by the gateway together with the agent token and server id.
6. Each allowed `tools/call` consumes one execution. Once `used_executions >= max_executions`, the capsule becomes exhausted and further calls are denied.
7. Revocation marks the capsule revoked immediately and sends an asynchronous on-chain revocation transaction. An expired capsule is denied on the next call.

Capsule-related files: [`apps/api/src/routes/capsules.ts`](apps/api/src/routes/capsules.ts), [`apps/api/src/services/gateway.ts`](apps/api/src/services/gateway.ts), [`packages/shared/src/index.ts`](packages/shared/src/index.ts).

## Human Approval Workflow

```text
                    +-------------------+
                    |  POLICY DECISION  |
                    +---------+---------+
                              |
         +--------------------+--------------------+
         |                    |                    |
         v                    v                    v
     +-------+          +------------+        +------+
     | ALLOW |          |  APPROVAL  |        | DENY |
     +-------+          |  REQUIRED  |        +------+
         |              +------------+            |
         v                    |                   v
  execute MCP tool      agent retries        blocked before
  + signed receipt      with one-time        upstream call
                        approval token
```

A tool requires approval when the capsule permission sets `requiresApproval`, when the baseline policy treats the operation category as sensitive (`filesystem.delete`, `database.destructive`, `github.destructive`, `shell.execute`), or when a custom published policy requires it.

1. The gateway returns a JSON-RPC error with `decision: "approval_required"`, `approvalId`, `operationHash` and `approvalExpiresAt`. The call is not executed.
2. The approval appears in the dashboard Approval Center and in `vericordon approval list --status pending`. The user sees the exact tool, server, agent and arguments (with a redacted copy stored as well).
3. Approving creates a single-use approval token bound to the operation hash. Rejecting closes the request.
4. The agent retries the identical call with `x-vericordon-approval`. The token is valid only for the matching capsule, agent, server, tool, arguments hash and request id, and only before expiry.
5. The API consumes the approval in the allow path. Reuse fails. Default approval TTL is 10 minutes (`APPROVAL_TTL_MINUTES`).

Approval files: [`apps/api/src/routes/approvals.ts`](apps/api/src/routes/approvals.ts), [`apps/api/src/services/gateway.ts`](apps/api/src/services/gateway.ts).

## Security Enforcement Engine

```text
+----------------------------------------------------------------------------+
|                                                                            |
|  [AI AGENT] -> [TASK CAPSULE] -> [GATEWAY] -> [POLICY] -> [MCP TOOL]       |
|      ^                                                         |           |
|      '----[BLOCKCHAIN PROOF] <- [SIGNED RECEIPT] <-------------'           |
|                                                                            |
+----------------------------------------------------------------------------+
```

**Deterministic security detectors** (`apps/api/src/services/security-intel.ts`) inspect tool name, arguments, metadata and recent activity:

| Category | Examples |
| --- | --- |
| Secret exposure | API-key and token patterns in arguments (`vc.secret.exposure`) |
| Credential access | `.env`, SSH keys, credential stores (`vc.credential.access`) |
| Filesystem scope | Sensitive system paths and path traversal (`vc.filesystem.*`) |
| Shell | Dangerous command patterns (`vc.shell.*`) |
| Destructive operations | Delete, drop, destructive GitHub/database actions (`vc.destructive.operation`) |
| Network / SSRF | Dangerous protocols, private/loopback hosts and cloud metadata endpoints (`vc.network.*`) |
| Tool manipulation | Prompt-like tool descriptions, hidden Unicode characters, changed tool schema (`vc.tool.*`) |
| Prompt injection | Injection indicators in arguments (`vc.prompt_injection.indicator`) |
| Unusual sequence | Repeated blocked calls in a short window (`vc.sequence.unusual`) |

Findings carry category, severity, detections source, evidence, remediation and enforcement result. High and critical findings block in the baseline policy unless an explicit policy allows them by design. The optional Gemini AI analyst only explains an existing security event; it cannot authorize or override deterministic enforcement.

**Policy management**

- A baseline Rego policy is created for each organisation. Policies have draft versions, publish, rollback and test evaluation.
- `PUT /api/v1/policies/:id` saves a draft; `POST /api/v1/policies/:id/versions/:vid/publish` publishes it; capsules bind to the published policy hash.
- `POST /api/v1/policies/:id/test` evaluates Rego or a version against an input.
- Policy source lives in [`infrastructure/opa/policies/vericordon.rego`](infrastructure/opa/policies/vericordon.rego) and is stored per policy version in Supabase.

## Cryptographic Receipt System

```text
 tool result + decision + policy hash + arguments hash
                       |
                       v
              canonical JSON -> SHA-256
                       |
                       v
             Ed25519 signature + key id
                       |
                       v
   +-------------------------------------------+
   | signed receipt: seq + prev_hash + fields  |
   +---------------------+---------------------+
                         |
          +--------------+---------------+
          v                              v
    per-org hash chain           Merkle batch leaf
```

Each receipt contains: receipt id, organisation id, agent id, capsule id, server id, tool name, operation category, decision, reason, policy hash, timestamp, nonce, sequence number, previous event hash, result hash, arguments hash, gateway key id and Ed25519 signature over canonical JSON.

- Gateway keys are Ed25519; the private key is encrypted with AES-256-GCM under `MASTER_KEY` and only used server-side.
- Per-organisation sequence and previous-hash chaining is serialised with a process lock.
- **Allowed receipts** are collected into batches of up to 100 per organisation. Each batch stores a Merkle root over receipt leaf hashes and an inclusion proof is available for every receipt.
- **Denied and approval-required receipts** are signed and stored in the ledger for audit; anchoring batches contain allowed receipts only.
- Receipt export (`GET /api/v1/receipts/export`) returns receipts plus gateway public keys. The offline verifier checks signatures and Merkle proofs; the API verifier additionally checks the ledger and on-chain anchor when present.

**Evidence lifecycle**

```text
+-----------+   +-----------+   +-----------+   +-----------+   +-----------+
| EXECUTION |-->|  SIGNED   |-->|  HASH     |-->|  MERKLE   |-->| ON-CHAIN  |
| (allowed) |   |  RECEIPT  |   |  CHAIN    |   |  BATCH    |   |  ANCHOR   |
+-----------+   +-----------+   +-----------+   +-----------+   +-----+-----+
                                                                      |
                                                                      v
                                                              +---------------+
                                                              | INDEPENDENT   |
                                                              | VERIFICATION  |
                                                              +---------------+
```

```text
                    Merkle root  (anchored on-chain)
                     /                         \
             H(leaf1, leaf2)               H(leaf3, leaf4)
              /          \                 /          \
          leaf1        leaf2           leaf3        leaf4
```

Each leaf is the SHA-256 hash of the canonical receipt body without its signature. Sibling pairs are sorted before hashing, and an odd leaf is paired with itself. This matches the on-chain `ReceiptAnchor` inclusion verification.

Receipt code: [`apps/api/src/services/receipts.ts`](apps/api/src/services/receipts.ts), [`apps/api/src/services/anchor.ts`](apps/api/src/services/anchor.ts), [`packages/crypto/src/index.ts`](packages/crypto/src/index.ts), [`packages/receipt-verifier/src/index.ts`](packages/receipt-verifier/src/index.ts).

## Blockchain Verification

```text
 receipt batch (up to 100 allowed receipts per org)
        |
        +--> SHA-256 Merkle root, fromSeq, toSeq, leafCount
        |
        v
 +------------------+      anchorBatch(...)      +------------------+
 | MANAGEMENT API   |--------------------------->| ReceiptAnchor    |
 | relayer signer   |                            | verifyInclusion  |
 +------------------+                            +---------+--------+
                                                          |
                     tx hash + block number + status      v
                                          Supabase receipt_batches
```

The chain provides tamper-evident commitments, not enforcement. Authorization continues when the chain is unavailable.

| Contract | Purpose |
| --- | --- |
| `TaskCapsuleRegistry` | Registers capsule id, payload hash, issuer, issuer key id, policy hash, expiry and emits an event. Rejects zero values and duplicates. |
| `CapsuleRevocationRegistry` | Records capsule revocation id and reason; rejects zero ids and duplicates. |
| `ReceiptAnchor` | Stores a Merkle root per batch with sequence range and leaf count; verifies inclusion proofs on-chain. |

- Capsule registration and revocation transactions are sent asynchronously and never block gateway enforcement.
- Receipt batches are anchored asynchronously; failures are stored with an error and can be retried from the UI/API (`POST /api/v1/blockchain/retry-failed`, `POST /api/v1/receipts/batches/:id/retry`).
- Verification checks offline signature and Merkle proof, ledger match, on-chain root and on-chain inclusion proof when the batch is anchored.
- Only hashes and minimal metadata go on-chain. Relayer keys come from environment variables and are never stored in the database or returned by the API.
- Local Anvil can be started with `npm run chain:local` (writes `data/deployments.local.json`). Without contract addresses or a reachable RPC, the API reports chain mode `unavailable`.

Full details: [docs/BLOCKCHAIN.md](docs/BLOCKCHAIN.md). Contracts: [`contracts/src/`](contracts/src/), tests: [`contracts/test/`](contracts/test/), deployment: [`contracts/script/Deploy.s.sol`](contracts/script/Deploy.s.sol).

## Supabase Architecture

Supabase is the primary application database. The API connects to Supabase PostgreSQL through `pg` using `DATABASE_URL`; it uses `@supabase/supabase-js` for Auth and Realtime.

```text
+----------------------+        +--------------------------------+
| WEB DASHBOARD        |        | MANAGEMENT API                 |
| React + Vite :5173   |<------>| Express :4000                  |
+----------------------+        | org-scoped queries             |
            +                   +---------+-----------------+----+
            | Supabase Realtime           | pg pool         | service_role
            | URL + anon key (meta)       | DATABASE_URL    | key (server)
            v                             v                 v
   +--------+-----------------------------+-----------------+---------------+
   | SUPABASE PROJECT                                                       |
   | PostgreSQL  |  Supabase Auth  |  Row Level Security  |  Realtime       |
   | auth.users trigger -> public.users    channel: org:<orgId>             |
   | RLS: auth.uid() + memberships guard anon/authenticated clients         |
   | API DATABASE_URL role bypasses RLS; API filters every query by org_id  |
   +------------------------------------------------------------------------+
```

### Implemented Supabase features

| Feature | Implementation |
| --- | --- |
| PostgreSQL persistence | All application tables live in `public` (see migrations below). Raw SQL through `pg` is parameterized. A connection pool of 10 uses `DATABASE_URL`, with SSL unless `sslmode` is set or the host is localhost. |
| Supabase Auth | Registration and user invites call the server-side admin API `auth.admin.createUser` with email pre-confirmed. Login verifies credentials with the anon client `signInWithPassword`. The API then issues its own HTTP-only `vc_session` cookie and CSRF token. A Supabase access token is also accepted as a Bearer token and verified with `auth.getUser`. |
| Row Level Security | Every application table in `public` has RLS enabled; `schema_migrations` is migration bookkeeping. Tenant policies use `auth.uid()` with security-definer helpers `vc_is_org_member`, `vc_has_org_role`, `vc_org_ids` and `vc_shares_org_with`. Service-only tables have RLS enabled with no permissive client policies. |
| Auth user sync | A trigger on `auth.users` inserts the Supabase user id, email, display name, provider and verified state into `public.users` on creation. The API also upserts the public user row when needed. `password_hash` is nullable and is used only by the test-only embedded fallback. |
| Realtime | Server-side broadcasts go to channel `org:<orgId>`, event `live`, over Supabase Realtime REST using the service-role key. The dashboard gets only `SUPABASE_URL` and `SUPABASE_ANON_KEY` from `/api/v1/meta` and subscribes with `@supabase/supabase-js`. Migration 4 adds dashboard tables to the `supabase_realtime` publication and sets replica identity full. The API WebSocket `/ws` remains a fallback. |
| Secret handling | `SUPABASE_SERVICE_ROLE_KEY` exists only in the API server process. It is never sent to the browser or included in `apps/web` source or build output. Only the public URL and anon key reach the browser for Realtime. |

> **Important RLS boundary:** the API's `DATABASE_URL` connection runs with a Postgres owner/service role and **bypasses RLS**. RLS is the protection for direct Supabase clients using the anon key or a Supabase Auth JWT, including the browser Realtime subscription. For API queries, organisation isolation is enforced separately by the API: every tenant query filters by `org_id` taken from the authenticated session or API key context, and cross-tenant ids return not found or forbidden. Do not assume RLS protects SQL executed through `DATABASE_URL`.

### SQL migrations

Migrations are applied automatically when the API starts and by `npm run db:migrate`. The migration runner records applied filenames in `schema_migrations`, wraps each file in a transaction and runs files in lexical order.

| Migration | Purpose |
| --- | --- |
| [`20261221000001_init.sql`](supabase/migrations/20261221000001_init.sql) | Core tables and indexes: organisations, users, memberships, sessions, agents, credentials, MCP servers/tools, policies/versions, Task Capsules/permissions, approvals, security events, receipts, receipt batches, blockchain transactions/deployments, API keys, audit logs, gateway nonces/authorizations/keys. |
| [`20261221000002_authorization_approval_link.sql`](supabase/migrations/20261221000002_authorization_approval_link.sql) | Adds `gateway_authorizations.approval_id` and an index for linking an allowed authorization to its one-time approval. |
| [`20261221000003_supabase_auth.sql`](supabase/migrations/20261221000003_supabase_auth.sql) | Makes `users.password_hash` nullable for Supabase Auth users and adds `auth_provider` and `email_verified`. |
| [`20261221000004_rls_and_realtime.sql`](supabase/migrations/20261221000004_rls_and_realtime.sql) | Enables RLS on every application table, defines organisation isolation policies and helper functions, creates the `auth.users` sync trigger when the auth schema exists, sets replica identity and adds dashboard tables to the `supabase_realtime` publication. |

The full SQL lives in [`supabase/migrations/`](supabase/migrations/). Setup and verification queries are in [Supabase Setup](#supabase-setup).

## Technology Stack

| Layer | Technology |
| --- | --- |
| Language / runtime | TypeScript 5.7, Node.js >= 22.5, npm workspaces, ESM |
| Web | React 18, React Router 6, Vite, Supabase JS 2.x, custom CSS, inline SVG charts |
| API | Express 4, cookie-parser, cors, ws, viem |
| Gateway | Express 4, custom JSON-RPC 2.0 forwarding, STDIO/HTTP MCP adapters |
| Data | Supabase PostgreSQL 15 (via `pg` pool), Supabase Auth, Supabase RLS, Supabase Realtime, SQL migrations |
| Test-only database fallback | PGlite (`@electric-sql/pglite`) only when `NODE_ENV=test` or `VERICORDON_TEST_EMBEDDED_DB=1` |
| Policy | Open Policy Agent 1.23.3 / Rego (binary or HTTP server) |
| Cryptography | Ed25519, SHA-256, AES-256-GCM, scrypt via Node `crypto` |
| Contracts | Solidity 0.8.28 (Cancun EVM), Foundry, OpenZeppelin-free minimal contracts |
| CLI / SDK | Commander 12 CLI, TypeScript SDK |
| Tests | Node built-in test runner with `tsx`, Foundry tests, optional Playwright Core browser E2E |
| Containers | Docker, Docker Compose, nginx |

## Project Structure

```text
vericordon/
├── apps/
│   ├── api/                 Management API, auth, receipts, chain
│   ├── gateway/             MCP security gateway and STDIO proxy
│   └── web/                 React dashboard
├── packages/
│   ├── shared/              Types, constants, canonical JSON
│   ├── crypto/              Ed25519, hashing, encryption, Merkle
│   ├── policy-engine/       OPA/Rego evaluation + baseline policy
│   ├── mcp-adapters/        MCP STDIO and Streamable HTTP clients
│   ├── receipt-verifier/    Offline signature + Merkle verification
│   ├── sdk/                 TypeScript SDK
│   └── db/                  Supabase adapter and migration runner
├── cli/                     vericordon CLI
├── contracts/               Solidity contracts, tests, deploy script
├── examples/                Filesystem-agent SDK example
├── infrastructure/          OPA policy, Dockerfiles, nginx
├── scripts/                 Dev, migrate, seed, chain, tests, setup
├── supabase/                Supabase config and SQL migrations
├── screenshots/             36 README product screenshots (PNG)
├── docs/                    Architecture, API, security, CLI, deployment
├── tests/                   unit, integration, security, e2e
└── .github/workflows/       CI workflow
```

## Installation

**Prerequisites**

- Node.js >= 22.5 and npm
- A Supabase project (for the primary database, Auth and Realtime)
- Optional: OPA binary in `.tools/bin/opa` (or `.tools/bin/opa.exe`) or `OPA_URL`
- Optional: Foundry (`anvil`, `forge`, `cast`) for contracts and local chain
- Optional: Docker + Docker Compose

**Native setup**

```bash
# From the repository root
cp .env.example .env
# Fill SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL
npm install
npm run db:migrate
npm run seed          # optional demo org, user and agent
npm run chain:local   # optional: start local Anvil and deploy contracts
npm run dev           # API :4000, gateway :4010, web :5173
```

Helper scripts `scripts/setup.sh` (Linux/macOS) and `scripts/setup.ps1` (Windows) check Node, copy `.env`, install packages, run migrations and optionally seed demo data.

`npm run dev` starts API, gateway and web. Add `--chain` (`node scripts/dev.mjs --chain`) to start local Anvil too.

## Environment Configuration

Copy [`.env.example`](.env.example) to `.env`. Existing environment variables take priority over file values.

| Variable | Required / default | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | Required in production | Supabase project URL |
| `SUPABASE_ANON_KEY` | Required in production | Public anon key; also sent to the browser for Realtime |
| `SUPABASE_SERVICE_ROLE_KEY` | Required in production | Server-side only; admin Auth and Realtime broadcast. Never put in frontend code |
| `DATABASE_URL` | Required in production | Supabase PostgreSQL connection string (direct port 5432 or pooler 6543, with SSL) |
| `NODE_ENV` | `development` | Set `production` only behind HTTPS with real secrets; production config validation throws if Supabase variables or `INTERNAL_SERVICE_TOKEN` are missing |
| `PORT`, `HOST` | `4000`, `127.0.0.1` | API listener |
| `WEB_ORIGIN` | `http://localhost:5173` | CORS allowlist and dashboard origin |
| `MAX_REQUEST_BYTES` | `1mb` | JSON body limit |
| `APPROVAL_TTL_MINUTES` | `10` | Approval expiry |
| `MASTER_KEY` | Generated if empty | 32-byte hex key for AES-256-GCM secret encryption. When empty, a key is generated in `VERICORDON_DATA_DIR/master.key` |
| `INTERNAL_SERVICE_TOKEN` | Required in production | Shared secret for gateway → API `/internal/*` calls |
| `VERICORDON_DATA_DIR` | `./data` | Local runtime files only: `master.key`, deployment files. Not the database |
| `GATEWAY_PORT`, `GATEWAY_HOST` | `4010`, `127.0.0.1` | Gateway listener |
| `GATEWAY_PUBLIC_URL` | `http://localhost:4010` | Gateway URL shown by the API and dashboard |
| `VERICORDON_API_URL` | `http://127.0.0.1:4000` | API URL used by the gateway |
| `OPA_URL` | unset | Prefer an OPA server when set |
| `OPA_BIN` | `.tools/bin/opa.exe` or `opa` | OPA binary fallback |
| `GEMINI_API_KEY` | unset | Optional advisory AI security analyst |
| `CHAIN_ID`, `CHAIN_RPC_URL` | `31337`, `http://127.0.0.1:8545` | Chain configuration |
| `CHAIN_RELAYER_PRIVATE_KEY` | unset | Relayer key; environment only, never stored in the database |
| `REGISTRY_ADDRESS`, `REVOCATION_REGISTRY_ADDRESS`, `RECEIPT_ANCHOR_ADDRESS` | empty | Deployed contract addresses. Empty means chain mode `unavailable` |
| `CHAIN_EXPLORER_URL` | unset | Block explorer base URL |
| `DEPLOYER_PRIVATE_KEY` | unset | Foundry deploy key; local Anvil default is public development-only |
| `SEED_EMAIL`, `SEED_PASSWORD`, `SEED_NAME`, `SEED_ORG` | demo defaults | `npm run seed` inputs. Demo values are public development credentials only |

Production safety rules enforced by the code: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, a `postgres://`/`postgresql://` `DATABASE_URL` and `INTERNAL_SERVICE_TOKEN` must be set. Tokens and private keys must never be committed. Full deployment checklist: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Supabase Setup

1. **Create a project** in the Supabase dashboard.
2. **Copy the API credentials** from Project Settings → API:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server only)
3. **Copy the database connection string** from Project Settings → Database. Use a direct or pooler connection string with SSL and set `DATABASE_URL`.
4. **Set the values** in `.env`:

   ```bash
   SUPABASE_URL=https://your-project-ref.supabase.co
   SUPABASE_ANON_KEY=your-anon-key
   SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
   DATABASE_URL=postgresql://postgres.your-project-ref:YOUR_PASSWORD@aws-0-your-region.pooler.supabase.com:6543/postgres?sslmode=require
   ```

   The values above are placeholders. Never commit `.env` or real keys.
5. **Enable Email auth** for the Supabase project's Auth provider. The API creates users through the admin API with email pre-confirmed, and verifies login with the anon key. No browser Supabase Auth session is required for the dashboard because the API issues its own cookie session.
6. **Apply migrations** with one of these methods:

   ```bash
   # Option A: from the repository (also runs automatically on API startup)
   npm run db:migrate

   # Option B: Supabase CLI
   supabase link --project-ref <your-project-ref>
   supabase db push
   ```

   [`supabase/config.toml`](supabase/config.toml) contains the CLI project configuration. The four migration files are listed in [SQL migrations](#sql-migrations).
7. **Enable Realtime** for the project. The browser receives the public URL and anon key from `/api/v1/meta`. The API publishes events to channel `org:<orgId>` (event `live`) using the service-role key over Realtime REST. Migration 4 also adds the dashboard tables to the `supabase_realtime` publication. If Supabase Realtime is not configured, the dashboard's API WebSocket `/ws` remains a fallback.
8. **Verify RLS and migrations** with these read-only SQL commands in the Supabase SQL editor:

   ```sql
   -- Applied migrations
   SELECT version, applied_at FROM public.schema_migrations ORDER BY version;

   -- Application tables should have RLS enabled
   -- (schema_migrations is migration bookkeeping)
   SELECT tablename, rowsecurity
   FROM pg_tables
   WHERE schemaname = 'public'
   ORDER BY tablename;

   -- Policies created by the migration
   SELECT tablename, policyname, cmd, roles
   FROM pg_policies
   WHERE schemaname = 'public'
   ORDER BY tablename, policyname;

   -- Tables in the Realtime publication
   SELECT tablename
   FROM pg_publication_tables
   WHERE pubname = 'supabase_realtime'
   ORDER BY tablename;
   ```

9. **Check that the service-role key is server-only**:

   ```bash
   # Should return no matches
   grep -R "SUPABASE_SERVICE_ROLE_KEY\|service_role" apps/web/src
   ```

**Database isolation reminder**

- Every API tenant query filters by `org_id` from the authenticated session or API key context. This is the enforcement path for API traffic.
- The API's `pg` pool connects through `DATABASE_URL`, which is an owner/service-role connection and **bypasses RLS**. RLS does not protect SQL sent through that connection.
- RLS policies protect direct Supabase access by `anon` and `authenticated` callers using `auth.uid()` and organisation membership helpers. They are a second boundary for browser/client access, not a replacement for API org scoping.
- `SUPABASE_SERVICE_ROLE_KEY` is used only in the server process for admin Auth operations and Realtime REST broadcast. It is never exposed to the frontend.

The code for configuration and connection handling is in [`apps/api/src/config.ts`](apps/api/src/config.ts) and [`packages/db/src/index.ts`](packages/db/src/index.ts).

## Running VeriCordon

**Native stack**

```bash
npm run dev
```

| Service | URL | Notes |
| --- | --- | --- |
| Web dashboard | http://localhost:5173 | React + Vite |
| API | http://localhost:4000 | `/api/v1`, `/health`, `/ws` |
| Gateway | http://localhost:4010 | `POST /mcp`, `/health` |
| Local chain (optional) | http://127.0.0.1:8545 | Anvil when `npm run chain:local` is running |

Health checks: `GET http://127.0.0.1:4000/health` reports database dialect, policy engine availability, chain mode and AI analyst status. `GET http://127.0.0.1:4010/health` reports gateway health. `GET /api/v1/meta` reports product metadata and the public Realtime configuration.

**Demo data**

`npm run seed` creates an organisation, owner, baseline policy and one agent (`DocumentationAgent-01`). Defaults are `demo@vericordon.dev` / `Demo-Password-12345`; override with `SEED_*` variables. These are public development credentials, not production accounts.

**Docker Compose**

Set the four Supabase variables in `.env` first, then:

```bash
docker compose up --build
docker compose run --rm api node --import tsx scripts/seed.ts
```

Compose runs `web`, `api`, `gateway`, `redis`, `opa` and `chain` (Anvil). Supabase is external and required. `redis` is started for local parity; the API does not currently use it. Docker has not been executed in the environment where this repository was completed, so the Compose stack was not verified there. The native stack and test suites are the verified path. See [infrastructure/README.md](infrastructure/README.md) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## MCP Integration

VeriCordon supports Streamable HTTP MCP servers and STDIO servers.

**Streamable HTTP**

1. Register the upstream server in VeriCordon (URL and optional headers) and run **Discover tools**.
2. Point the agent at the VeriCordon gateway (`POST http://localhost:4010/mcp`) instead of the upstream server.
3. Send the agent token, capsule token, server id and a unique request id. `initialize` and `tools/list` validate capsule context; `tools/list` returns only capsule-permitted tools.
4. Every `tools/call` is authorized before the upstream server is contacted. Denied calls never reach it. A successful response includes `x-vericordon-receipt-id`.

**STDIO proxy**

For STDIO-only clients such as Claude Desktop, run the proxy:

```bash
vericordon mcp proxy --server srv_... \
  --agent-token vc_agt_... \
  --capsule-token vc_cap_...
```

The proxy forwards JSON-RPC messages to the gateway for authorization. **Proxying does not sandbox a local process.** A local STDIO process started outside VeriCordon runs with the user's privileges. Registering a server with a container image (`--container-image`) lets the gateway launch it with Docker networking disabled where supported; that is a container-runtime boundary, not a proxy feature.

**Tool discovery and schema pinning**

- Discovery stores each tool's schema hash. A later discovery that finds a different schema blocks calls to that tool until a user approves the new schema hash, and records a security event.
- Tool descriptions are scanned for manipulation patterns and hidden Unicode characters.
- Client configuration helpers generate snippets for `claude-desktop`, `stdio-proxy`, `claude-code`, `vscode`, `cursor` and `generic` clients from `GET /api/v1/mcp-servers/:id/client-config?client=...`. Replace placeholder tokens with real credentials.

Full guide: [docs/MCP_INTEGRATION.md](docs/MCP_INTEGRATION.md). Mock server for local testing: [`tests/fixtures/mock-mcp-server.mjs`](tests/fixtures/mock-mcp-server.mjs).

## CLI and SDK

**CLI**

```bash
node cli/bin/vericordon.mjs <command>
# or link once:
cd cli && npm link && cd ..
```

The CLI stores credentials in `~/.vericordon/credentials.json` (mode 0600) and project settings in `.vericordon.json`. Common commands:

| Area | Commands |
| --- | --- |
| Setup | `init`, `register`, `login`, `logout`, `whoami`, `status`, `doctor` |
| Agents | `agent register --name <name> --with-credential`, `agent list`, `agent cred --agent <id>`, `agent revoke --agent <id>` |
| MCP | `mcp connect --name <name> --transport stdio|http ... --discover`, `mcp discover`, `mcp approve`, `mcp config`, `mcp proxy` |
| Capsules | `capsule create ... --print-token`, `capsule list`, `capsule inspect`, `capsule token`, `capsule revoke` |
| Policies | `policy validate`, `policy test` |
| Approvals / proof | `approval list`, `approval approve`, `approval reject`, `receipt verify <file>` |

Full command reference: [docs/CLI.md](docs/CLI.md).

**SDK**

```ts
import { VeriCordonClient } from '@vericordon/sdk';

const client = new VeriCordonClient({
  apiUrl: 'http://127.0.0.1:4000',
  gatewayUrl: 'http://127.0.0.1:4010',
  apiKey: process.env.VERICORDON_API_KEY!,
});

const { agent } = await client.agents.create({ name: 'DocsAgent-01' });
const credential = await client.agents.createCredential(agent.id, 'example');
const { server } = await client.mcpServers.create({
  name: 'Mock filesystem MCP',
  transport: 'stdio',
  command: process.execPath,
  args: ['tests/fixtures/mock-mcp-server.mjs'],
});
await client.mcpServers.discover(server.id);

const capsule = await client.capsules.create({
  agentId: agent.id,
  title: 'Read documentation only',
  maxExecutions: 10,
  expiresInMinutes: 30,
  permissions: [{
    serverId: server.id,
    toolName: 'read_file',
    resourceRules: { paths: ['docs/*'] },
  }],
  forbiddenOperations: [{ serverId: server.id, toolName: 'delete_repo' }],
});

const gw = client.gateway({
  agentToken: credential.token,
  capsuleToken: capsule.token,
  serverId: server.id,
});
await gw.initialize();
const allowed = await gw.callTool('read_file', { path: 'docs/readme.md' });
const blocked = await gw.callTool('delete_repo', { repo: 'owner/repo' });
```

The runnable example in [`examples/filesystem-agent/index.ts`](examples/filesystem-agent/index.ts) creates an agent, discovers the mock server, issues a capsule scoped to `docs/*`, runs an allowed call and two blocked calls, and verifies the signed receipt. Run it with `VERICORDON_API_KEY=vc_live_... npm run example:filesystem` while the API, gateway and OPA are running. See [examples/README.md](examples/README.md).

## REST API

Base URL: `http://localhost:4000`. Management routes use `/api/v1`. Errors use:

```json
{ "error": { "code": "validation_error", "message": "Human readable text", "details": null } }
```

**Authentication modes**

- Cookie session: `POST /api/v1/auth/register` or `/login` sets `vc_session` (HTTP-only, SameSite=Lax, Secure in production). State-changing requests using the cookie must send `x-csrf-token`.
- API key: `Authorization: Bearer vc_live_...`. Scopes cap the effective role: `read` → viewer, `write` → member, `admin` → admin.
- Supabase access token: accepted as `Authorization: Bearer <jwt>` and verified with Supabase Auth.
- Gateway internal calls: `x-internal-token` with `INTERNAL_SERVICE_TOKEN` on `/internal/*`.

**Selected endpoints**

| Method / path | Description |
| --- | --- |
| `POST /api/v1/auth/register`, `/login`, `/logout`; `GET /me` | Account session lifecycle |
| `GET/PATCH /api/v1/org`; `GET/POST/PATCH/DELETE /api/v1/org/members` | Organisation and team management |
| `GET/POST /api/v1/agents`; `PATCH /api/v1/agents/:id`; `POST /:id/revoke`; `POST /:id/credentials` | Agents and credentials (tokens shown once) |
| `GET/POST/PATCH/DELETE /api/v1/mcp-servers`; `POST /:id/test`; `POST /:id/discover`; `POST /:id/tools/:toolId/approve`; `GET /:id/client-config` | MCP servers, tool discovery, schema approval and client config |
| `GET/POST /api/v1/capsules`; `GET /:id`; `GET /:id/token`; `POST /:id/revoke`; `POST /:id/retry-chain`; `GET /options` | Task Capsules |
| `GET/POST /api/v1/policies`; `GET/PUT /:id`; `POST /:id/versions/:vid/publish`; `POST /:id/versions/:vid/rollback`; `POST /:id/test` | Policies and versions |
| `GET /api/v1/approvals`; `GET /:id`; `POST /:id/approve`; `POST /:id/reject` | Human approvals |
| `GET /api/v1/receipts`; `GET /:receiptId`; `GET /export`; `GET /batches`; `POST /batches/:id/retry`; `POST /anchor`; `POST /verify`; `GET /api/v1/audit-logs` | Receipts, audit and verification |
| `GET /api/v1/security/events`; `GET /events/:id`; `POST /events/:id/analyze`; `GET /summary`; `GET /threat-intel` | Security findings and optional AI analyst |
| `GET /api/v1/dashboard/summary`, `/activity` | Dashboard metrics from the database |
| `GET /api/v1/blockchain/status`, `/transactions`; `POST /sync`, `/retry-failed` | Chain status, sync and retries |
| `GET/POST/DELETE /api/v1/api-keys` | Scoped API keys |
| `GET /health`; `GET /api/v1/meta` | Health and public metadata (including Realtime URL/anon key) |
| `POST /internal/gateway/authorize`, `/complete` | Gateway-only internal endpoints |

Complete reference: [docs/API.md](docs/API.md).

## Smart Contracts

Three Solidity contracts live in [`contracts/src/`](contracts/src/):

| Contract | Source | Role |
| --- | --- | --- |
| `TaskCapsuleRegistry` | [`TaskCapsuleRegistry.sol`](contracts/src/TaskCapsuleRegistry.sol) | Registers capsule commitments and issuer data; owner manages registrars |
| `CapsuleRevocationRegistry` | [`CapsuleRevocationRegistry.sol`](contracts/src/CapsuleRevocationRegistry.sol) | Records capsule revocations; owner manages revokers |
| `ReceiptAnchor` | [`ReceiptAnchor.sol`](contracts/src/ReceiptAnchor.sol) | Anchors receipt batch Merkle roots and verifies inclusion proofs; owner manages anchorers |

```bash
npm run contracts:build     # compile and export ABIs to contracts/abi
npm run contracts:test      # Foundry tests (17 test functions)
npm run chain:local         # start Anvil, deploy, write data/deployments.local.json
npm run chain:deploy        # deploy to the configured RPC only
```

For a testnet or private chain:

```bash
node scripts/contracts.mjs deploy \
  --rpc-url "$CHAIN_RPC_URL" \
  --private-key "$DEPLOYER_PRIVATE_KEY" \
  --broadcast
```

Then set `CHAIN_ID`, `CHAIN_RPC_URL`, `REGISTRY_ADDRESS`, `REVOCATION_REGISTRY_ADDRESS`, `RECEIPT_ANCHOR_ADDRESS`, `CHAIN_RELAYER_PRIVATE_KEY` and optionally `CHAIN_EXPLORER_URL`. Use only addresses from your own deployment output. The application never invents addresses or transactions. See [docs/BLOCKCHAIN.md](docs/BLOCKCHAIN.md).

## Testing

```bash
npm run typecheck           # TypeScript across workspaces
npm run test:unit           # unit: crypto, detectors, policy, receipts
npm run test:integration    # API, gateway flow, management; chain test skips if Anvil is unavailable
npm run test:security       # security boundary tests
npm run test:e2e            # browser E2E with built web app and Chrome (skips without Chrome)
npm test                    # all suites (unit, integration, security, e2e)
npm run contracts:test      # Foundry contract tests
```

Notes:

- Integration tests need OPA available (binary or `OPA_URL`). The on-chain integration test skips itself when local Anvil or a deployment file is missing.
- E2E builds the web app and drives real Chrome through `playwright-core`; it skips itself when Chrome is not installed.
- Automated tests delete Supabase variables and use the **test-only embedded PGlite fallback** (`VERICORDON_TEST_EMBEDDED_DB=1`) so they do not touch a hosted project. That fallback is never the primary product database and is not used when ambient Supabase configuration is present unless explicitly forced.
- The CI workflow in [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs typecheck, unit, integration, security, web build and contract tests.

Test areas are under [`tests/`](tests/): unit, integration, security and e2e, with fixtures and harness helpers.

## Threat Model

Key threats and implemented mitigations are summarised below. Full analysis: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) and [docs/SECURITY.md](docs/SECURITY.md).

| Threat | Mitigation |
| --- | --- |
| Agent calls an unlisted or forbidden tool | Capsule allowlist/denylist checked before execution; default deny |
| Agent exceeds task scope (directory, repository, host, database) | Normalised resource globs, argument constraints, traversal and SSRF detectors |
| Expired or revoked capsule reused | Server-side expiry, revocation and budget checks on every call |
| Forged or tampered capsule token | Ed25519 signature, payload hash, issuer key lookup and agent/org binding |
| Stolen agent token without capsule | Both tokens plus server id required; credential and agent state checked |
| Replayed request or approval | Per-capsule request-id store; single-use operation-bound expiring approvals |
| Tool poisoning or schema change | Deterministic description checks, pinned schema hash, blocked until approval |
| Prompt injection in arguments or descriptions | Deterministic detectors; LLM analyst never authorizes operations |
| Secret exfiltration in arguments | Redaction, secret/credential detectors, sensitive path rules |
| SSRF through tool arguments | URL validation, private/link-local and cloud metadata detection |
| Policy engine outage | Fail closed; gateway denies when API or OPA is unavailable |
| Cross-tenant access | Org-scoped queries; RLS for anon/authenticated Supabase access; receipt verification rejects other orgs |
| Stolen session cookie | HTTP-only SameSite=Lax cookie, CSRF token, Secure in production, expiry |
| SQL injection | Parameterised queries |
| Malicious local STDIO process | Gateway enforcement; optional container launch with networking disabled; proxying alone is not OS sandboxing |
| Database or config leakage | AES-256-GCM encrypted secrets, hashed tokens, redacted logs, service-role key server-only |
| Fabricated blockchain evidence | Only real deployment addresses/RPC transactions are shown and verified; unavailable state is explicit |
| Brute force | Login/registration rate limits and scrypt hashing (local fallback) |

## Known Limitations

- **Not independently audited or certified.** VeriCordon has no formal certification, penetration test or independent audit.
- **RLS does not protect the API's `DATABASE_URL` connection.** That role bypasses RLS. API org isolation depends on consistent `org_id` filtering in application queries and reviewed code.
- **OPA is part of the enforcement path.** If OPA is unreachable or misconfigured, all calls are denied by design.
- **STDIO proxying is not OS sandboxing.** A local STDIO process started outside VeriCordon runs with user privileges. The optional Docker container launch depends on the host container runtime.
- **Rate limits are in-process.** They reset on restart and are per process. Redis is present in Compose but is not currently used by the API.
- **AI analyst is optional and advisory.** Without `GEMINI_API_KEY` it is disabled; with a key it receives redacted summaries and cannot override deterministic rules.
- **Blockchain is optional for enforcement.** Without deployed addresses or a reachable RPC, anchoring remains pending/failed and the chain reports unavailable. On-chain anchoring covers allowed receipt batches, not denied ones.
- **Docker Compose was not run in this repository's build environment.** The files are included, but that environment did not have Docker installed. Verify the Compose stack locally before relying on it.
- **Supabase hosted behaviour needs your project.** A live hosted Supabase project was not configured in the build environment; local tests use the test-only embedded fallback. Verify Auth, RLS and Realtime in your hosted project with the queries in [Supabase Setup](#supabase-setup).
- **Embedded database is test-only.** PGlite is enabled only for automated tests (`NODE_ENV=test` / `VERICORDON_TEST_EMBEDDED_DB=1`). It is not the primary database.
- **Demo keys and passwords are public.** Seed credentials, Compose defaults and the public Anvil account #0 key are for local development only.

## Roadmap

These are planned improvements, **not implemented features**, and carry no delivery date:

- Independent security audit and penetration test; publish a public security report.
- OIDC/SSO and enterprise identity federation.
- Redis-backed shared rate limiting and distributed replay coordination.
- Stronger OS-level isolation options for STDIO MCP servers beyond the optional Docker launch.
- Expanded client compatibility testing and deployment templates for hosted environments.
- Post-quantum signature evaluation for long-lived evidence (research only).

Security issues should follow [SECURITY.md](SECURITY.md), not a public issue with exploit details.

## Contributing

1. Fork the repository and create a feature branch.
2. Install with `npm install` (Node.js >= 22.5).
3. Keep changes scoped and follow existing TypeScript conventions.
4. Run the checks that cover your change: `npm run typecheck`, `npm run test:unit`, `npm run test:integration` (needs OPA; local Anvil for the on-chain test), `npm run test:security`, `npm run test:e2e` (needs Chrome) and `npm run contracts:test` when contracts change.
5. Never weaken tests, skip failing tests or hardcode dashboard data.
6. Never log or commit secrets, private keys, `.env` files or `data/` artefacts.
7. Update README or docs when behaviour, commands or configuration change.
8. Describe what you tested in the pull request. If you could not test something, say so.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

MIT License. See [LICENSE](LICENSE).

---

## Closing ASCII Artwork

<p align="center"><sub><strong>THE SECURITY LOOP CLOSES — EVERY ALLOWED CALL LEAVES PROOF.</strong></sub></p>

```text
               +------------------------------------------------+
               v                                                |
       +-------+--------+              +----------------+       |
       | 1. AI AGENT    |              | 2. CAPSULE     |       |
       |    REQUEST     |------------->|    SIGNED      |       |
       +----------------+              +----------------+       |
                                                v               |
       +----------------+              +----------------+       |
       | 4. POLICY      |              | 3. GATEWAY     |       |
       |    CHECK       |<-------------|    :4010       |       |
       +----------------+              +----------------+       |
                v                                               |
       +----------------+              +----------------+       |
       | 5. MCP TOOL    |              | 6. RECEIPT     |       |
       |    CALL        |------------->|    ED25519     |       |
       +----------------+              +----------------+       |
                                                v               |
                                       +----------------+       |
                                       | 7. BLOCKCHAIN  |       |
                                       |    PROOF       |-------+
                                       +----------------+
```

```text
+==============================================================================+
|                                                                              |
|         #   # ##### ####  #####  ####  ###  ####  ####   ###  #   #          |
|         #   # #     #   #   #   #     #   # #   # #   # #   # ##  #          |
|         #   # ####  ####    #   #     #   # ####  #   # #   # # # #          |
|          # #  #     #  #    #   #     #   # #  #  #   # #   # #  ##          |
|           #   ##### #   # #####  ####  ###  #   # ####   ###  #   #          |
|                                                                              |
|          T A S K - S C O P E D   A I   A G E N T   S E C U R I T Y           |
|                                                                              |
|   "Every AI action deserves permission. Every permission deserves proof."    |
|                                                                              |
|       NO CAPSULE -> NO EXECUTION   |   ALLOWED CALL -> SIGNED RECEIPT        |
|                                                                              |
+==============================================================================+
```

<p align="center"><sub>Built with TypeScript, Supabase and a fail-closed gateway. <strong>Not independently audited.</strong></sub></p>
