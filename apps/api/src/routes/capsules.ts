import { Router } from 'express';
import { canonicalize, randomHex, encodeToken, type ArgumentConstraint, type CapsulePayload, type CapsulePermission, type ResourceRules } from '@vericordon/shared';
import { sha256Hex, signCanonical } from '@vericordon/crypto';
import { toIso } from '@vericordon/db';
import type { AppContext } from '../context';
import { audit, getOrgSigningKey } from '../context';
import { HttpError, asyncHandler, optionalString, parseJsonArray, parsePagination, requireRole, requireString } from '../http';
import { getDefaultPolicyVersion, getPublishedPolicyVersion } from '../services/policies';
import { listOrgTools } from './mcp';

const VALID_OPS = new Set(['eq', 'neq', 'in', 'not_in', 'matches', 'starts_with', 'ends_with', 'exists', 'max_length', 'lte', 'gte']);

function computeStatus(row: any): string {
  if (row.status === 'active' && new Date(row.expires_at).getTime() <= Date.now()) return 'expired';
  return row.status;
}

function mapCapsule(row: any) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: computeStatus(row),
    agentId: row.agent_id,
    agentName: row.agent_name,
    issuedBy: row.issued_by,
    issuedByName: row.issued_by_name,
    maxExecutions: Number(row.max_executions),
    usedExecutions: Number(row.used_executions),
    remainingExecutions: Math.max(0, Number(row.max_executions) - Number(row.used_executions)),
    expiresAt: toIso(row.expires_at),
    createdAt: toIso(row.created_at),
    revokedAt: toIso(row.revoked_at),
    policyVersionId: row.policy_version_id,
    policyHash: row.policy_hash,
    payloadHash: row.payload_hash,
    signature: row.signature,
    issuerKeyId: row.issuer_key_id,
    signingPublicKey: row.signing_public_key,
    blockchainStatus: row.blockchain_status,
    chainTxHash: row.chain_tx_hash,
    chainRef: row.chain_ref,
    permissionCount: row.permission_count !== undefined ? Number(row.permission_count) : undefined,
    approvalRequiredCount: row.approval_required_count !== undefined ? Number(row.approval_required_count) : undefined,
  };
}

async function mapCapsuleDetail(ctx: AppContext, orgId: string, id: string) {
  const row = await ctx.db.one<any>(
    `SELECT c.*, a.name AS agent_name, u.name AS issued_by_name
       FROM task_capsules c LEFT JOIN agents a ON a.id = c.agent_id LEFT JOIN users u ON u.id = c.issued_by
      WHERE c.id = $1 AND c.org_id = $2`,
    [id, orgId],
  );
  if (!row) throw new HttpError(404, 'Task Capsule not found', 'not_found');
  const perms = await ctx.db.query<any>(
    `SELECT p.*, s.name AS server_name, t.approved_schema_hash, t.schema_hash
       FROM capsule_permissions p
       LEFT JOIN mcp_servers s ON s.id = p.server_id
       LEFT JOIN mcp_tools t ON t.server_id = p.server_id AND t.name = p.tool_name AND t.org_id = p.org_id
      WHERE p.capsule_id = $1 AND p.org_id = $2 ORDER BY p.tool_name`,
    [id, orgId],
  );
  const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
  const policyVersion = row.policy_version_id
    ? await ctx.db.one<any>(`SELECT pv.id, pv.version, pv.hash, pv.status AS version_status, p.name AS policy_name, p.id AS policy_id FROM policy_versions pv JOIN policies p ON p.id = pv.policy_id WHERE pv.id = $1`, [row.policy_version_id])
    : null;
  const receipts = await ctx.db.query<any>(
    `SELECT receipt_id, tool_name, decision, reason, timestamp, batch_id FROM execution_receipts WHERE capsule_id = $1 AND org_id = $2 ORDER BY seq DESC LIMIT 10`,
    [id, orgId],
  );
  const chainTxs = await ctx.db.query<any>(`SELECT id, kind, tx_hash, status, block_number, error, created_at, confirmed_at FROM blockchain_transactions WHERE org_id = $1 AND ref_id = $2 ORDER BY created_at DESC LIMIT 5`, [
    orgId,
    id,
  ]);
  return {
    capsule: mapCapsule(row),
    payload,
    permissions: perms.rows.map((p) => ({
      id: p.id,
      serverId: p.server_id,
      serverName: p.server_name,
      toolName: p.tool_name,
      resourceRules: p.resource_rules,
      argConstraints: p.arg_constraints,
      requiresApproval: Boolean(p.requires_approval),
      schemaApproved: p.approved_schema_hash ? p.approved_schema_hash === p.schema_hash : null,
    })),
    forbiddenOperations: parseJsonArray(payload.forbiddenOperations),
    policy: policyVersion
      ? { id: policyVersion.policy_id, name: policyVersion.policy_name, versionId: policyVersion.id, version: policyVersion.version, hash: policyVersion.hash }
      : null,
    recentReceipts: receipts.rows.map((r) => ({
      receiptId: r.receipt_id,
      toolName: r.tool_name,
      decision: r.decision,
      reason: r.reason,
      timestamp: toIso(r.timestamp),
      anchored: Boolean(r.batch_id),
    })),
    chainTransactions: chainTxs.rows.map((t) => ({
      id: t.id,
      kind: t.kind,
      txHash: t.tx_hash,
      status: t.status,
      blockNumber: t.block_number !== null ? Number(t.block_number) : null,
      error: t.error,
      createdAt: toIso(t.created_at),
      confirmedAt: toIso(t.confirmed_at),
    })),
  };
}

export function capsuleRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get(
    '/options',
    asyncHandler(async (req, res) => {
      const agents = await ctx.db.query<any>(`SELECT id, name, status FROM agents WHERE org_id = $1 AND status = 'active' ORDER BY name`, [req.auth!.orgId]);
      const servers = await ctx.db.query<any>(`SELECT id, name, transport, health_status FROM mcp_servers WHERE org_id = $1 ORDER BY name`, [req.auth!.orgId]);
      const policies = await ctx.db.query<any>(
        `SELECT p.id, p.name, p.category, pv.id AS version_id, pv.version, pv.hash
           FROM policies p JOIN policy_versions pv ON pv.id = p.current_version_id
          WHERE p.org_id = $1 AND pv.status = 'published' ORDER BY p.name`,
        [req.auth!.orgId],
      );
      const tools = await listOrgTools(ctx, req.auth!.orgId);
      res.json({
        agents: agents.rows,
        servers: servers.rows.map((s) => ({ id: s.id, name: s.name, transport: s.transport, healthStatus: s.health_status })),
        policies: policies.rows.map((p) => ({ id: p.id, name: p.name, category: p.category, versionId: p.version_id, version: p.version, hash: p.hash })),
        tools,
      });
    }),
  );

  r.get(
    '/',
    asyncHandler(async (req, res) => {
      const { limit, offset, page } = parsePagination(req.query);
      const status = typeof req.query.status === 'string' ? req.query.status : '';
      const agentId = typeof req.query.agentId === 'string' ? req.query.agentId : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const where: string[] = ['c.org_id = $1'];
      const params: unknown[] = [req.auth!.orgId];
      if (status && ['active', 'revoked', 'expired', 'exhausted'].includes(status)) {
        params.push(status);
        if (status === 'active') where.push(`c.status = 'active' AND c.expires_at > now()`);
        else if (status === 'expired') where.push(`(c.status = 'expired' OR (c.status = 'active' AND c.expires_at <= now()))`);
        else where.push(`c.status = $${params.length}`);
      }
      if (agentId) {
        params.push(agentId);
        where.push(`c.agent_id = $${params.length}`);
      }
      if (search) {
        params.push(`%${search}%`);
        where.push(`(c.title ILIKE $${params.length} OR c.id ILIKE $${params.length})`);
      }
      const whereSql = where.join(' AND ');
      const total = await ctx.db.one<any>(`SELECT COUNT(*)::int AS c FROM task_capsules c WHERE ${whereSql}`, params);
      const rows = await ctx.db.query<any>(
        `SELECT c.*, a.name AS agent_name, u.name AS issued_by_name,
                (SELECT COUNT(*)::int FROM capsule_permissions p WHERE p.capsule_id = c.id) AS permission_count,
                (SELECT COUNT(*)::int FROM capsule_permissions p WHERE p.capsule_id = c.id AND p.requires_approval) AS approval_required_count
           FROM task_capsules c LEFT JOIN agents a ON a.id = c.agent_id LEFT JOIN users u ON u.id = c.issued_by
          WHERE ${whereSql} ORDER BY c.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset],
      );
      res.json({ capsules: rows.rows.map(mapCapsule), total: Number(total.c), page, limit });
    }),
  );

  r.post(
    '/',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const orgId = req.auth!.orgId;
      const agentId = requireString(b, 'agentId', 100);
      const title = requireString(b, 'title', 140).trim();
      const description = optionalString(b, 'description', 1000) ?? '';
      const maxExecutions = Number(b.maxExecutions ?? 30);
      const expiresInMinutes = Number(b.expiresInMinutes ?? 30);
      if (!Number.isInteger(maxExecutions) || maxExecutions < 1 || maxExecutions > 100000) throw new HttpError(400, 'maxExecutions must be an integer between 1 and 100000', 'validation_error');
      if (!Number.isFinite(expiresInMinutes) || expiresInMinutes < 1 || expiresInMinutes > 7 * 24 * 60) throw new HttpError(400, 'expiresInMinutes must be between 1 and 10080', 'validation_error');

      const agent = await ctx.db.one<any>(`SELECT * FROM agents WHERE id = $1 AND org_id = $2`, [agentId, orgId]);
      if (!agent) throw new HttpError(404, 'Agent not found', 'not_found');
      if (agent.status !== 'active') throw new HttpError(400, 'Agent is revoked and cannot receive a Task Capsule', 'agent_revoked');

      const rawPerms = Array.isArray(b.permissions) ? b.permissions : [];
      if (rawPerms.length === 0) throw new HttpError(400, 'At least one permitted tool is required', 'validation_error');
      if (rawPerms.length > 200) throw new HttpError(400, 'Too many permissions (max 200)', 'validation_error');

      const servers = new Map<string, any>();
      const serverRows = await ctx.db.query<any>(`SELECT id, name FROM mcp_servers WHERE org_id = $1`, [orgId]);
      for (const s of serverRows.rows) servers.set(s.id, s);
      const tools = await listOrgTools(ctx, orgId);
      const toolMap = new Map<string, any>();
      for (const t of tools) toolMap.set(`${t.serverId}::${t.name}`, t);

      const allowedOperations: CapsulePermission[] = [];
      const seen = new Set<string>();
      for (const p of rawPerms) {
        const serverId = String(p?.serverId ?? '');
        const toolName = String(p?.toolName ?? '');
        if (!servers.has(serverId)) throw new HttpError(400, 'Permission references an unknown MCP server', 'validation_error');
        if (!toolName || toolName.length > 200) throw new HttpError(400, 'Permission tool name is required', 'validation_error');
        const key = `${serverId}::${toolName}`;
        if (seen.has(key)) throw new HttpError(400, `Duplicate permission for tool '${toolName}'`, 'validation_error');
        seen.add(key);
        const toolRow = toolMap.get(key);
        if (!toolRow) throw new HttpError(400, `Tool '${toolName}' is not discovered on that MCP server. Run tool discovery first.`, 'validation_error');
        if (!toolRow.approved) throw new HttpError(400, `Tool '${toolName}' has an unapproved schema change. Review and approve it on the MCP page first.`, 'tool_schema_unapproved');

        let resourceRules: ResourceRules | undefined;
        if (p.resourceRules && typeof p.resourceRules === 'object') {
          const rr: ResourceRules = {};
          for (const field of ['paths', 'repositories', 'hosts', 'databases']) {
            const val = (p.resourceRules as any)[field];
            if (val === undefined || val === null) continue;
            if (!Array.isArray(val) || val.some((x: unknown) => typeof x !== 'string' || x.length > 500)) {
              throw new HttpError(400, `resourceRules.${field} must be an array of strings`, 'validation_error');
            }
            const clean = (val as string[]).map((x) => x.trim()).filter(Boolean);
            if (clean.length > 50) throw new HttpError(400, `resourceRules.${field} has too many entries`, 'validation_error');
            if (clean.length > 0) rr[field] = clean;
          }
          if (Object.keys(rr).length > 0) resourceRules = rr;
        }

        let argConstraints: ArgumentConstraint[] | undefined;
        if (p.argConstraints !== undefined && p.argConstraints !== null) {
          if (!Array.isArray(p.argConstraints) || p.argConstraints.length > 50) throw new HttpError(400, 'argConstraints must be an array (max 50)', 'validation_error');
          const clean: ArgumentConstraint[] = [];
          for (const c of p.argConstraints) {
            if (!c || typeof c !== 'object') throw new HttpError(400, 'Invalid argument constraint', 'validation_error');
            const path = String(c.path ?? '').trim();
            const op = String(c.op ?? '');
            if (!path || path.length > 200 || !/^[A-Za-z0-9_.-]+$/.test(path)) throw new HttpError(400, 'Argument constraint path is invalid', 'validation_error');
            if (!VALID_OPS.has(op)) throw new HttpError(400, `Unsupported constraint operator '${op}'`, 'validation_error');
            if (op === 'matches') {
              try {
                new RegExp(String(c.value));
              } catch {
                throw new HttpError(400, `Invalid regular expression in constraint for '${path}'`, 'validation_error');
              }
            }
            if ((op === 'in' || op === 'not_in') && !Array.isArray(c.value)) throw new HttpError(400, `Constraint operator '${op}' needs an array value`, 'validation_error');
            clean.push({ path, op: op as ArgumentConstraint['op'], value: c.value });
          }
          if (clean.length > 0) argConstraints = clean;
        }
        allowedOperations.push({
          serverId,
          toolName,
          ...(resourceRules ? { resourceRules } : {}),
          ...(argConstraints ? { argConstraints } : {}),
          requiresApproval: Boolean(p.requiresApproval),
        });
      }

      const rawForbidden = Array.isArray(b.forbiddenOperations) ? b.forbiddenOperations : [];
      const forbiddenOperations: { serverId: string; toolName: string }[] = [];
      for (const f of rawForbidden.slice(0, 200)) {
        const serverId = String(f?.serverId ?? '');
        const toolName = String(f?.toolName ?? '');
        if (!serverId || !toolName) continue;
        if (seen.has(`${serverId}::${toolName}`)) throw new HttpError(400, `Tool '${toolName}' cannot be both permitted and forbidden`, 'validation_error');
        forbiddenOperations.push({ serverId, toolName });
      }

      // Bind to a policy version.
      let policyVersion;
      if (b.policyId) {
        const policy = await ctx.db.one<any>(`SELECT current_version_id FROM policies WHERE id = $1 AND org_id = $2`, [String(b.policyId), orgId]);
        if (!policy?.current_version_id) throw new HttpError(404, 'Policy not found or has no published version', 'not_found');
        policyVersion = await getPublishedPolicyVersion(ctx, orgId, policy.current_version_id);
      } else {
        policyVersion = await getDefaultPolicyVersion(ctx, orgId);
      }

      const key = await getOrgSigningKey(ctx, orgId);
      const capsuleId = 'cap_' + randomHex(10);
      const createdAt = new Date();
      const expiresAt = new Date(createdAt.getTime() + expiresInMinutes * 60_000);
      const payload: CapsulePayload = {
        v: 1,
        capsuleId,
        orgId,
        agentId,
        issuedBy: req.auth!.userId ?? 'api_key',
        title,
        description,
        allowedOperations,
        forbiddenOperations,
        maxExecutions,
        createdAt: createdAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
        policyVersionId: policyVersion.id,
        policyHash: policyVersion.hash,
        nonce: randomHex(16),
        issuerKeyId: key.keyId,
      };
      const payloadHash = sha256Hex(canonicalize(payload));
      const signature = signCanonical(payload, key.privateKey);
      const token = encodeToken(payload, signature);

      await ctx.db.query(
        `INSERT INTO task_capsules (id, org_id, agent_id, issued_by, title, description, token, payload, payload_hash, policy_version_id, policy_hash,
           status, max_executions, expires_at, created_at, signature, issuer_key_id, signing_public_key, blockchain_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'active',$12,$13,$14,$15,$16,$17,'pending')`,
        [capsuleId, orgId, agentId, req.auth!.userId, title, description, token, JSON.stringify(payload), payloadHash, policyVersion.id, policyVersion.hash, maxExecutions, expiresAt.toISOString(), createdAt.toISOString(), signature, key.keyId, key.publicKey],
      );
      for (const op of allowedOperations) {
        await ctx.db.query(
          `INSERT INTO capsule_permissions (id, org_id, capsule_id, server_id, tool_name, resource_rules, arg_constraints, requires_approval) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          ['cpm_' + randomHex(8), orgId, capsuleId, op.serverId, op.toolName, JSON.stringify(op.resourceRules ?? {}), JSON.stringify(op.argConstraints ?? []), Boolean(op.requiresApproval)],
        );
      }
      await audit(ctx, { orgId, actorType: 'user', actorId: req.auth!.userId, action: 'capsule.create', targetType: 'task_capsule', targetId: capsuleId, metadata: { title, agentId, maxExecutions, expiresAt: expiresAt.toISOString() } });

      // Register the authorization hash on-chain asynchronously. Enforcement never waits for the chain.
      void ctx.chain
        .registerCapsule(orgId, capsuleId, payloadHash, policyVersion.hash, key.keyId, expiresAt.toISOString())
        .catch((e) => console.error('[chain] register failed', e?.message));

      ctx.hub.broadcast(orgId, { type: 'capsule.updated', at: new Date().toISOString(), data: { capsuleId, status: 'active' } });
      const detail = await mapCapsuleDetail(ctx, orgId, capsuleId);
      res.status(201).json({ ...detail, token });
    }),
  );

  r.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const detail = await mapCapsuleDetail(ctx, req.auth!.orgId, String(req.params.id));
      res.json(detail);
    }),
  );

  r.get(
    '/:id/token',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const row = await ctx.db.one<any>(`SELECT id, token, status, expires_at FROM task_capsules WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!row) throw new HttpError(404, 'Task Capsule not found', 'not_found');
      if (computeStatus(row) !== 'active') throw new HttpError(409, `Task Capsule is ${computeStatus(row)} and has no active token`, 'capsule_inactive');
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'capsule.token.read', targetType: 'task_capsule', targetId: row.id });
      res.json({ token: row.token, capsuleId: row.id });
    }),
  );

  r.post(
    '/:id/revoke',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const row = await ctx.db.one<any>(`SELECT * FROM task_capsules WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!row) throw new HttpError(404, 'Task Capsule not found', 'not_found');
      if (row.status === 'revoked') {
        res.json({ ok: true, alreadyRevoked: true });
        return;
      }
      await ctx.db.query(`UPDATE task_capsules SET status = 'revoked', revoked_at = now(), revoked_by = $2 WHERE id = $1`, [row.id, req.auth!.userId]);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'capsule.revoke', targetType: 'task_capsule', targetId: row.id });
      ctx.hub.broadcast(req.auth!.orgId, { type: 'capsule.updated', at: new Date().toISOString(), data: { capsuleId: row.id, status: 'revoked' } });
      // Revoke pending approvals for this capsule.
      await ctx.db.query(`UPDATE approvals SET status = 'expired' WHERE capsule_id = $1 AND status = 'pending'`, [row.id]);
      let chainTxHash: string | null = null;
      try {
        const chainRes = await ctx.chain.revokeCapsule(req.auth!.orgId, row.id, 'revoked by user');
        chainTxHash = chainRes.txHash;
      } catch (e) {
        console.error('[chain] revoke failed', (e as Error).message);
      }
      res.json({ ok: true, chainTxHash });
    }),
  );

  // Retry on-chain registration for a capsule whose commitment failed or is pending.
  r.post(
    '/:id/retry-chain',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const row = await ctx.db.one<any>(`SELECT * FROM task_capsules WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!row) throw new HttpError(404, 'Task Capsule not found', 'not_found');
      if (row.blockchain_status === 'confirmed') {
        res.json({ ok: true, alreadyConfirmed: true });
        return;
      }
      const result = row.status === 'revoked'
        ? await ctx.chain.revokeCapsule(req.auth!.orgId, row.id, 'revoked by user')
        : await ctx.chain.registerCapsule(req.auth!.orgId, row.id, row.payload_hash, row.policy_hash, row.issuer_key_id, toIso(row.expires_at) ?? '');
      res.json({ ok: result.status === 'confirmed' || result.status === 'submitted', result });
    }),
  );

  return r;
}
