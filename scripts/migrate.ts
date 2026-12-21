/**
 * Apply the SQL migrations in supabase/migrations.
 *
 *   npm run db:migrate
 *
 * Requires the Supabase environment variables (SUPABASE_URL, SUPABASE_ANON_KEY,
 * SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL). Automated tests use an embedded
 * test-only database when Supabase is not configured.
 */
import { createDb } from '@vericordon/db';
import { loadConfig } from '../apps/api/src/config';

async function main() {
  const config = loadConfig();
  const db = await createDb({
    supabaseUrl: config.supabaseUrl ?? undefined,
    supabaseAnonKey: config.supabaseAnonKey ?? undefined,
    supabaseServiceRoleKey: config.supabaseServiceRoleKey ?? undefined,
    databaseUrl: config.databaseUrl,
  });
  const applied = await db.one<{ count: string }>(`SELECT COUNT(*)::text AS count FROM schema_migrations`);
  console.log(`[db] ${db.dialect} ready; ${applied?.count ?? '0'} migration(s) recorded`);
  await db.close();
}

main().catch((e) => {
  console.error('[db] migration failed:', e?.message ?? e);
  process.exit(1);
});
