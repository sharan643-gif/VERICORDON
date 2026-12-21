import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface QueryResult<T = any> {
  rows: T[];
}

export interface Db {
  dialect: 'supabase' | 'embedded-test';
  query<T = any>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  one<T = any>(sql: string, params?: unknown[]): Promise<T | null>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  /** True when running against Supabase (not the embedded test fallback). */
  isSupabase: boolean;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  /** Service-role key. Server-side only: never expose this in frontend code. */
  supabaseServiceRoleKey: string | null;
  /** Service-role Supabase client (bypasses RLS). Server-side only. */
  supabaseAdmin: SupabaseClient | null;
  /** Anon-key Supabase client used for Supabase Auth email/password sign-in. */
  supabaseAnon: SupabaseClient | null;
  /** Publish a live event to the organisation's Supabase Realtime channel. */
  publishRealtime(orgId: string, event: { type: string; at: string; data: unknown }): Promise<void>;
}

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(here, '../../../supabase/migrations');

export interface CreateDbOptions {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  supabaseServiceRoleKey?: string;
  /** Supabase Postgres connection string (direct connection or pooler). */
  databaseUrl?: string;
  migrationsDir?: string;
  runMigrations?: boolean;
  quiet?: boolean;
  /** Test-only escape hatch for the embedded database. Never use in production. */
  allowEmbeddedFallback?: boolean;
}

function cleanEnv(v: string | undefined): string {
  return (v ?? '').trim();
}

export function createSupabaseServerClient(url: string, serviceRoleKey: string): SupabaseClient {
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function createSupabaseAnonClient(url: string, anonKey: string): SupabaseClient {
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export async function createDb(opts: CreateDbOptions = {}): Promise<Db> {
  const supabaseUrl = cleanEnv(opts.supabaseUrl ?? process.env.SUPABASE_URL);
  const supabaseAnonKey = cleanEnv(opts.supabaseAnonKey ?? process.env.SUPABASE_ANON_KEY);
  const supabaseServiceRoleKey = cleanEnv(opts.supabaseServiceRoleKey ?? process.env.SUPABASE_SERVICE_ROLE_KEY);
  const databaseUrl = cleanEnv(opts.databaseUrl ?? process.env.DATABASE_URL);
  const isPostgresUrl = /^postgres(ql)?:\/\//i.test(databaseUrl);
  const supabaseRequested = Boolean(supabaseUrl || supabaseServiceRoleKey);
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const forceEmbedded = opts.allowEmbeddedFallback || process.env.VERICORDON_TEST_EMBEDDED_DB === '1';
  let db: Db;

  if (!forceEmbedded && (supabaseRequested || isPostgresUrl)) {
    const missing: string[] = [];
    if (!supabaseUrl) missing.push('SUPABASE_URL');
    if (!supabaseAnonKey) missing.push('SUPABASE_ANON_KEY');
    if (!supabaseServiceRoleKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
    if (!isPostgresUrl) missing.push('DATABASE_URL');
    if (missing.length > 0) {
      throw new Error(
        `Supabase configuration is incomplete (missing: ${missing.join(', ')}). ` +
          'Set SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL (Supabase Postgres connection string).',
      );
    }
    if (databaseUrl && !isPostgresUrl) {
      throw new Error('DATABASE_URL must be a postgres:// connection string for the Supabase database.');
    }

    const { default: pg } = await import('pg');
    const hasSslMode = /[?&]sslmode=/i.test(databaseUrl);
    const isLocalHost = /@(localhost|127\.0\.0\.1)[:/]/i.test(databaseUrl);
    const pool = new pg.Pool({
      connectionString: databaseUrl,
      max: 10,
      connectionTimeoutMillis: 15_000,
      ...(hasSslMode || isLocalHost ? {} : { ssl: { rejectUnauthorized: false } }),
    });
    pool.on('error', (err) => console.error('[db] postgres pool error', err.message));

    const supabaseAdmin = createSupabaseServerClient(supabaseUrl, supabaseServiceRoleKey);
    const supabaseAnon = createSupabaseAnonClient(supabaseUrl, supabaseAnonKey);

    db = {
      dialect: 'supabase',
      isSupabase: true,
      supabaseUrl,
      supabaseAnonKey,
      supabaseServiceRoleKey,
      supabaseAdmin,
      supabaseAnon,
      async query<T>(sql: string, params?: unknown[]) {
        const res = await pool.query(sql, params as any[]);
        return { rows: res.rows as T[] };
      },
      async one<T>(sql: string, params?: unknown[]) {
        const res = await pool.query(sql, params as any[]);
        return (res.rows[0] as T) ?? null;
      },
      async exec(sql: string) {
        await pool.query(sql);
      },
      async close() {
        await pool.end();
        try {
          await supabaseAdmin.realtime.disconnect();
        } catch {
          /* ignore */
        }
      },
      async publishRealtime(orgId: string, event: { type: string; at: string; data: unknown }) {
        // Server-side Realtime broadcast over REST. Uses the service-role key only on the API server.
        const res = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/realtime/v1/api/broadcast`, {
          method: 'POST',
          headers: {
            apikey: supabaseServiceRoleKey,
            authorization: `Bearer ${supabaseServiceRoleKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            messages: [{ topic: `org:${orgId}`, event: 'live', payload: event, private: false }],
          }),
        });
        if (!res.ok && res.status !== 202) {
          throw new Error(`Realtime broadcast failed (HTTP ${res.status})`);
        }
      },
    };
  } else {
    // Embedded database is strictly a test fallback, never the primary database.
    const allowFallback = forceEmbedded || nodeEnv === 'test';
    if (!allowFallback) {
      throw new Error(
        'Supabase is not configured. Set SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL. ' +
          'The embedded database is only enabled for automated tests (NODE_ENV=test).',
      );
    }
    console.warn('[db] Supabase not configured: using embedded test database (test-only fallback; not for production).');
    const { PGlite } = await import('@electric-sql/pglite');
    const dataDir = databaseUrl && !isPostgresUrl ? databaseUrl : resolve(process.env.VERICORDON_DATA_DIR ? resolve(process.env.VERICORDON_DATA_DIR) : resolve(process.cwd(), 'data'), 'pgdata');
    const pglite = new PGlite(dataDir);
    await pglite.waitReady;
    db = {
      dialect: 'embedded-test',
      isSupabase: false,
      supabaseUrl: null,
      supabaseAnonKey: null,
      supabaseServiceRoleKey: null,
      supabaseAdmin: null,
      supabaseAnon: null,
      async query<T>(sql: string, params?: unknown[]) {
        const res = await pglite.query<T>(sql, params as any[]);
        return { rows: res.rows };
      },
      async one<T>(sql: string, params?: unknown[]) {
        const res = await pglite.query<T>(sql, params as any[]);
        return (res.rows[0] as T) ?? null;
      },
      async exec(sql: string) {
        await pglite.exec(sql);
      },
      async close() {
        await pglite.close();
      },
      async publishRealtime() {
        /* no-op in the embedded test fallback */
      },
    };
  }

  if (opts.runMigrations !== false) {
    await runMigrations(db, opts.migrationsDir ?? MIGRATIONS_DIR, opts.quiet);
  }
  return db;
}

export async function runMigrations(db: Db, migrationsDir = MIGRATIONS_DIR, quiet = false): Promise<string[]> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());`);
  const applied = new Set((await db.query<{ version: string }>(`SELECT version FROM schema_migrations`)).rows.map((r) => r.version));
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  const newlyApplied: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(join(migrationsDir, file), 'utf8');
    await db.exec('BEGIN');
    try {
      await db.exec(sql);
      await db.query(`INSERT INTO schema_migrations (version) VALUES ($1)`, [file]);
      await db.exec('COMMIT');
      newlyApplied.push(file);
      if (!quiet) console.log(`[db] applied migration ${file}`);
    } catch (e) {
      await db.exec('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
    }
  }
  return newlyApplied;
}

// ---------------------------------------------------------------------------
// Supabase Auth helpers (server-side).
// ---------------------------------------------------------------------------

export interface SupabaseAuthUser {
  id: string;
  email: string;
  name: string | null;
}

export class SupabaseAuthError extends Error {
  code: string;
  status: number;
  constructor(message: string, code = 'supabase_auth_error', status = 500) {
    super(message);
    this.name = 'SupabaseAuthError';
    this.code = code;
    this.status = status;
  }
}

/** Create a user with Supabase Auth (admin API, email pre-confirmed). */
export async function supabaseCreateUser(db: Db, input: { email: string; password: string; name: string }): Promise<SupabaseAuthUser> {
  if (!db.supabaseAdmin) throw new SupabaseAuthError('Supabase Auth is not configured');
  const { data, error } = await db.supabaseAdmin.auth.admin.createUser({
    email: input.email,
    password: input.password,
    email_confirm: true,
    user_metadata: { name: input.name },
  });
  if (error || !data.user) {
    const status = error?.status ?? 500;
    const code = error?.code ?? 'supabase_auth_error';
    const message = /already|exists|registered/i.test(error?.message ?? '') ? 'An account with this email already exists' : error?.message ?? 'Supabase Auth user creation failed';
    throw new SupabaseAuthError(message, code, status);
  }
  return { id: data.user.id, email: data.user.email ?? input.email, name: input.name };
}

/** Verify email/password with Supabase Auth. Returns null for invalid credentials. */
export async function supabaseSignIn(db: Db, email: string, password: string): Promise<SupabaseAuthUser | null> {
  if (!db.supabaseAnon) throw new SupabaseAuthError('Supabase Auth is not configured');
  const { data, error } = await db.supabaseAnon.auth.signInWithPassword({ email, password });
  if (error || !data.user) return null;
  const meta = data.user.user_metadata as Record<string, unknown> | undefined;
  return { id: data.user.id, email: data.user.email ?? email, name: typeof meta?.name === 'string' ? meta.name : null };
}

/** Verify a Supabase Auth access token (JWT) and return the auth user. */
export async function supabaseGetUser(db: Db, accessToken: string): Promise<SupabaseAuthUser | null> {
  if (!db.supabaseAdmin) return null;
  const { data, error } = await db.supabaseAdmin.auth.getUser(accessToken);
  if (error || !data.user) return null;
  const meta = data.user.user_metadata as Record<string, unknown> | undefined;
  return {
    id: data.user.id,
    email: data.user.email ?? '',
    name: typeof meta?.name === 'string' ? meta.name : null,
  };
}

/** Convert a timestamp value from the DB driver to an ISO string (or null). */
export function toIso(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  return new Date(String(v)).toISOString();
}
