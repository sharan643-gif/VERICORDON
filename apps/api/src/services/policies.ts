import { randomHex } from '@vericordon/shared';
import { sha256Hex } from '@vericordon/crypto';
import { DEFAULT_REGO_POLICY } from '@vericordon/policy-engine';
import type { AppContext } from '../context';
import { HttpError } from '../http';

export interface PolicyVersionRow {
  id: string;
  org_id: string;
  policy_id: string;
  version: number;
  rego: string;
  hash: string;
  status: 'draft' | 'published' | 'archived';
  note: string;
  created_by: string | null;
  created_at: string;
  published_at: string | null;
}

export function hashRego(rego: string): string {
  return sha256Hex(rego.replace(/\r\n/g, '\n').trimEnd());
}

/** Seed the baseline default policy for a new organisation. */
export async function ensureDefaultPolicy(ctx: AppContext, orgId: string, createdBy: string | null): Promise<{ policyId: string; versionId: string; hash: string }> {
  const existing = await ctx.db.one<any>(`SELECT id, current_version_id FROM policies WHERE org_id = $1 AND name = 'baseline-default'`, [orgId]);
  if (existing?.current_version_id) {
    const ver = await ctx.db.one<any>(`SELECT hash FROM policy_versions WHERE id = $1`, [existing.current_version_id]);
    return { policyId: existing.id, versionId: existing.current_version_id, hash: ver?.hash ?? hashRego(DEFAULT_REGO_POLICY) };
  }
  const policyId = 'pol_' + randomHex(8);
  const versionId = 'pver_' + randomHex(8);
  const hash = hashRego(DEFAULT_REGO_POLICY);
  await ctx.db.query(
    `INSERT INTO policies (id, org_id, name, description, category, current_version_id, created_by) VALUES ($1,$2,'baseline-default',$3,'general',$4,$5)`,
    [policyId, orgId, 'Fail-closed baseline policy seeded by VeriCordon.', versionId, createdBy],
  );
  await ctx.db.query(
    `INSERT INTO policy_versions (id, org_id, policy_id, version, rego, hash, status, note, created_by, published_at)
     VALUES ($1,$2,$3,1,$4,$5,'published','Initial baseline policy',$6,now())`,
    [versionId, orgId, policyId, DEFAULT_REGO_POLICY, hash, createdBy],
  );
  return { policyId, versionId, hash };
}

export async function getPublishedPolicyVersion(ctx: AppContext, orgId: string, versionId: string): Promise<PolicyVersionRow> {
  const row = await ctx.db.one<PolicyVersionRow>(`SELECT * FROM policy_versions WHERE id = $1 AND org_id = $2`, [versionId, orgId]);
  if (!row) throw new HttpError(404, 'Policy version not found', 'not_found');
  return row;
}

export async function getDefaultPolicyVersion(ctx: AppContext, orgId: string): Promise<PolicyVersionRow> {
  const policy = await ctx.db.one<any>(`SELECT current_version_id FROM policies WHERE org_id = $1 AND name = 'baseline-default'`, [orgId]);
  if (!policy?.current_version_id) {
    const seeded = await ensureDefaultPolicy(ctx, orgId, null);
    const row = await ctx.db.one<PolicyVersionRow>(`SELECT * FROM policy_versions WHERE id = $1`, [seeded.versionId]);
    return row!;
  }
  const row = await ctx.db.one<PolicyVersionRow>(`SELECT * FROM policy_versions WHERE id = $1`, [policy.current_version_id]);
  if (!row) throw new HttpError(404, 'Current policy version not found', 'not_found');
  return row;
}

export async function createPolicy(
  ctx: AppContext,
  orgId: string,
  userId: string | null,
  input: { name: string; description?: string; category?: string; rego?: string; publish?: boolean },
): Promise<{ policyId: string; versionId: string }> {
  const policyId = 'pol_' + randomHex(8);
  const versionId = 'pver_' + randomHex(8);
  const rego = input.rego ?? DEFAULT_REGO_POLICY;
  const hash = hashRego(rego);
  const publish = input.publish !== false;
  await ctx.db.query(
    `INSERT INTO policies (id, org_id, name, description, category, current_version_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [policyId, orgId, input.name, input.description ?? '', input.category ?? 'general', publish ? versionId : null, userId],
  );
  await ctx.db.query(
    `INSERT INTO policy_versions (id, org_id, policy_id, version, rego, hash, status, note, created_by, published_at)
     VALUES ($1,$2,$3,1,$4,$5,$6,'Initial version',$7, CASE WHEN $6 = 'published' THEN now() ELSE NULL END)`,
    [versionId, orgId, policyId, rego, hash, publish ? 'published' : 'draft', userId],
  );
  return { policyId, versionId };
}

/** Create a new draft version for a policy. */
export async function createDraftVersion(
  ctx: AppContext,
  orgId: string,
  policyId: string,
  userId: string | null,
  input: { rego: string; note?: string },
): Promise<PolicyVersionRow> {
  const policy = await ctx.db.one<any>(`SELECT id FROM policies WHERE id = $1 AND org_id = $2`, [policyId, orgId]);
  if (!policy) throw new HttpError(404, 'Policy not found', 'not_found');
  const last = await ctx.db.one<any>(`SELECT COALESCE(MAX(version), 0) AS v FROM policy_versions WHERE policy_id = $1`, [policyId]);
  const version = Number(last.v) + 1;
  const id = 'pver_' + randomHex(8);
  const hash = hashRego(input.rego);
  await ctx.db.query(
    `INSERT INTO policy_versions (id, org_id, policy_id, version, rego, hash, status, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,'draft',$7,$8)`,
    [id, orgId, policyId, version, input.rego, hash, input.note ?? '', userId],
  );
  await ctx.db.query(`UPDATE policies SET updated_at = now() WHERE id = $1`, [policyId]);
  return (await ctx.db.one<PolicyVersionRow>(`SELECT * FROM policy_versions WHERE id = $1`, [id]))!;
}

/** Publish a draft (or earlier) version; archives the previously published version. */
export async function publishPolicyVersion(
  ctx: AppContext,
  orgId: string,
  policyId: string,
  versionId: string,
): Promise<PolicyVersionRow> {
  const version = await ctx.db.one<PolicyVersionRow>(`SELECT * FROM policy_versions WHERE id = $1 AND policy_id = $2 AND org_id = $3`, [versionId, policyId, orgId]);
  if (!version) throw new HttpError(404, 'Policy version not found', 'not_found');
  if (version.status === 'published') return version;
  const policy = await ctx.db.one<any>(`SELECT current_version_id FROM policies WHERE id = $1 AND org_id = $2`, [policyId, orgId]);
  await ctx.db.query(`UPDATE policy_versions SET status = 'archived' WHERE policy_id = $1 AND status = 'published' AND id <> $2`, [policyId, versionId]);
  await ctx.db.query(`UPDATE policy_versions SET status = 'published', published_at = now() WHERE id = $1`, [versionId]);
  await ctx.db.query(`UPDATE policies SET current_version_id = $2, updated_at = now() WHERE id = $1`, [policyId, versionId]);
  void policy;
  return (await ctx.db.one<PolicyVersionRow>(`SELECT * FROM policy_versions WHERE id = $1`, [versionId]))!;
}
