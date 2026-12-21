import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { AGENT_TOKEN_PREFIX, truncate } from '@vericordon/shared';
import { hashToken } from '@vericordon/crypto';
import type { AppContext } from '../context';
import { audit } from '../context';
import { HttpError, asyncHandler, optionalString, parseJsonObject, parsePagination, requireRole, requireString } from '../http';

export function agentRoutes(ctx: AppContext): Router {
  const r = Router();

  const mapAgent = (a: any) => ({
    id: a.id,
    name: a.name,
    description: a.description,
    status: a.status,
    createdAt: a.created_at,
    revokedAt: a.revoked_at,
    lastSeenAt: a.last_seen_at,
    activeCapsules: a.active_capsules !== undefined ? Number(a.active_capsules) : undefined,
    credentialCount: a.credential_count !== undefined ? Number(a.credential_count) : undefined,
  });

  r.get(
    '/',
    asyncHandler(async (req, res) => {
      const rows = await ctx.db.query<any>(
        `SELECT a.*,
                (SELECT COUNT(*)::int FROM task_capsules c WHERE c.agent_id = a.id AND c.status = 'active' AND c.expires_at > now()) AS active_capsules,
                (SELECT COUNT(*)::int FROM agent_credentials ac WHERE ac.agent_id = a.id AND ac.revoked_at IS NULL) AS credential_count
           FROM agents a WHERE a.org_id = $1 ORDER BY a.created_at DESC`,
        [req.auth!.orgId],
      );
      res.json({ agents: rows.rows.map(mapAgent) });
    }),
  );

  r.post(
    '/',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const name = requireString(body, 'name', 80).trim();
      const description = optionalString(body, 'description', 500) ?? '';
      if (!/^[A-Za-z0-9][A-Za-z0-9 ._:-]{1,79}$/.test(name)) {
        throw new HttpError(400, 'Agent name must be 2-80 characters: letters, numbers, spaces, . _ : -', 'validation_error');
      }
      const dup = await ctx.db.one(`SELECT 1 FROM agents WHERE org_id = $1 AND name = $2`, [req.auth!.orgId, name]);
      if (dup) throw new HttpError(409, 'An agent with this name already exists', 'duplicate');
      const id = 'agt_' + randomBytes(8).toString('hex');
      await ctx.db.query(`INSERT INTO agents (id, org_id, name, description, created_by) VALUES ($1,$2,$3,$4,$5)`, [id, req.auth!.orgId, name, description, req.auth!.userId]);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'agent.register', targetType: 'agent', targetId: id, metadata: { name } });
      const row = await ctx.db.one<any>(`SELECT * FROM agents WHERE id = $1`, [id]);
      res.status(201).json({ agent: mapAgent(row) });
    }),
  );

  r.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const a = await ctx.db.one<any>(`SELECT * FROM agents WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!a) throw new HttpError(404, 'Agent not found', 'not_found');
      const creds = await ctx.db.query<any>(`SELECT id, label, created_at, last_used_at, revoked_at FROM agent_credentials WHERE agent_id = $1 ORDER BY created_at DESC`, [a.id]);
      const capsules = await ctx.db.query<any>(
        `SELECT id, title, status, max_executions, used_executions, expires_at, created_at FROM task_capsules WHERE agent_id = $1 AND org_id = $2 ORDER BY created_at DESC LIMIT 50`,
        [a.id, req.auth!.orgId],
      );
      res.json({
        agent: mapAgent(a),
        credentials: creds.rows.map((c) => ({ id: c.id, label: c.label, createdAt: c.created_at, lastUsedAt: c.last_used_at, revokedAt: c.revoked_at })),
        capsules: capsules.rows.map((c) => ({
          id: c.id,
          title: c.title,
          status: c.status,
          maxExecutions: c.max_executions,
          usedExecutions: c.used_executions,
          expiresAt: c.expires_at,
          createdAt: c.created_at,
        })),
      });
    }),
  );

  r.patch(
    '/:id',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const a = await ctx.db.one<any>(`SELECT * FROM agents WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!a) throw new HttpError(404, 'Agent not found', 'not_found');
      const description = optionalString(req.body ?? {}, 'description', 500);
      if (description !== undefined) await ctx.db.query(`UPDATE agents SET description = $2 WHERE id = $1`, [a.id, description]);
      const row = await ctx.db.one<any>(`SELECT * FROM agents WHERE id = $1`, [a.id]);
      res.json({ agent: mapAgent(row) });
    }),
  );

  r.get(
    '/:id/credentials',
    asyncHandler(async (req, res) => {
      const a = await ctx.db.one<any>(`SELECT id FROM agents WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!a) throw new HttpError(404, 'Agent not found', 'not_found');
      const rows = await ctx.db.query<any>(`SELECT id, label, created_at, last_used_at, revoked_at FROM agent_credentials WHERE agent_id = $1 ORDER BY created_at DESC`, [a.id]);
      res.json({ credentials: rows.rows.map((c) => ({ id: c.id, label: c.label, createdAt: c.created_at, lastUsedAt: c.last_used_at, revokedAt: c.revoked_at })) });
    }),
  );

  r.post(
    '/:id/credentials',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const a = await ctx.db.one<any>(`SELECT * FROM agents WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!a) throw new HttpError(404, 'Agent not found', 'not_found');
      if (a.status !== 'active') throw new HttpError(400, 'Cannot create credentials for a revoked agent', 'agent_revoked');
      const label = optionalString(req.body ?? {}, 'label', 80) ?? 'default';
      const token = AGENT_TOKEN_PREFIX + randomBytes(24).toString('base64url');
      const id = 'acr_' + randomBytes(8).toString('hex');
      await ctx.db.query(`INSERT INTO agent_credentials (id, org_id, agent_id, token_hash, label, created_by) VALUES ($1,$2,$3,$4,$5,$6)`, [
        id,
        req.auth!.orgId,
        a.id,
        hashToken(token),
        label,
        req.auth!.userId,
      ]);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'agent.credential.create', targetType: 'agent', targetId: a.id });
      res.status(201).json({
        credential: { id, agentId: a.id, label, tokenMasked: truncate(token, 10) + '…', createdAt: new Date().toISOString() },
        token,
        warning: 'Store this agent token now. It is shown once and cannot be recovered.',
      });
    }),
  );

  r.delete(
    '/:id/credentials/:credId',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const cred = await ctx.db.one<any>(`SELECT * FROM agent_credentials WHERE id = $1 AND agent_id = $2 AND org_id = $3`, [
        req.params.credId,
        req.params.id,
        req.auth!.orgId,
      ]);
      if (!cred) throw new HttpError(404, 'Credential not found', 'not_found');
      await ctx.db.query(`UPDATE agent_credentials SET revoked_at = now() WHERE id = $1`, [cred.id]);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'agent.credential.revoke', targetType: 'agent', targetId: cred.agent_id });
      res.json({ ok: true });
    }),
  );

  r.post(
    '/:id/revoke',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const a = await ctx.db.one<any>(`SELECT * FROM agents WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!a) throw new HttpError(404, 'Agent not found', 'not_found');
      await ctx.db.query(`UPDATE agents SET status = 'revoked', revoked_at = now() WHERE id = $1`, [a.id]);
      await ctx.db.query(`UPDATE agent_credentials SET revoked_at = now() WHERE agent_id = $1 AND revoked_at IS NULL`, [a.id]);
      // Revoke active capsules for this agent locally (on-chain revocation is recorded separately).
      const capsules = await ctx.db.query<any>(`SELECT id FROM task_capsules WHERE agent_id = $1 AND status = 'active'`, [a.id]);
      for (const c of capsules.rows) {
        await ctx.db.query(`UPDATE task_capsules SET status = 'revoked', revoked_at = now(), revoked_by = $2 WHERE id = $1`, [c.id, req.auth!.userId]);
        void ctx.chain.revokeCapsule(req.auth!.orgId, c.id, 'agent revoked');
      }
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'agent.revoke', targetType: 'agent', targetId: a.id });
      ctx.hub.broadcast(req.auth!.orgId, { type: 'agent.updated', at: new Date().toISOString(), data: { agentId: a.id, status: 'revoked' } });
      res.json({ ok: true });
    }),
  );

  r.get(
    '/:id/activity',
    asyncHandler(async (req, res) => {
      const a = await ctx.db.one<any>(`SELECT id FROM agents WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!a) throw new HttpError(404, 'Agent not found', 'not_found');
      const { limit, offset } = parsePagination(req.query);
      const receipts = await ctx.db.query<any>(
        `SELECT receipt_id, capsule_id, server_id, tool_name, operation_category, decision, reason, timestamp, result_hash FROM execution_receipts
          WHERE agent_id = $1 AND org_id = $2 ORDER BY seq DESC LIMIT $3 OFFSET $4`,
        [a.id, req.auth!.orgId, limit, offset],
      );
      const events = await ctx.db.query<any>(
        `SELECT id, finding_id, category, severity, title, tool_name, enforcement_result, created_at FROM security_events
          WHERE agent_id = $1 AND org_id = $2 ORDER BY created_at DESC LIMIT $3`,
        [a.id, req.auth!.orgId, limit],
      );
      const stats = await ctx.db.one<any>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE decision = 'allow')::int AS allowed,
                COUNT(*) FILTER (WHERE decision = 'deny')::int AS denied,
                COUNT(*) FILTER (WHERE decision = 'approval_required')::int AS approval_required
           FROM execution_receipts WHERE agent_id = $1 AND org_id = $2`,
        [a.id, req.auth!.orgId],
      );
      res.json({ receipts: receipts.rows, events: events.rows, stats });
    }),
  );

  return r;
}
