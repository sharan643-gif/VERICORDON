/**
 * Create a demo user, organisation, default policy and one demo agent.
 *
 *   npm run seed
 *
 * Idempotent: if the user already exists it does nothing and prints a notice.
 * Override defaults with SEED_EMAIL, SEED_PASSWORD, SEED_NAME, SEED_ORG.
 */
import { randomBytes } from 'node:crypto';
import { createDb } from '@vericordon/db';
import { loadConfig } from '../apps/api/src/config';
import { createContext, createUserAndOrg } from '../apps/api/src/context';
import { ensureDefaultPolicy } from '../apps/api/src/services/policies';

async function main() {
  const config = loadConfig();
  const db = await createDb({
    supabaseUrl: config.supabaseUrl ?? undefined,
    supabaseAnonKey: config.supabaseAnonKey ?? undefined,
    supabaseServiceRoleKey: config.supabaseServiceRoleKey ?? undefined,
    databaseUrl: config.databaseUrl,
  });
  const ctx = await createContext(config, db);

  const email = (process.env.SEED_EMAIL ?? 'demo@vericordon.dev').toLowerCase();
  const password = process.env.SEED_PASSWORD ?? 'Demo-Password-12345';
  const name = process.env.SEED_NAME ?? 'Demo Owner';
  const orgName = process.env.SEED_ORG ?? 'VeriCordon Demo';

  const existing = await db.one<any>(`SELECT id FROM users WHERE email = $1`, [email]);
  if (existing) {
    console.log(`[seed] user ${email} already exists; nothing to do`);
    await db.close();
    return;
  }

  const { userId, orgId } = await createUserAndOrg(ctx, { email, password, name, orgName });
  const policy = await ensureDefaultPolicy(ctx, orgId, userId);

  const agentId = 'agt_' + randomBytes(8).toString('hex');
  await db.query(`INSERT INTO agents (id, org_id, name, description, created_by) VALUES ($1,$2,$3,$4,$5)`, [
    agentId,
    orgId,
    'DocumentationAgent-01',
    'Demo agent created by the seed script',
    userId,
  ]);

  console.log('');
  console.log('  VeriCordon demo data created');
  console.log(`  Email        ${email}`);
  console.log(`  Password     ${password}`);
  console.log(`  Organisation ${orgName} (${orgId})`);
  console.log(`  Agent        DocumentationAgent-01 (${agentId})`);
  console.log(`  Policy       default v1 (${policy.hash.slice(0, 12)}…)`);
  console.log('');
  await db.close();
}

main().catch((e) => {
  console.error('[seed] failed:', e?.message ?? e);
  process.exit(1);
});
