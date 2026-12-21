import { Router, type Response } from 'express';
import { hashToken, verifyPassword } from '@vericordon/crypto';
import { SupabaseAuthError, supabaseSignIn } from '@vericordon/db';
import type { AppContext } from '../context';
import { audit, createSession, createUserAndOrg } from '../context';
import { HttpError, asyncHandler, requireString } from '../http';
import { ensureDefaultPolicy } from '../services/policies';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function setSessionCookie(ctx: AppContext, res: Response, token: string, expiresAt: Date) {
  res.cookie(ctx.config.sessionCookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: ctx.config.nodeEnv === 'production',
    expires: expiresAt,
    path: '/',
  });
}

function cookieOptions(ctx: AppContext) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: ctx.config.nodeEnv === 'production',
    path: '/',
  };
}

export function authRoutes(ctx: AppContext): Router {
  const r = Router();

  r.post(
    '/register',
    asyncHandler(async (req, res) => {
      const ip = req.ip ?? 'unknown';
      const limit = ctx.limiters.register.check(ip);
      if (!limit.allowed) throw new HttpError(429, 'Too many registration attempts. Try again shortly.', 'rate_limited');

      const body = req.body ?? {};
      const email = requireString(body, 'email', 254).trim().toLowerCase();
      const password = requireString(body, 'password', 200);
      const name = requireString(body, 'name', 120).trim();
      const orgName = requireString(body, 'orgName', 120).trim();
      if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email address', 'validation_error');
      if (password.length < 10) throw new HttpError(400, 'Password must contain at least 10 characters', 'validation_error');

      const existing = await ctx.db.one(`SELECT id FROM users WHERE email = $1`, [email]);
      if (existing) throw new HttpError(409, 'An account with this email already exists', 'email_taken');

      let created: { userId: string; orgId: string; role: string };
      try {
        created = await createUserAndOrg(ctx, { email, password, name, orgName });
      } catch (e) {
        if (e instanceof SupabaseAuthError && (e.status === 409 || e.status === 422 || /already|exists|registered/i.test(e.message))) {
          throw new HttpError(409, 'An account with this email already exists', 'email_taken');
        }
        throw e;
      }
      const { userId, orgId, role } = created;
      await ensureDefaultPolicy(ctx, orgId, userId);
      const session = await createSession(ctx, userId, orgId);
      setSessionCookie(ctx, res, session.token, session.expiresAt);
      await audit(ctx, { orgId, actorType: 'user', actorId: userId, action: 'auth.register', targetType: 'organization', targetId: orgId });
      res.status(201).json({
        user: { id: userId, email, name },
        org: { id: orgId, name: orgName },
        role,
        csrfToken: session.csrfToken,
      });
    }),
  );

  r.post(
    '/login',
    asyncHandler(async (req, res) => {
      const ip = req.ip ?? 'unknown';
      const limit = ctx.limiters.login.check(ip);
      if (!limit.allowed) throw new HttpError(429, 'Too many login attempts. Try again shortly.', 'rate_limited');
      const body = req.body ?? {};
      const email = requireString(body, 'email', 254).trim().toLowerCase();
      const password = requireString(body, 'password', 200);
      let user: { id: string; email: string; name: string } | null = null;
      if (ctx.db.isSupabase) {
        // Supabase Auth verifies the password; the API still issues its own session cookie.
        const authUser = await supabaseSignIn(ctx.db, email, password);
        if (authUser) {
          user = await ctx.db.one<any>(`SELECT id, email, name FROM users WHERE id = $1`, [authUser.id]);
          if (!user) user = await ctx.db.one<any>(`SELECT id, email, name FROM users WHERE email = $1`, [email]);
          if (!user) {
            await ctx.db.query(
              `INSERT INTO users (id, email, password_hash, name, auth_provider, email_verified)
               VALUES ($1, $2, NULL, $3, 'supabase', true) ON CONFLICT (id) DO NOTHING`,
              [authUser.id, email, authUser.name ?? email.split('@')[0]],
            );
            user = { id: authUser.id, email, name: authUser.name ?? email.split('@')[0] };
          }
        }
      } else {
        const row = await ctx.db.one<any>(`SELECT id, email, name, password_hash FROM users WHERE email = $1`, [email]);
        if (row && verifyPassword(password, row.password_hash ?? '')) user = row;
      }
      if (!user) {
        throw new HttpError(401, 'Email or password is incorrect', 'invalid_credentials');
      }
      const membership = await ctx.db.one<any>(
        `SELECT m.org_id, m.role, o.name AS org_name FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $1 ORDER BY m.created_at ASC LIMIT 1`,
        [user.id],
      );
      if (!membership) throw new HttpError(403, 'This user is not a member of any organisation', 'no_org');
      const session = await createSession(ctx, user.id, membership.org_id);
      setSessionCookie(ctx, res, session.token, session.expiresAt);
      await audit(ctx, { orgId: membership.org_id, actorType: 'user', actorId: user.id, action: 'auth.login' });
      res.json({
        user: { id: user.id, email: user.email, name: user.name },
        org: { id: membership.org_id, name: membership.org_name },
        role: membership.role,
        csrfToken: session.csrfToken,
      });
    }),
  );

  r.post(
    '/logout',
    asyncHandler(async (req, res) => {
      const cookieToken = req.cookies?.[ctx.config.sessionCookieName];
      const bearer = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : null;
      const raw = bearer ?? cookieToken;
      if (typeof raw === 'string' && raw.length > 20) {
        const tokenHash = hashToken(raw);
        await ctx.db.query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash]);
        ctx.sessionByToken.delete(tokenHash);
      }
      res.clearCookie(ctx.config.sessionCookieName, cookieOptions(ctx));
      res.json({ ok: true });
    }),
  );

  r.get(
    '/me',
    asyncHandler(async (req, res) => {
      const bearer = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : null;
      const cookieToken = req.cookies?.[ctx.config.sessionCookieName];
      const raw = bearer && !bearer.startsWith('vc_live_') ? bearer : cookieToken;
      if (typeof raw !== 'string' || raw.length < 20) throw new HttpError(401, 'Authentication required', 'unauthorized');
      const tokenHash = hashToken(raw);
      let session = ctx.sessionByToken.get(tokenHash);
      if (!session || session.expiresAt.getTime() <= Date.now()) {
        const row = await ctx.db.one<any>(
          `SELECT s.token_hash, s.user_id, s.org_id, s.csrf_token, s.expires_at, m.role
             FROM sessions s JOIN memberships m ON m.user_id = s.user_id AND m.org_id = s.org_id WHERE s.token_hash = $1`,
          [tokenHash],
        );
        if (!row || new Date(row.expires_at).getTime() <= Date.now()) throw new HttpError(401, 'Session expired', 'unauthorized');
        session = { tokenHash, userId: row.user_id, orgId: row.org_id, role: row.role, csrfToken: row.csrf_token, expiresAt: new Date(row.expires_at) };
        ctx.sessionByToken.set(tokenHash, session);
      }
      const user = await ctx.db.one<any>(`SELECT id, email, name FROM users WHERE id = $1`, [session.userId]);
      const org = await ctx.db.one<any>(`SELECT id, name, slug FROM organizations WHERE id = $1`, [session.orgId]);
      res.json({ user, org, role: session.role, csrfToken: session.csrfToken });
    }),
  );

  return r;
}
