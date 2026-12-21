import { Router } from 'express';
import { toIso } from '@vericordon/db';
import type { AppContext } from '../context';
import { asyncHandler, parsePagination } from '../http';

export function auditRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get(
    '/',
    asyncHandler(async (req, res) => {
      const { limit, offset, page } = parsePagination(req.query);
      const where: string[] = ['l.org_id = $1'];
      const params: unknown[] = [req.auth!.orgId];
      if (typeof req.query.action === 'string' && req.query.action) {
        params.push(`%${req.query.action}%`);
        where.push(`l.action ILIKE $${params.length}`);
      }
      if (typeof req.query.search === 'string' && req.query.search.trim()) {
        params.push(`%${req.query.search.trim()}%`);
        where.push(`(l.action ILIKE $${params.length} OR l.target_id ILIKE $${params.length} OR l.actor_id ILIKE $${params.length})`);
      }
      const whereSql = where.join(' AND ');
      const total = await ctx.db.one<any>(`SELECT COUNT(*)::int AS c FROM audit_logs l WHERE ${whereSql}`, params);
      const rows = await ctx.db.query<any>(
        `SELECT l.*, u.name AS actor_name, u.email AS actor_email FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_id
          WHERE ${whereSql} ORDER BY l.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset],
      );
      res.json({
        logs: rows.rows.map((l) => ({
          id: l.id,
          actorType: l.actor_type,
          actorId: l.actor_id,
          actorName: l.actor_name,
          actorEmail: l.actor_email,
          action: l.action,
          targetType: l.target_type,
          targetId: l.target_id,
          metadata: typeof l.metadata === 'string' ? JSON.parse(l.metadata) : l.metadata,
          createdAt: toIso(l.created_at),
        })),
        total: Number(total.c),
        page,
        limit,
      });
    }),
  );

  return r;
}
