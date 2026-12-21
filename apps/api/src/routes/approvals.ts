import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { toIso } from '@vericordon/db';
import { hashToken, signCanonical } from '@vericordon/crypto';
import type { AppContext } from '../context';
import { audit, getOrgSigningKey } from '../context';
import { HttpError, asyncHandler, optionalString, parsePagination, requireRole } from '../http';

function mapApproval(a: any) {
  return {
    id: a.id,
    capsuleId: a.capsule_id,
    capsuleTitle: a.capsule_title,
    agentId: a.agent_id,
    agentName: a.agent_name,
    serverId: a.server_id,
    serverName: a.server_name,
    toolName: a.tool_name,
    arguments: typeof a.arguments === 'string' ? JSON.parse(a.arguments) : a.arguments,
    argumentsRedacted: typeof a.arguments_redacted === 'string' ? JSON.parse(a.arguments_redacted) : a.arguments_redacted,
    operationHash: a.operation_hash,
    status: a.status,
    expiresAt: toIso(a.expires_at),
    createdAt: toIso(a.created_at),
    decidedAt: toIso(a.decided_at),
    decidedBy: a.decided_by,
    decidedByName: a.decided_by_name,
    decisionNote: a.decision_note,
    approvalSignature: a.approval_signature,
    approvalKeyId: a.approval_key_id,
    consumedAt: toIso(a.consumed_at),
    consumedReceiptId: a.consumed_receipt_id,
    requestId: a.request_id,
  };
}

async function expireStale(ctx: AppContext, orgId: string): Promise<void> {
  await ctx.db.query(`UPDATE approvals SET status = 'expired' WHERE org_id = $1 AND status = 'pending' AND expires_at <= now()`, [orgId]);
}

export function approvalRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get(
    '/',
    asyncHandler(async (req, res) => {
      await expireStale(ctx, req.auth!.orgId);
      const { limit, offset, page } = parsePagination(req.query);
      const status = typeof req.query.status === 'string' ? req.query.status : 'pending';
      const params: unknown[] = [req.auth!.orgId];
      let statusSql = '';
      if (['pending', 'approved', 'rejected', 'expired', 'consumed'].includes(status)) {
        params.push(status);
        statusSql = ` AND a.status = $${params.length}`;
      }
      const total = await ctx.db.one<any>(`SELECT COUNT(*)::int AS c FROM approvals a WHERE a.org_id = $1${statusSql}`, params);
      const rows = await ctx.db.query<any>(
        `SELECT a.*, c.title AS capsule_title, ag.name AS agent_name, s.name AS server_name, u.name AS decided_by_name
           FROM approvals a
           LEFT JOIN task_capsules c ON c.id = a.capsule_id
           LEFT JOIN agents ag ON ag.id = a.agent_id
           LEFT JOIN mcp_servers s ON s.id = a.server_id
           LEFT JOIN users u ON u.id = a.decided_by
          WHERE a.org_id = $1${statusSql}
          ORDER BY a.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset],
      );
      const pendingCount = await ctx.db.one<any>(`SELECT COUNT(*)::int AS c FROM approvals WHERE org_id = $1 AND status = 'pending' AND expires_at > now()`, [req.auth!.orgId]);
      res.json({ approvals: rows.rows.map(mapApproval), total: Number(total.c), page, limit, pendingCount: Number(pendingCount.c) });
    }),
  );

  r.get(
    '/:id',
    asyncHandler(async (req, res) => {
      await expireStale(ctx, req.auth!.orgId);
      const a = await ctx.db.one<any>(
        `SELECT a.*, c.title AS capsule_title, ag.name AS agent_name, s.name AS server_name, u.name AS decided_by_name
           FROM approvals a
           LEFT JOIN task_capsules c ON c.id = a.capsule_id
           LEFT JOIN agents ag ON ag.id = a.agent_id
           LEFT JOIN mcp_servers s ON s.id = a.server_id
           LEFT JOIN users u ON u.id = a.decided_by
          WHERE a.id = $1 AND a.org_id = $2`,
        [req.params.id, req.auth!.orgId],
      );
      if (!a) throw new HttpError(404, 'Approval request not found', 'not_found');
      const payload = await ctx.db.one<any>(`SELECT payload FROM task_capsules WHERE id = $1 AND org_id = $2`, [a.capsule_id, req.auth!.orgId]);
      res.json({
        approval: mapApproval(a),
        capsule: payload ? { id: a.capsule_id, expiresAt: null } : null,
        operation: { toolName: a.tool_name, serverId: a.server_id, arguments: mapApproval(a).arguments, operationHash: a.operation_hash },
      });
    }),
  );

  r.post(
    '/:id/approve',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      await expireStale(ctx, req.auth!.orgId);
      const note = optionalString(req.body ?? {}, 'note', 500) ?? '';
      const a = await ctx.db.one<any>(`SELECT * FROM approvals WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!a) throw new HttpError(404, 'Approval request not found', 'not_found');
      if (a.status !== 'pending') throw new HttpError(409, `Approval request is already ${a.status}`, 'not_pending');
      if (new Date(a.expires_at).getTime() <= Date.now()) {
        await ctx.db.query(`UPDATE approvals SET status = 'expired' WHERE id = $1`, [a.id]);
        throw new HttpError(409, 'Approval request has expired', 'expired');
      }
      const capsule = await ctx.db.one<any>(`SELECT status, expires_at FROM task_capsules WHERE id = $1 AND org_id = $2`, [a.capsule_id, req.auth!.orgId]);
      if (!capsule || capsule.status !== 'active' || new Date(capsule.expires_at).getTime() <= Date.now()) {
        throw new HttpError(409, 'The Task Capsule for this request is no longer active', 'capsule_inactive');
      }

      const token = 'vc_apr_' + randomBytes(24).toString('base64url');
      const key = await getOrgSigningKey(ctx, req.auth!.orgId);
      const binding = {
        approvalId: a.id,
        operationHash: a.operation_hash,
        capsuleId: a.capsule_id,
        agentId: a.agent_id,
        serverId: a.server_id,
        toolName: a.tool_name,
        approverId: req.auth!.userId,
        expiresAt: toIso(a.expires_at),
      };
      const signature = signCanonical(binding, key.privateKey);
      const updated = await ctx.db.one<any>(
        `UPDATE approvals SET status = 'approved', decided_at = now(), decided_by = $2, decision_note = $3,
                approval_token_hash = $4, approval_signature = $5, approval_key_id = $6
          WHERE id = $1 AND status = 'pending' RETURNING id`,
        [a.id, req.auth!.userId, note, hashToken(token), signature, key.keyId],
      );
      if (!updated) throw new HttpError(409, 'Approval request was already decided', 'race');
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'approval.approve', targetType: 'approval', targetId: a.id, metadata: { toolName: a.tool_name, operationHash: a.operation_hash } });
      ctx.hub.broadcast(req.auth!.orgId, { type: 'approval.decided', at: new Date().toISOString(), data: { approvalId: a.id, status: 'approved' } });
      res.json({
        approvalId: a.id,
        status: 'approved',
        approvalToken: token,
        expiresAt: toIso(a.expires_at),
        operationHash: a.operation_hash,
        signature,
        approvalKeyId: key.keyId,
        note: 'This token is bound to one exact operation, can be used once, and expires. Pass it to the gateway as x-vericordon-approval.',
      });
    }),
  );

  r.post(
    '/:id/reject',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      await expireStale(ctx, req.auth!.orgId);
      const note = optionalString(req.body ?? {}, 'note', 500) ?? '';
      const a = await ctx.db.one<any>(`SELECT * FROM approvals WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!a) throw new HttpError(404, 'Approval request not found', 'not_found');
      if (a.status !== 'pending') throw new HttpError(409, `Approval request is already ${a.status}`, 'not_pending');
      const updated = await ctx.db.one<any>(
        `UPDATE approvals SET status = 'rejected', decided_at = now(), decided_by = $2, decision_note = $3 WHERE id = $1 AND status = 'pending' RETURNING id`,
        [a.id, req.auth!.userId, note],
      );
      if (!updated) throw new HttpError(409, 'Approval request was already decided', 'race');
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'approval.reject', targetType: 'approval', targetId: a.id, metadata: { toolName: a.tool_name } });
      ctx.hub.broadcast(req.auth!.orgId, { type: 'approval.decided', at: new Date().toISOString(), data: { approvalId: a.id, status: 'rejected' } });
      res.json({ approvalId: a.id, status: 'rejected' });
    }),
  );

  return r;
}
