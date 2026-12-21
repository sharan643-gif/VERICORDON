import {
  canonicalize,
  decodeToken,
  getPath,
  randomHex,
  type ArgumentConstraint,
  type CapsulePayload,
  type CapsulePermission,
  type ResourceRules,
  type Severity,
} from '@vericordon/shared';
import { hashToken, sha256Hex, verifyCanonical } from '@vericordon/crypto';
import { evaluatePolicy, PolicyEngineUnavailableError, type PolicyInput, type PolicyViolation } from '@vericordon/policy-engine';
import type { AppContext } from '../context';
import { createReceipt, resultHashOf } from './receipts';
import { classifyTool, runDetectors, type Finding } from './security-intel';
import { redactArguments } from './redact';
import { getPublishedPolicyVersion } from './policies';

export interface AuthorizeInput {
  method: 'tools/call' | 'context';
  agentToken: string;
  capsuleToken: string;
  serverId: string;
  requestId?: string;
  toolName?: string;
  arguments?: Record<string, unknown>;
  approvalToken?: string;
}

export interface PendingAuthorization {
  id: string;
  nonce: string;
  orgId: string;
  agentId: string;
  capsuleId: string;
  serverId: string;
  toolName: string;
  category: string;
  policyHash: string;
  reason: string;
  argumentsHash: string;
  requestId: string;
  expiresAt: string;
}

export interface AuthorizeResult {
  decision: 'allow' | 'deny' | 'approval_required' | 'context';
  reason: string;
  violations: PolicyViolation[];
  receiptId?: string;
  approvalId?: string;
  operationHash?: string;
  approvalExpiresAt?: string;
  authorization?: PendingAuthorization;
  context?: {
    capsuleId: string;
    agentId: string;
    orgId: string;
    expiresAt: string;
    policyHash: string;
    allowedOperations: { serverId: string; toolName: string }[];
  };
  errorCode?: string;
}

interface EventInput {
  orgId: string;
  agentId?: string | null;
  capsuleId?: string | null;
  serverId?: string | null;
  toolName?: string | null;
  findingId: string;
  category: string;
  severity: Severity;
  detectionSource: string;
  title: string;
  description: string;
  evidence: Record<string, unknown>;
  remediation: string;
  enforcementResult: 'allowed' | 'blocked' | 'approval_required' | 'logged';
  requestId?: string | null;
}

async function insertEvent(ctx: AppContext, e: EventInput): Promise<void> {
  const id = 'evt_' + randomHex(10);
  try {
    await ctx.db.query(
      `INSERT INTO security_events (id, org_id, agent_id, capsule_id, server_id, tool_name, finding_id, category, severity, detection_source,
         title, description, evidence, remediation, enforcement_result, request_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [
        id,
        e.orgId,
        e.agentId ?? null,
        e.capsuleId ?? null,
        e.serverId ?? null,
        e.toolName ?? null,
        e.findingId,
        e.category,
        e.severity,
        e.detectionSource,
        e.title,
        e.description,
        JSON.stringify(e.evidence ?? {}),
        e.remediation,
        e.enforcementResult,
        e.requestId ?? null,
      ],
    );
    ctx.hub.broadcast(e.orgId, { type: 'security.event', at: new Date().toISOString(), data: { id, category: e.category, severity: e.severity, title: e.title } });
  } catch (err) {
    console.error('[security-event] failed', (err as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Resource scope and argument constraint checks (deterministic, server-side)
// ---------------------------------------------------------------------------

function globToRegex(pattern: string): RegExp {
  const esc = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp('^' + esc + '$', 'i');
}

function normPath(p: string): string {
  // Collapse '.', '..' and duplicate separators so 'docs/../etc/passwd' cannot match 'docs/*'.
  const s = p.replace(/\\/g, '/');
  const absolute = s.startsWith('/');
  const parts: string[] = [];
  for (const seg of s.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop();
      else if (!absolute) parts.push('..');
      continue;
    }
    parts.push(seg);
  }
  return (absolute ? '/' : '') + parts.join('/');
}

function matchPath(value: string, patterns: string[]): boolean {
  const v = normPath(value);
  return patterns.some((raw) => {
    const p = normPath(raw).replace(/\/+$/, '');
    if (p === '' || p === '*' || p === '**' || p === '/*') return true;
    if (p.endsWith('/*') || p.endsWith('/**')) {
      const prefix = p.replace(/\/\*\*?$/, '');
      return v === prefix || v.startsWith(prefix + '/');
    }
    if (p.includes('*') || p.includes('?')) return globToRegex(p).test(v);
    return v === p || v.startsWith(p + '/');
  });
}

function matchHost(host: string, patterns: string[]): boolean {
  const h = host.toLowerCase();
  return patterns.some((raw) => {
    const p = raw.toLowerCase().trim();
    if (p === '*') return true;
    if (p.startsWith('*.')) return h === p.slice(2) || h.endsWith(p.slice(1));
    return h === p;
  });
}

function collectArgValues(args: Record<string, unknown>, keys: string[]): string[] {
  const out: string[] = [];
  for (const key of keys) {
    if (!(key in args)) continue;
    const v = args[key];
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) for (const x of v) if (typeof x === 'string') out.push(x);
  }
  return out;
}

function extractHosts(value: string): string[] {
  const hosts: string[] = [];
  const trimmed = value.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      hosts.push(new URL(trimmed).hostname.toLowerCase());
      return hosts;
    } catch {
      /* fallthrough */
    }
  }
  if (/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/i.test(trimmed) || trimmed === 'localhost') {
    hosts.push(trimmed.replace(/:\d+$/, '').toLowerCase());
  }
  return hosts;
}

function checkResourceRules(rules: ResourceRules, args: Record<string, unknown>): PolicyViolation[] {
  const out: PolicyViolation[] = [];

  if (Array.isArray(rules.paths) && rules.paths.length > 0) {
    const values = collectArgValues(args, ['path', 'paths', 'file', 'files', 'filepath', 'file_path', 'filename', 'directory', 'dir', 'target', 'targetPath', 'source', 'destination']);
    for (const v of values) {
      if (!matchPath(v, rules.paths)) {
        out.push({
          rule: 'resource_scope_path',
          severity: 'high',
          message: 'Path is outside the Task Capsule resource scope',
        });
      }
    }
  }

  if (Array.isArray(rules.repositories) && rules.repositories.length > 0) {
    const values = collectArgValues(args, ['repo', 'repository', 'repositories', 'repo_name', 'full_name']);
    for (const v of values) {
      const ok = rules.repositories.some((r) => {
        const pat = r.toLowerCase();
        if (pat.includes('/')) return globToRegex(pat).test(v.toLowerCase());
        return v.toLowerCase() === pat || v.toLowerCase().startsWith(pat + '/');
      });
      if (!ok) out.push({ rule: 'resource_scope_repository', severity: 'high', message: 'Repository is outside the Task Capsule resource scope' });
    }
  }

  if (Array.isArray(rules.hosts) && rules.hosts.length > 0) {
    const candidates: string[] = [];
    for (const v of collectArgValues(args, ['url', 'uri', 'endpoint', 'host', 'hosts', 'base_url', 'baseUrl', 'webhook', 'target'])) {
      candidates.push(...extractHosts(v));
    }
    for (const v of collectArgValues(args, ['url', 'uri', 'endpoint', 'base_url', 'baseUrl'])) {
      const hosts = extractHosts(v);
      if (hosts.length === 0) {
        out.push({ rule: 'resource_scope_host', severity: 'medium', message: 'URL could not be matched against the allowed host list' });
      }
    }
    for (const h of candidates) {
      if (!matchHost(h, rules.hosts)) {
        out.push({ rule: 'resource_scope_host', severity: 'high', message: 'Host is outside the Task Capsule resource scope' });
      }
    }
  }

  if (Array.isArray(rules.databases) && rules.databases.length > 0) {
    const values = collectArgValues(args, ['database', 'db', 'database_name', 'schema']);
    for (const v of values) {
      const ok = rules.databases.some((d) => globToRegex(d).test(v));
      if (!ok) out.push({ rule: 'resource_scope_database', severity: 'high', message: 'Database is outside the Task Capsule resource scope' });
    }
  }

  return out;
}

function checkConstraints(constraints: ArgumentConstraint[], args: Record<string, unknown>): PolicyViolation[] {
  const out: PolicyViolation[] = [];
  for (const c of constraints) {
    const value = getPath(args, c.path);
    let ok = true;
    let desc = '';
    switch (c.op) {
      case 'exists':
        ok = value !== undefined && value !== null;
        desc = `argument '${c.path}' must exist`;
        break;
      case 'eq':
        ok = canonicalize(value) === canonicalize(c.value);
        desc = `argument '${c.path}' must equal ${JSON.stringify(c.value)}`;
        break;
      case 'neq':
        ok = canonicalize(value) !== canonicalize(c.value);
        desc = `argument '${c.path}' must not equal ${JSON.stringify(c.value)}`;
        break;
      case 'in':
        ok = Array.isArray(c.value) && c.value.some((x) => canonicalize(x) === canonicalize(value));
        desc = `argument '${c.path}' must be one of ${JSON.stringify(c.value)}`;
        break;
      case 'not_in':
        ok = Array.isArray(c.value) && !c.value.some((x) => canonicalize(x) === canonicalize(value));
        desc = `argument '${c.path}' must not be one of ${JSON.stringify(c.value)}`;
        break;
      case 'matches':
        try {
          ok = typeof value === 'string' && typeof c.value === 'string' && new RegExp(c.value).test(value);
        } catch {
          ok = false;
        }
        desc = `argument '${c.path}' must match pattern ${JSON.stringify(c.value)}`;
        break;
      case 'starts_with':
        ok = typeof value === 'string' && typeof c.value === 'string' && value.startsWith(c.value);
        desc = `argument '${c.path}' must start with ${JSON.stringify(c.value)}`;
        break;
      case 'ends_with':
        ok = typeof value === 'string' && typeof c.value === 'string' && value.endsWith(c.value);
        desc = `argument '${c.path}' must end with ${JSON.stringify(c.value)}`;
        break;
      case 'max_length':
        ok = (typeof value === 'string' || Array.isArray(value)) && typeof c.value === 'number' && value.length <= c.value;
        desc = `argument '${c.path}' must be at most ${c.value} characters long`;
        break;
      case 'lte':
        ok = typeof value === 'number' && typeof c.value === 'number' && value <= c.value;
        desc = `argument '${c.path}' must be <= ${c.value}`;
        break;
      case 'gte':
        ok = typeof value === 'number' && typeof c.value === 'number' && value >= c.value;
        desc = `argument '${c.path}' must be >= ${c.value}`;
        break;
      default:
        ok = false;
        desc = `unsupported constraint operator '${(c as any).op}'`;
    }
    if (!ok) out.push({ rule: 'argument_constraint', severity: 'high', message: `Argument constraint failed: ${desc}` });
  }
  return out;
}

const APPROVAL_ONLY_RULE = 'approval_required';

/** Main authorization decision for one gateway request. */
export async function authorizeGatewayCall(ctx: AppContext, input: AuthorizeInput): Promise<AuthorizeResult> {
  const now = new Date();
  const nowNs = Date.now() * 1_000_000;

  const denyNoReceipt = (reason: string, errorCode: string, decision: 'deny' = 'deny'): AuthorizeResult => ({
    decision,
    reason,
    violations: [],
    errorCode,
  });

  // 1. Identify the agent by credential token.
  const agentToken = String(input.agentToken ?? '');
  if (!agentToken.startsWith('vc_agt_')) return denyNoReceipt('Invalid agent credential', 'invalid_agent');
  const cred = await ctx.db.one<any>(
    `SELECT ac.id AS cred_id, ac.revoked_at AS cred_revoked_at, a.id AS agent_id, a.org_id, a.name AS agent_name, a.status AS agent_status, a.revoked_at AS agent_revoked_at
       FROM agent_credentials ac JOIN agents a ON a.id = ac.agent_id WHERE ac.token_hash = $1`,
    [hashToken(agentToken)],
  );
  if (!cred) return denyNoReceipt('Invalid agent credential', 'invalid_agent');
  void ctx.db.query(`UPDATE agent_credentials SET last_used_at = now() WHERE id = $1`, [cred.cred_id]).catch(() => {});
  void ctx.db.query(`UPDATE agents SET last_seen_at = now() WHERE id = $1`, [cred.agent_id]).catch(() => {});

  // 2. Verify the Task Capsule structure and signature.
  let payload: CapsulePayload;
  let signature: string;
  try {
    const decoded = decodeToken<CapsulePayload>(String(input.capsuleToken ?? ''));
    payload = decoded.payload;
    signature = decoded.signature;
    if (!payload || typeof payload !== 'object' || !payload.capsuleId || !payload.orgId) throw new Error('Missing capsule fields');
  } catch {
    return denyNoReceipt('Malformed Task Capsule token', 'invalid_capsule');
  }
  if (payload.orgId !== cred.org_id) return denyNoReceipt('Task Capsule does not belong to the agent organisation', 'cross_tenant');
  const capsule = await ctx.db.one<any>(`SELECT * FROM task_capsules WHERE id = $1 AND org_id = $2`, [payload.capsuleId, cred.org_id]);
  if (!capsule) return denyNoReceipt('Task Capsule not found', 'invalid_capsule');
  if (capsule.agent_id !== cred.agent_id) return denyNoReceipt('Task Capsule is assigned to a different agent', 'capsule_agent_mismatch');
  if (sha256Hex(canonicalize(payload)) !== capsule.payload_hash) return denyNoReceipt('Task Capsule payload does not match its signed hash', 'capsule_tampered');
  if (!verifyCanonical(payload, signature, capsule.signing_public_key)) return denyNoReceipt('Task Capsule signature is invalid', 'invalid_signature');
  if (capsule.token !== String(input.capsuleToken)) return denyNoReceipt('Task Capsule token does not match the issued record', 'invalid_signature');

  const base = {
    orgId: cred.org_id,
    agentId: cred.agent_id,
    capsuleId: capsule.id,
    serverId: String(input.serverId ?? ''),
  };
  const policyHash = String(capsule.policy_hash ?? '');
  const denyReceipt = async (reason: string, category: string, errorCode?: string, extra?: Partial<{ violations: PolicyViolation[] }>): Promise<AuthorizeResult> => {
    const receipt = await createReceipt(ctx, {
      orgId: cred.org_id,
      agentId: cred.agent_id,
      capsuleId: capsule.id,
      serverId: base.serverId || 'unknown',
      toolName: String(input.toolName ?? input.method),
      operationCategory: category as any,
      decision: 'deny',
      reason,
      policyHash,
      nonce: String(input.requestId ?? randomHex(8)),
      argumentsHash: input.arguments ? sha256Hex(canonicalize(input.arguments)) : '',
      requestId: input.requestId ?? null,
    });
    return { decision: 'deny', reason, violations: extra?.violations ?? [], receiptId: receipt.receiptId, errorCode };
  };

  // 3. Agent status, credential status, capsule status, expiry and revocation.
  if (cred.cred_revoked_at || cred.agent_revoked_at || cred.agent_status !== 'active') {
    return denyReceipt('Agent or agent credential has been revoked', 'other', 'agent_revoked');
  }
  if (capsule.status === 'revoked') {
    return denyReceipt('Task Capsule has been revoked', 'other', 'capsule_revoked');
  }
  const expiresAt = new Date(capsule.expires_at);
  if (expiresAt.getTime() <= now.getTime()) {
    if (capsule.status === 'active') await ctx.db.query(`UPDATE task_capsules SET status = 'expired' WHERE id = $1 AND status = 'active'`, [capsule.id]);
    return denyReceipt('Task Capsule has expired', 'other', 'capsule_expired');
  }
  if (capsule.status === 'exhausted' || Number(capsule.used_executions) >= Number(capsule.max_executions)) {
    if (capsule.status === 'active') await ctx.db.query(`UPDATE task_capsules SET status = 'exhausted' WHERE id = $1 AND status = 'active'`, [capsule.id]);
    return denyReceipt('Task Capsule execution budget is exhausted', 'other', 'budget_exhausted');
  }

  const allowedOperations = (payload.allowedOperations ?? []).map((op) => ({
    serverId: op.serverId,
    toolName: op.toolName,
    requiresApproval: Boolean(op.requiresApproval),
  }));

  // 4. Context verification (used for initialize and tools/list).
  if (input.method === 'context') {
    return {
      decision: 'context',
      reason: 'Context verified',
      violations: [],
      context: {
        capsuleId: capsule.id,
        agentId: cred.agent_id,
        orgId: cred.org_id,
        expiresAt: expiresAt.toISOString(),
        policyHash,
        allowedOperations: allowedOperations.map((o) => ({ serverId: o.serverId, toolName: o.toolName })),
      },
    };
  }

  // 5. Validate the request basics.
  const toolName = String(input.toolName ?? '');
  if (!toolName) return denyReceipt('Tool name is required', 'other', 'bad_request');
  const requestId = typeof input.requestId === 'string' ? input.requestId.trim() : '';
  if (!requestId || requestId.length < 8 || requestId.length > 200) {
    return denyReceipt('A valid x-vericordon-request-id header is required for replay protection', 'other', 'missing_request_id');
  }
  const args = input.arguments && typeof input.arguments === 'object' && !Array.isArray(input.arguments) ? input.arguments : {};

  const server = await ctx.db.one<any>(`SELECT id, name, transport FROM mcp_servers WHERE id = $1 AND org_id = $2`, [base.serverId, cred.org_id]);
  if (!server) return denyReceipt('Unknown MCP server for this organisation', 'other', 'unknown_server');

  // Rate limit per capsule.
  const rate = ctx.limiters.gateway.check(`capsule:${capsule.id}`);
  if (!rate.allowed) {
    return denyReceipt('Rate limit exceeded for this Task Capsule', 'other', 'rate_limited');
  }

  // 6. Replay prevention: request ids are single-use per agent.
  try {
    await ctx.db.query(`INSERT INTO gateway_nonces (agent_id, request_id, org_id, capsule_id) VALUES ($1,$2,$3,$4)`, [
      cred.agent_id,
      requestId,
      cred.org_id,
      capsule.id,
    ]);
  } catch {
    return denyReceipt('Replayed request detected (request id was already used)', 'other', 'replay_detected');
  }

  const operationHash = sha256Hex(
    canonicalize({ agentId: cred.agent_id, capsuleId: capsule.id, serverId: base.serverId, toolName, arguments: args }),
  );
  const argumentsHash = sha256Hex(canonicalize(args));

  // 7. Tool metadata, schema integrity, category and deterministic detectors.
  const toolRow = await ctx.db.one<any>(`SELECT * FROM mcp_tools WHERE server_id = $1 AND name = $2 AND org_id = $3`, [base.serverId, toolName, cred.org_id]);
  const description = toolRow?.description ?? '';
  const schemaChanged = Boolean(toolRow && toolRow.approved_schema_hash && toolRow.schema_hash && toolRow.approved_schema_hash !== toolRow.schema_hash);
  const category = classifyTool(toolName, description);

  const deniedRow = await ctx.db.one<any>(
    `SELECT COUNT(*)::int AS c FROM execution_receipts WHERE capsule_id = $1 AND decision = 'deny' AND created_at > now() - interval '10 minutes'`,
    [capsule.id],
  );
  const recentDeniedCount = Number(deniedRow?.c ?? 0);
  const findings: Finding[] = runDetectors({
    toolName,
    toolDescription: description,
    serverTransport: server.transport,
    arguments: args,
    recentDeniedCount,
    schemaChanged,
    approvedSchemaHash: toolRow?.approved_schema_hash ?? null,
    currentSchemaHash: toolRow?.schema_hash ?? null,
  });
  if (!toolRow) {
    // Tool was never discovered: treat as untrusted. Policy will deny if not in the capsule.
  }

  // 8. Resource scope and argument constraints from the capsule permission.
  const permission: CapsulePermission | undefined = (payload.allowedOperations ?? []).find(
    (op) => op.serverId === base.serverId && op.toolName === toolName,
  );
  const scopeViolations: PolicyViolation[] = [];
  if (permission) {
    if (permission.resourceRules) scopeViolations.push(...checkResourceRules(permission.resourceRules, args));
    if (Array.isArray(permission.argConstraints)) scopeViolations.push(...checkConstraints(permission.argConstraints, args));
  } else {
    // The Task Capsule is authoritative: a tool that is not explicitly permitted is denied even if a
    // custom policy tries to allow it. Explicitly forbidden tools are denied the same way.
    const explicitlyForbidden = (payload.forbiddenOperations ?? []).some((f) => f.serverId === base.serverId && f.toolName === toolName);
    scopeViolations.push(
      explicitlyForbidden
        ? { rule: 'forbidden_by_capsule', severity: 'high', message: `Tool '${toolName}' is explicitly forbidden by the Task Capsule` }
        : { rule: 'not_in_capsule', severity: 'high', message: `Tool '${toolName}' on server '${base.serverId}' is not permitted by the Task Capsule` },
    );
  }

  // 9. Approval token verification (bound to one operation, single use, expiring).
  let approvalValid = false;
  let approvalRowId: string | null = null;
  if (input.approvalToken) {
    const approval = await ctx.db.one<any>(`SELECT * FROM approvals WHERE approval_token_hash = $1 AND org_id = $2`, [
      hashToken(String(input.approvalToken)),
      cred.org_id,
    ]);
    const approvalOk =
      approval &&
      approval.status === 'approved' &&
      approval.capsule_id === capsule.id &&
      approval.agent_id === cred.agent_id &&
      approval.server_id === base.serverId &&
      approval.tool_name === toolName &&
      approval.operation_hash === operationHash &&
      new Date(approval.expires_at).getTime() > now.getTime();
    if (!approvalOk) {
      return denyReceipt('Approval token is invalid, expired, already used, or bound to a different operation', 'other', 'approval_invalid', {
        violations: [{ rule: 'approval_invalid', severity: 'high', message: 'Approval token is invalid, expired, already used, or bound to a different operation' }],
      });
    }
    approvalValid = true;
    approvalRowId = approval.id;
  }

  // 10. Evaluate the OPA policy bound to the capsule. Fail closed on any error.
  let policyResult;
  try {
    const version = await getPublishedPolicyVersion(ctx, cred.org_id, capsule.policy_version_id);
    if (capsule.policy_hash && version.hash !== capsule.policy_hash) {
      return denyReceipt('Policy version no longer matches the hash bound to the Task Capsule', 'other', 'policy_hash_mismatch');
    }
    const policyInput: PolicyInput = {
      agent: { id: cred.agent_id, status: cred.agent_status },
      capsule: {
        id: capsule.id,
        allowedOperations,
        forbiddenOperations: payload.forbiddenOperations ?? [],
        maxExecutions: Number(capsule.max_executions),
        usedExecutions: Number(capsule.used_executions),
        expiresAt: expiresAt.toISOString(),
        revoked: capsule.status === 'revoked',
      },
      tool: {
        name: toolName,
        serverId: base.serverId,
        category,
        description: description.slice(0, 2000),
        schemaHash: toolRow?.schema_hash ?? '',
      },
      arguments: redactArguments(args) as Record<string, unknown>,
      findings: findings.map((f) => ({ category: f.category, severity: f.severity, title: f.title })),
      approval: { valid: approvalValid, operationHash },
      context: { nowNs, operationHash, requestId },
    };
    policyResult = await evaluatePolicy({
      rego: version.rego,
      input: policyInput,
      opaBin: ctx.config.opaBin,
      opaUrl: ctx.config.opaUrl ?? undefined,
    });
  } catch (e) {
    if (e instanceof PolicyEngineUnavailableError) {
      await insertEvent(ctx, {
        orgId: cred.org_id,
        agentId: cred.agent_id,
        capsuleId: capsule.id,
        serverId: base.serverId,
        toolName,
        findingId: 'vc.policy.engine_unavailable',
        category: 'policy_engine',
        severity: 'high',
        detectionSource: 'policy-engine',
        title: 'Policy engine unavailable - operation denied (fail-closed)',
        description: e.message,
        evidence: { toolName },
        remediation: 'Check the OPA binary or OPA_URL configuration. Do not relax fail-closed enforcement.',
        enforcementResult: 'blocked',
        requestId,
      });
      return denyReceipt('Policy engine unavailable. Operation denied (fail-closed).', category, 'policy_engine_unavailable');
    }
    return denyReceipt(`Policy evaluation error: ${(e as Error).message}. Operation denied (fail-closed).`, category, 'policy_error');
  }

  // 11. Combine deterministic scope violations with the OPA decision.
  const opaViolations = policyResult.violations;
  const allViolations: PolicyViolation[] = [...scopeViolations];
  for (const v of opaViolations) {
    if (!allViolations.some((x) => x.rule === v.rule && x.message === v.message)) allViolations.push(v);
  }
  const nonApprovalViolations = allViolations.filter((v) => v.rule !== APPROVAL_ONLY_RULE);
  let decision: 'allow' | 'deny' | 'approval_required';
  if (allViolations.length === 0 && policyResult.allow) decision = 'allow';
  else if (scopeViolations.length === 0 && nonApprovalViolations.length === 0 && policyResult.requiresApproval && !policyResult.approvalSatisfied) decision = 'approval_required';
  else decision = 'deny';

  const reason =
    decision === 'allow'
      ? policyResult.reason || 'Allowed by Task Capsule and policy'
      : decision === 'approval_required'
        ? 'Human approval is required before this operation can run'
        : scopeViolations.length > 0 && !policyResult.allow
          ? `${nonApprovalViolations[0]?.message ?? 'Denied'}`
          : scopeViolations.length > 0
            ? scopeViolations[0].message
            : policyResult.reason || nonApprovalViolations[0]?.message || 'Denied by policy';

  // 12. Persist deterministic findings as security events.
  const enforcementResult: 'allowed' | 'blocked' | 'approval_required' =
    decision === 'allow' ? 'allowed' : decision === 'approval_required' ? 'approval_required' : 'blocked';
  for (const f of findings) {
    await insertEvent(ctx, {
      orgId: cred.org_id,
      agentId: cred.agent_id,
      capsuleId: capsule.id,
      serverId: base.serverId,
      toolName,
      findingId: f.findingId,
      category: f.category,
      severity: f.severity,
      detectionSource: f.detectionSource,
      title: f.title,
      description: f.description,
      evidence: f.evidence,
      remediation: f.remediation,
      enforcementResult,
      requestId,
    });
  }

  // 13. Deny path.
  if (decision === 'deny') {
    if (findings.length === 0) {
      await insertEvent(ctx, {
        orgId: cred.org_id,
        agentId: cred.agent_id,
        capsuleId: capsule.id,
        serverId: base.serverId,
        toolName,
        findingId: 'vc.policy.denied',
        category: 'policy_violation',
        severity: 'high',
        detectionSource: 'policy-engine',
        title: `Blocked tool call: ${toolName}`,
        description: reason,
        evidence: { toolName, serverId: base.serverId, violations: allViolations, arguments: redactArguments(args) },
        remediation: 'Review the Task Capsule permissions. Issue a new capsule if this operation is genuinely needed.',
        enforcementResult: 'blocked',
        requestId,
      });
    }
    const receipt = await createReceipt(ctx, {
      orgId: cred.org_id,
      agentId: cred.agent_id,
      capsuleId: capsule.id,
      serverId: base.serverId,
      toolName,
      operationCategory: category,
      decision: 'deny',
      reason,
      policyHash,
      nonce: requestId,
      argumentsHash,
      resultHash: resultHashOf({ blocked: true }),
      requestId,
    });
    return { decision: 'deny', reason, violations: allViolations, receiptId: receipt.receiptId };
  }

  // 14. Human approval path.
  if (decision === 'approval_required') {
    let approval = await ctx.db.one<any>(
      `SELECT * FROM approvals WHERE capsule_id = $1 AND operation_hash = $2 AND status = 'pending' AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
      [capsule.id, operationHash],
    );
    if (!approval) {
      const id = 'apr_' + randomHex(10);
      const approvalExpiresAt = new Date(Date.now() + ctx.config.approvalTtlMinutes * 60_000);
      await ctx.db.query(
        `INSERT INTO approvals (id, org_id, capsule_id, agent_id, server_id, tool_name, arguments, arguments_redacted, operation_hash, status, expires_at, request_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11)`,
        [
          id,
          cred.org_id,
          capsule.id,
          cred.agent_id,
          base.serverId,
          toolName,
          JSON.stringify(args),
          JSON.stringify(redactArguments(args)),
          operationHash,
          approvalExpiresAt.toISOString(),
          requestId,
        ],
      );
      approval = { id, expires_at: approvalExpiresAt.toISOString() };
      ctx.hub.broadcast(cred.org_id, {
        type: 'approval.created',
        at: new Date().toISOString(),
        data: { approvalId: id, toolName, agentId: cred.agent_id, capsuleId: capsule.id },
      });
      await insertEvent(ctx, {
        orgId: cred.org_id,
        agentId: cred.agent_id,
        capsuleId: capsule.id,
        serverId: base.serverId,
        toolName,
        findingId: 'vc.approval.requested',
        category: 'approval',
        severity: 'medium',
        detectionSource: 'policy-engine',
        title: `Approval requested for ${toolName}`,
        description: 'The operation is paused until a human approves or rejects it.',
        evidence: { approvalId: id, operationHash, arguments: redactArguments(args) },
        remediation: 'Review the exact operation and arguments in the Approval Center.',
        enforcementResult: 'approval_required',
        requestId,
      });
    }
    const receipt = await createReceipt(ctx, {
      orgId: cred.org_id,
      agentId: cred.agent_id,
      capsuleId: capsule.id,
      serverId: base.serverId,
      toolName,
      operationCategory: category,
      decision: 'approval_required',
      reason,
      policyHash,
      nonce: requestId,
      argumentsHash,
      resultHash: resultHashOf({ pendingApproval: approval.id }),
      requestId,
    });
    return {
      decision: 'approval_required',
      reason,
      violations: allViolations,
      receiptId: receipt.receiptId,
      approvalId: approval.id,
      operationHash,
      approvalExpiresAt: new Date(approval.expires_at).toISOString(),
    };
  }

  // 15. Allow path: atomically consume budget and one-time approval.
  const updated = await ctx.db.one<any>(
    `UPDATE task_capsules
        SET used_executions = used_executions + 1,
            status = CASE WHEN used_executions + 1 >= max_executions THEN 'exhausted' ELSE status END
      WHERE id = $1 AND used_executions < max_executions AND status IN ('active','exhausted')
      RETURNING used_executions, max_executions, status`,
    [capsule.id],
  );
  if (!updated) {
    return denyReceipt('Task Capsule execution budget is exhausted', category, 'budget_exhausted');
  }
  if (approvalRowId) {
    const consumed = await ctx.db.one<any>(`UPDATE approvals SET status = 'consumed', consumed_at = now() WHERE id = $1 AND status = 'approved' RETURNING id`, [approvalRowId]);
    if (!consumed) {
      // Roll back the budget increment: the approval was used by another request.
      await ctx.db.query(`UPDATE task_capsules SET used_executions = GREATEST(used_executions - 1, 0), status = CASE WHEN status = 'exhausted' AND used_executions - 1 < max_executions THEN 'active' ELSE status END WHERE id = $1`, [capsule.id]);
      return denyReceipt('Approval has already been consumed by another request', category, 'approval_replayed');
    }
  }

  const authId = 'gaz_' + randomHex(10);
  const expiresAtAuth = new Date(Date.now() + 2 * 60_000);
  const nonce = requestId;
  await ctx.db.query(
    `INSERT INTO gateway_authorizations (id, org_id, agent_id, capsule_id, server_id, tool_name, operation_category, policy_hash, reason, arguments_hash, nonce, request_id, status, expires_at, approval_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending',$13,$14)`,
    [authId, cred.org_id, cred.agent_id, capsule.id, base.serverId, toolName, category, policyHash, reason, argumentsHash, nonce, requestId, expiresAtAuth.toISOString(), approvalRowId],
  );

  return {
    decision: 'allow',
    reason,
    violations: [],
    authorization: {
      id: authId,
      nonce,
      orgId: cred.org_id,
      agentId: cred.agent_id,
      capsuleId: capsule.id,
      serverId: base.serverId,
      toolName,
      category,
      policyHash,
      reason,
      argumentsHash,
      requestId,
      expiresAt: expiresAtAuth.toISOString(),
    },
  };
}

/** Complete an allowed call: create the signed allow receipt with the execution result hash. */
export async function completeGatewayCall(
  ctx: AppContext,
  input: { authorizationId: string; resultHash?: string; ok?: boolean; error?: string },
): Promise<{ receiptId: string; decision: 'allow'; orgId: string }> {
  const auth = await ctx.db.one<any>(
    `SELECT * FROM gateway_authorizations WHERE id = $1 AND status = 'pending'`,
    [String(input.authorizationId ?? '')],
  );
  if (!auth) throw new Error('Authorization not found or already completed');
  if (new Date(auth.expires_at).getTime() <= Date.now()) {
    await ctx.db.query(`UPDATE gateway_authorizations SET status = 'expired' WHERE id = $1`, [auth.id]);
    throw new Error('Authorization expired before completion');
  }
  const resultHash = input.resultHash ?? resultHashOf({ ok: input.ok ?? true, error: input.error ?? null });
  const receipt = await createReceipt(ctx, {
    orgId: auth.org_id,
    agentId: auth.agent_id,
    capsuleId: auth.capsule_id,
    serverId: auth.server_id,
    toolName: auth.tool_name,
    operationCategory: auth.operation_category,
    decision: 'allow',
    reason: auth.reason,
    policyHash: auth.policy_hash,
    nonce: auth.nonce,
    resultHash,
    argumentsHash: auth.arguments_hash,
    requestId: auth.request_id,
  });
  await ctx.db.query(`UPDATE gateway_authorizations SET status = 'completed', receipt_id = $2 WHERE id = $1`, [auth.id, receipt.receiptId]);
  if (auth.approval_id) {
    await ctx.db.query(`UPDATE approvals SET consumed_receipt_id = $2 WHERE id = $1 AND consumed_receipt_id IS NULL`, [auth.approval_id, receipt.receiptId]);
  }
  return { receiptId: receipt.receiptId, decision: 'allow', orgId: auth.org_id };
}
