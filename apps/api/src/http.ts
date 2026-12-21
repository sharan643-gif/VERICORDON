import type { NextFunction, Request, Response } from 'express';
import { randomId, ROLE_RANK, type Role } from '@vericordon/shared';
import { hashToken } from '@vericordon/crypto';
import { supabaseGetUser } from '@vericordon/db';
import type { AppContext, SessionEntry } from './context';

export class HttpError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, message: string, code = 'error', details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

export function asyncHandler(fn: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export interface AuthContext {
  type: 'session' | 'api_key';
  userId: string | null;
  orgId: string;
  role: Role;
  sessionTokenHash?: string;
  csrfToken?: string;
  apiKeyId?: string;
  scopes?: string[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function getString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim().length > 0 ? v : undefined;
}

export function requireString(body: Record<string, unknown>, key: string, maxLen = 5000): string {
  const v = body[key];
  if (typeof v !== 'string' || v.trim().length === 0) throw new HttpError(400, `Field '${key}' is required`, 'validation_error');
  if (v.length > maxLen) throw new HttpError(400, `Field '${key}' is too long`, 'validation_error');
  return v;
}

export function optionalString(body: Record<string, unknown>, key: string, maxLen = 5000): string | undefined {
  const v = body[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new HttpError(400, `Field '${key}' must be a string`, 'validation_error');
  if (v.length > maxLen) throw new HttpError(400, `Field '${key}' is too long`, 'validation_error');
  return v;
}

export function parsePagination(query: Request['query']): { limit: number; offset: number; page: number } {
  const rawLimit = Number(getString(query.limit) ?? 25);
  const rawPage = Number(getString(query.page) ?? 1);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 25;
  const page = Number.isFinite(rawPage) ? Math.max(Math.trunc(rawPage), 1) : 1;
  return { limit, offset: (page - 1) * limit, page };
}

export function parseJsonArray<T = unknown>(v: unknown, fallback: T[] = []): T[] {
  if (Array.isArray(v)) return v as T[];
  if (typeof v === 'string') {
    try {
      const p = JSON.parse(v);
      return Array.isArray(p) ? (p as T[]) : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export function parseJsonObject<T = Record<string, unknown>>(v: unknown, fallback: T = {} as T): T {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v as T;
  if (typeof v === 'string') {
    try {
      const p = JSON.parse(v);
      return p && typeof p === 'object' && !Array.isArray(p) ? (p as T) : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Authentication middleware
// ---------------------------------------------------------------------------

/** Resolve a raw session token into a cached session entry, loading it from the DB if needed. */
export async function resolveSession(ctx: AppContext, rawToken: string): Promise<SessionEntry | null> {
  const tokenHash = hashToken(rawToken);
  const cached = ctx.sessionByToken.get(tokenHash);
  if (cached && cached.expiresAt.getTime() > Date.now()) return cached;
  if (cached) ctx.sessionByToken.delete(tokenHash);
  const row = await ctx.db.one<any>(
    `SELECT s.token_hash, s.user_id, s.org_id, s.csrf_token, s.expires_at, m.role
       FROM sessions s JOIN memberships m ON m.user_id = s.user_id AND m.org_id = s.org_id
      WHERE s.token_hash = $1`,
    [tokenHash],
  );
  if (!row) return null;
  const expiresAt = new Date(row.expires_at);
  if (expiresAt.getTime() <= Date.now()) return null;
  const entry: SessionEntry = {
    tokenHash,
    userId: row.user_id,
    orgId: row.org_id,
    role: row.role as Role,
    csrfToken: row.csrf_token,
    expiresAt,
  };
  ctx.sessionByToken.set(tokenHash, entry);
  return entry;
}

export function sessionToAuth(session: SessionEntry, type: 'session' = 'session'): AuthContext {
  return {
    type,
    userId: session.userId,
    orgId: session.orgId,
    role: session.role,
    sessionTokenHash: session.tokenHash,
    csrfToken: session.csrfToken,
  };
}

export function createAuthMiddleware(ctx: AppContext) {
  return asyncHandler(async (req, _res, next) => {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer vc_live_')) {
      const token = authHeader.slice(7).trim();
      const key = await ctx.db.one<any>(
        `SELECT k.id, k.org_id, k.scopes, k.revoked_at, m.role, m.user_id
           FROM api_keys k
           LEFT JOIN memberships m ON m.org_id = k.org_id AND m.user_id = k.created_by
          WHERE k.key_hash = $1`,
        [hashToken(token)],
      );
      if (!key || key.revoked_at) throw new HttpError(401, 'Invalid API key', 'unauthorized');
      void ctx.db.query(`UPDATE api_keys SET last_used_at = now() WHERE id = $1`, [key.id]).catch(() => {});
      const scopes = parseJsonArray<string>(key.scopes, ['read']);
      // Scopes cap the effective role: read -> viewer, write -> member, admin -> admin.
      // A key never exceeds the role of the member who created it and never acts as owner.
      const memberRole: Role = (key.role as Role) ?? 'admin';
      const scopeRole: Role = scopes.includes('admin') || scopes.includes('*') ? 'admin' : scopes.includes('write') ? 'member' : 'viewer';
      const effectiveRole: Role = ROLE_RANK[memberRole] <= ROLE_RANK[scopeRole] ? memberRole : scopeRole;
      req.auth = {
        type: 'api_key',
        userId: key.user_id ?? null,
        orgId: key.org_id,
        role: effectiveRole,
        apiKeyId: key.id,
        scopes,
      };
      next();
      return;
    }

    let rawToken: string | null = null;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      rawToken = authHeader.slice(7).trim();
    } else {
      const cookieToken = req.cookies?.[ctx.config.sessionCookieName];
      if (typeof cookieToken === 'string' && cookieToken.length > 20) rawToken = cookieToken;
    }
    const session = rawToken ? await resolveSession(ctx, rawToken) : null;
    if (!session && rawToken && ctx.db.isSupabase && rawToken.split('.').length === 3) {
      // Accept a Supabase Auth access token as a Bearer credential.
      const authUser = await supabaseGetUser(ctx.db, rawToken);
      if (authUser) {
        const local = await ctx.db.one<any>(`SELECT id, email FROM users WHERE id = $1 OR email = $2 LIMIT 1`, [authUser.id, (authUser.email ?? '').toLowerCase()]);
        if (local) {
          const membership = await ctx.db.one<any>(`SELECT org_id, role FROM memberships WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1`, [local.id]);
          if (membership) {
            req.auth = { type: 'session', userId: local.id, orgId: membership.org_id, role: membership.role as Role };
            next();
            return;
          }
        }
      }
    }
    if (!session) throw new HttpError(401, 'Authentication required', 'unauthorized');
    const auth = sessionToAuth(session);

    // CSRF protection for cookie-authenticated state-changing requests.
    if (!req.headers.authorization && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const csrf = req.headers['x-csrf-token'];
      if (typeof csrf !== 'string' || csrf !== auth.csrfToken) {
        throw new HttpError(403, 'CSRF token missing or invalid', 'csrf_failed');
      }
    }
    req.auth = auth;
    next();
  });
}

export function requireRole(min: Role) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const role = req.auth?.role;
    if (!role || ROLE_RANK[role] < ROLE_RANK[min]) {
      next(new HttpError(403, `This action requires the '${min}' role or higher`, 'forbidden'));
      return;
    }
    next();
  };
}

/** API keys must carry the given scope (session users bypass scope checks). */
export function requireScope(scope: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const auth = req.auth;
    if (auth?.type === 'api_key' && auth.scopes && !auth.scopes.includes(scope) && !auth.scopes.includes('*')) {
      next(new HttpError(403, `API key lacks the '${scope}' scope`, 'forbidden'));
      return;
    }
    next();
  };
}

export function requireInternal(ctx: AppContext) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = req.headers['x-internal-token'];
    if (typeof token !== 'string' || token !== ctx.config.internalToken) {
      next(new HttpError(401, 'Invalid internal service token', 'unauthorized'));
      return;
    }
    next();
  };
}

// ---------------------------------------------------------------------------
// Simple in-memory rate limiter (fixed window)
// ---------------------------------------------------------------------------

export class RateLimiter {
  private buckets = new Map<string, { count: number; resetAt: number }>();
  constructor(private windowMs: number, private max: number) {}

  check(key: string): { allowed: boolean; retryAfterMs: number } {
    const now = Date.now();
    let b = this.buckets.get(key);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, b);
    }
    b.count++;
    if (this.buckets.size > 10000) {
      for (const [k, v] of this.buckets) if (v.resetAt <= now) this.buckets.delete(k);
    }
    return { allowed: b.count <= this.max, retryAfterMs: Math.max(0, b.resetAt - now) };
  }
}

export function newId(prefix: string): string {
  return randomId(prefix, 12);
}
