import { randomBytes } from 'node:crypto';
import type { Role } from '@vericordon/shared';
import { encryptSecret, generateKeyPair, hashPassword, decryptSecret, type KeyPair } from '@vericordon/crypto';
import { supabaseCreateUser, type Db } from '@vericordon/db';
import type { AppConfig } from './config';
import { EventHub, type LiveEvent } from './hub';
import { RateLimiter } from './http';
import { createChainService, type ChainService } from './services/chain';

export interface SessionEntry {
  tokenHash: string;
  userId: string;
  orgId: string;
  role: Role;
  csrfToken: string;
  expiresAt: Date;
}

export interface AppContext {
  config: AppConfig;
  db: Db;
  hub: EventHub;
  chain: ChainService;
  sessionByToken: Map<string, SessionEntry>;
  limiters: {
    login: RateLimiter;
    register: RateLimiter;
    gateway: RateLimiter;
    api: RateLimiter;
  };
  gatewayKey: KeyPair | null;
  receiptLocks: Map<string, Promise<unknown>>;
  anchoring: Set<string>;
  pendingAuthorizations: Map<string, { orgId: string; expiresAt: number }>;
}

export async function createContext(config: AppConfig, db: Db, hub = new EventHub()): Promise<AppContext> {
  const ctx: AppContext = {
    config,
    db,
    hub,
    chain: null as unknown as ChainService,
    sessionByToken: new Map(),
    limiters: {
      login: new RateLimiter(60_000, 20),
      register: new RateLimiter(60_000, 10),
      gateway: new RateLimiter(60_000, 600),
      api: new RateLimiter(60_000, 1200),
    },
    gatewayKey: null,
    receiptLocks: new Map(),
    anchoring: new Set(),
    pendingAuthorizations: new Map(),
  };

  if (db.isSupabase) {
    ctx.hub.setRealtimePublisher((orgId, event) => db.publishRealtime(orgId, event));
  }

  await ensureGatewayKey(ctx);
  ctx.chain = createChainService(ctx);
  await ctx.chain.init();
  return ctx;
}

/** Load (or create) the gateway Ed25519 signing key. Private key is encrypted at rest. */
export async function ensureGatewayKey(ctx: AppContext): Promise<KeyPair> {
  if (ctx.gatewayKey) return ctx.gatewayKey;
  const row = await ctx.db.one<any>(`SELECT key_id, public_key, private_key_enc FROM gateway_keys WHERE active = true ORDER BY created_at ASC LIMIT 1`);
  if (row) {
    ctx.gatewayKey = {
      keyId: row.key_id,
      publicKey: row.public_key,
      privateKey: decryptSecret(row.private_key_enc, ctx.config.masterKey),
    };
    return ctx.gatewayKey;
  }
  const kp = generateKeyPair();
  await ctx.db.query(`INSERT INTO gateway_keys (key_id, public_key, private_key_enc, active) VALUES ($1, $2, $3, true)`, [
    kp.keyId,
    kp.publicKey,
    encryptSecret(kp.privateKey, ctx.config.masterKey),
  ]);
  ctx.gatewayKey = kp;
  return kp;
}

export async function getGatewayPrivateKey(ctx: AppContext, keyId: string): Promise<string | null> {
  const row = await ctx.db.one<any>(`SELECT public_key, private_key_enc FROM gateway_keys WHERE key_id = $1`, [keyId]);
  if (!row) return null;
  return decryptSecret(row.private_key_enc, ctx.config.masterKey);
}

export async function getGatewayPublicKey(ctx: AppContext, keyId: string): Promise<string | null> {
  const row = await ctx.db.one<any>(`SELECT public_key FROM gateway_keys WHERE key_id = $1`, [keyId]);
  return row?.public_key ?? null;
}

export async function getOrgSigningKey(ctx: AppContext, orgId: string): Promise<KeyPair> {
  const row = await ctx.db.one<any>(`SELECT signing_public_key, signing_private_key_enc, signing_key_id FROM organizations WHERE id = $1`, [orgId]);
  if (!row) throw new Error('Organisation not found');
  return {
    publicKey: row.signing_public_key,
    privateKey: decryptSecret(row.signing_private_key_enc, ctx.config.masterKey),
    keyId: row.signing_key_id,
  };
}

/**
 * Create the authentication identity for a new user. With Supabase configured the
 * account is created in Supabase Auth (admin API, email pre-confirmed) and the
 * local users row uses the Supabase auth user id. The embedded test fallback
 * keeps the original local password-hash behaviour.
 */
export async function createAuthUser(
  ctx: AppContext,
  input: { email: string; password: string; name: string },
): Promise<{ userId: string; email: string; name: string }> {
  const email = input.email.toLowerCase();
  if (ctx.db.isSupabase) {
    const authUser = await supabaseCreateUser(ctx.db, { email, password: input.password, name: input.name });
    await ctx.db.query(
      `INSERT INTO users (id, email, password_hash, name, auth_provider, email_verified)
       VALUES ($1, $2, NULL, $3, 'supabase', true)
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name, auth_provider = 'supabase', email_verified = true`,
      [authUser.id, email, input.name],
    );
    return { userId: authUser.id, email, name: input.name };
  }
  const userId = 'usr_' + randomBytes(10).toString('hex');
  await ctx.db.query(
    `INSERT INTO users (id, email, password_hash, name, auth_provider, email_verified) VALUES ($1, $2, $3, $4, 'local', false)`,
    [userId, email, hashPassword(input.password), input.name],
  );
  return { userId, email, name: input.name };
}

export async function createUserAndOrg(
  ctx: AppContext,
  input: { email: string; password: string; name: string; orgName: string },
): Promise<{ userId: string; orgId: string; role: Role }> {
  const orgId = 'org_' + randomBytes(10).toString('hex');
  const kp = generateKeyPair();
  const slugBase = input.orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'org';
  let slug = slugBase;
  for (let i = 0; i < 20; i++) {
    const exists = await ctx.db.one(`SELECT 1 FROM organizations WHERE slug = $1`, [slug]);
    if (!exists) break;
    slug = `${slugBase}-${randomBytes(2).toString('hex')}`;
  }
  const { userId } = await createAuthUser(ctx, { email: input.email, password: input.password, name: input.name });
  await ctx.db.query(
    `INSERT INTO organizations (id, name, slug, signing_public_key, signing_private_key_enc, signing_key_id) VALUES ($1, $2, $3, $4, $5, $6)`,
    [orgId, input.orgName, slug, kp.publicKey, encryptSecret(kp.privateKey, ctx.config.masterKey), kp.keyId],
  );
  await ctx.db.query(`INSERT INTO memberships (id, org_id, user_id, role) VALUES ($1, $2, $3, 'owner')`, [
    'mem_' + randomBytes(10).toString('hex'),
    orgId,
    userId,
  ]);
  return { userId, orgId, role: 'owner' };
}

/** Start a session and return the raw token (cookie value) plus CSRF token. */
export async function createSession(
  ctx: AppContext,
  userId: string,
  orgId: string,
): Promise<{ token: string; csrfToken: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(24).toString('base64url');
  const tokenHash = (await import('@vericordon/crypto')).hashToken(token);
  const expiresAt = new Date(Date.now() + ctx.config.sessionTtlHours * 3600_000);
  const m = await ctx.db.one<any>(`SELECT role FROM memberships WHERE user_id = $1 AND org_id = $2`, [userId, orgId]);
  await ctx.db.query(`INSERT INTO sessions (token_hash, user_id, org_id, csrf_token, expires_at) VALUES ($1, $2, $3, $4, $5)`, [
    tokenHash,
    userId,
    orgId,
    csrfToken,
    expiresAt.toISOString(),
  ]);
  ctx.sessionByToken.set(tokenHash, { tokenHash, userId, orgId, role: (m?.role ?? 'member') as Role, csrfToken, expiresAt });
  return { token, csrfToken, expiresAt };
}

export async function audit(
  ctx: AppContext,
  entry: {
    orgId: string;
    actorType: 'user' | 'agent' | 'system' | 'api_key';
    actorId?: string | null;
    action: string;
    targetType?: string | null;
    targetId?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  const id = 'aud_' + randomBytes(10).toString('hex');
  try {
    await ctx.db.query(
      `INSERT INTO audit_logs (id, org_id, actor_type, actor_id, action, target_type, target_id, metadata) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, entry.orgId, entry.actorType, entry.actorId ?? null, entry.action, entry.targetType ?? null, entry.targetId ?? null, JSON.stringify(entry.metadata ?? {})],
    );
    ctx.hub.broadcast(entry.orgId, { type: 'audit.logged', at: new Date().toISOString(), data: { id, action: entry.action } });
  } catch (e) {
    console.error('[audit] failed to write audit log', (e as Error).message);
  }
}

export function broadcast(ctx: AppContext, orgId: string, event: Omit<LiveEvent, 'at'>): void {
  ctx.hub.broadcast(orgId, { ...event, at: new Date().toISOString() });
}
