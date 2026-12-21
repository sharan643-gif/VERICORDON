import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { SupabaseAuthError } from '@vericordon/db';
import type { AppContext } from '../context';
import { audit, createAuthUser } from '../context';
import { HttpError, asyncHandler, optionalString, requireRole, requireString } from '../http';
import { ensureDefaultPolicy } from '../services/policies';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function orgRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get(
    '/',
    asyncHandler(async (req, res) => {
      const org = await ctx.db.one<any>(`SELECT id, name, slug, signing_key_id, signing_public_key, created_at FROM organizations WHERE id = $1`, [req.auth!.orgId]);
      if (!org) throw new HttpError(404, 'Organisation not found', 'not_found');
      res.json({
        id: org.id,
        name: org.name,
        slug: org.slug,
        signingKeyId: org.signing_key_id,
        signingPublicKey: org.signing_public_key,
        createdAt: org.created_at,
      });
    }),
  );

  r.patch(
    '/',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const name = optionalString(req.body ?? {}, 'name', 120);
      if (!name || !name.trim()) throw new HttpError(400, "Field 'name' is required", 'validation_error');
      await ctx.db.query(`UPDATE organizations SET name = $2 WHERE id = $1`, [req.auth!.orgId, name.trim()]);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'org.update', targetType: 'organization', targetId: req.auth!.orgId });
      res.json({ ok: true });
    }),
  );

  r.get(
    '/members',
    asyncHandler(async (req, res) => {
      const rows = await ctx.db.query<any>(
        `SELECT m.id, m.user_id, m.role, m.created_at, u.email, u.name
           FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 ORDER BY m.created_at ASC`,
        [req.auth!.orgId],
      );
      res.json({
        members: rows.rows.map((m) => ({ id: m.id, userId: m.user_id, email: m.email, name: m.name, role: m.role, createdAt: m.created_at })),
      });
    }),
  );

  r.post(
    '/members',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const email = requireString(body, 'email', 254).trim().toLowerCase();
      const name = requireString(body, 'name', 120).trim();
      const password = requireString(body, 'password', 200);
      const role = requireString(body, 'role', 20);
      if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email address', 'validation_error');
      if (password.length < 10) throw new HttpError(400, 'Password must contain at least 10 characters', 'validation_error');
      if (!['admin', 'member', 'viewer'].includes(role)) throw new HttpError(400, 'Role must be admin, member or viewer', 'validation_error');
      if (req.auth!.role !== 'owner' && role === 'admin' && false) throw new HttpError(403, 'Forbidden', 'forbidden');

      let user = await ctx.db.one<any>(`SELECT id, email, name FROM users WHERE email = $1`, [email]);
      if (user) {
        const existing = await ctx.db.one(`SELECT 1 FROM memberships WHERE org_id = $1 AND user_id = $2`, [req.auth!.orgId, user.id]);
        if (existing) throw new HttpError(409, 'This user is already a member of the organisation', 'already_member');
      } else {
        try {
          const created = await createAuthUser(ctx, { email, password, name });
          user = { id: created.userId, email: created.email, name: created.name };
        } catch (e) {
          if (e instanceof SupabaseAuthError && (e.status === 409 || e.status === 422 || /already|exists|registered/i.test(e.message))) {
            throw new HttpError(409, 'An account with this email already exists', 'email_taken');
          }
          throw e;
        }
      }
      const id = 'mem_' + randomBytes(10).toString('hex');
      await ctx.db.query(`INSERT INTO memberships (id, org_id, user_id, role) VALUES ($1,$2,$3,$4)`, [id, req.auth!.orgId, user.id, role]);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'member.add', targetType: 'user', targetId: user.id, metadata: { role } });
      res.status(201).json({ member: { id, userId: user.id, email: user.email, name: user.name, role } });
    }),
  );

  r.patch(
    '/members/:id',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const role = requireString(req.body ?? {}, 'role', 20);
      if (!['owner', 'admin', 'member', 'viewer'].includes(role)) throw new HttpError(400, 'Invalid role', 'validation_error');
      const target = await ctx.db.one<any>(`SELECT * FROM memberships WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!target) throw new HttpError(404, 'Member not found', 'not_found');
      if ((target.role === 'owner' || role === 'owner') && req.auth!.role !== 'owner') {
        throw new HttpError(403, 'Only an owner can change owner roles', 'forbidden');
      }
      if (target.role === 'owner' && role !== 'owner') {
        const owners = await ctx.db.one<any>(`SELECT COUNT(*)::int AS c FROM memberships WHERE org_id = $1 AND role = 'owner'`, [req.auth!.orgId]);
        if (Number(owners.c) <= 1) throw new HttpError(400, 'The organisation must keep at least one owner', 'last_owner');
      }
      await ctx.db.query(`UPDATE memberships SET role = $2 WHERE id = $1`, [target.id, role]);
      // Invalidate cached sessions for that user in this org.
      for (const [k, s] of ctx.sessionByToken) if (s.userId === target.user_id && s.orgId === req.auth!.orgId) ctx.sessionByToken.delete(k);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'member.role_change', targetType: 'user', targetId: target.user_id, metadata: { role } });
      res.json({ ok: true });
    }),
  );

  r.delete(
    '/members/:id',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const target = await ctx.db.one<any>(`SELECT * FROM memberships WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!target) throw new HttpError(404, 'Member not found', 'not_found');
      if (target.role === 'owner') throw new HttpError(400, 'An owner cannot be removed', 'owner_remove');
      await ctx.db.query(`DELETE FROM memberships WHERE id = $1`, [target.id]);
      await ctx.db.query(`DELETE FROM sessions WHERE user_id = $1 AND org_id = $2`, [target.user_id, req.auth!.orgId]);
      for (const [k, s] of ctx.sessionByToken) if (s.userId === target.user_id && s.orgId === req.auth!.orgId) ctx.sessionByToken.delete(k);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'member.remove', targetType: 'user', targetId: target.user_id });
      res.json({ ok: true });
    }),
  );

  // Ensure the baseline policy exists (useful for orgs created before seeding).
  r.post(
    '/ensure-baseline-policy',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const seeded = await ensureDefaultPolicy(ctx, req.auth!.orgId, req.auth!.userId);
      res.json(seeded);
    }),
  );

  return r;
}
