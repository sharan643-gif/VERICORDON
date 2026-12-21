import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { API_KEY_PREFIX } from '@vericordon/shared';
import { hashToken } from '@vericordon/crypto';
import { toIso } from '@vericordon/db';
import type { AppContext } from '../context';
import { audit } from '../context';
import { HttpError, asyncHandler, parseJsonArray, requireRole, requireString } from '../http';

export function apiKeyRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get(
    '/',
    asyncHandler(async (req, res) => {
      const rows = await ctx.db.query<any>(`SELECT * FROM api_keys WHERE org_id = $1 ORDER BY created_at DESC`, [req.auth!.orgId]);
      res.json({
        apiKeys: rows.rows.map((k) => ({
          id: k.id,
          name: k.name,
          prefix: k.prefix,
          scopes: parseJsonArray(k.scopes),
          createdAt: toIso(k.created_at),
          lastUsedAt: toIso(k.last_used_at),
          revokedAt: toIso(k.revoked_at),
        })),
      });
    }),
  );

  r.post(
    '/',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const name = requireString(b, 'name', 80).trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,79}$/.test(name)) throw new HttpError(400, 'Key name must be 2-80 characters', 'validation_error');
      const rawScopes = Array.isArray(b.scopes) ? b.scopes : ['read'];
      const scopes = [...new Set(rawScopes.filter((s: unknown) => s === 'read' || s === 'write' || s === 'admin'))];
      if (scopes.length === 0) throw new HttpError(400, 'At least one scope (read or write) is required', 'validation_error');
      const token = API_KEY_PREFIX + randomBytes(24).toString('base64url');
      const id = 'key_' + randomBytes(8).toString('hex');
      await ctx.db.query(`INSERT INTO api_keys (id, org_id, name, prefix, key_hash, scopes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
        id,
        req.auth!.orgId,
        name,
        token.slice(0, 12),
        hashToken(token),
        JSON.stringify(scopes),
        req.auth!.userId,
      ]);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'api_key.create', targetType: 'api_key', targetId: id, metadata: { name, scopes } });
      res.status(201).json({
        apiKey: { id, name, prefix: token.slice(0, 12), scopes, createdAt: new Date().toISOString() },
        key: token,
        warning: 'Store this API key now. It is shown once and cannot be recovered.',
      });
    }),
  );

  r.delete(
    '/:id',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const key = await ctx.db.one<any>(`SELECT * FROM api_keys WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!key) throw new HttpError(404, 'API key not found', 'not_found');
      await ctx.db.query(`UPDATE api_keys SET revoked_at = now() WHERE id = $1`, [key.id]);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'api_key.revoke', targetType: 'api_key', targetId: key.id });
      res.json({ ok: true });
    }),
  );

  return r;
}
