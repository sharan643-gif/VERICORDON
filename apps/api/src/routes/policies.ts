import { Router } from 'express';
import { toIso } from '@vericordon/db';
import { POLICY_TEST_INPUT, testPolicy, type PolicyInput } from '@vericordon/policy-engine';
import type { AppContext } from '../context';
import { audit } from '../context';
import { HttpError, asyncHandler, optionalString, requireRole, requireString } from '../http';
import { createDraftVersion, createPolicy, hashRego, publishPolicyVersion } from '../services/policies';

function mapVersion(v: any) {
  return {
    id: v.id,
    policyId: v.policy_id,
    version: Number(v.version),
    rego: v.rego,
    hash: v.hash,
    status: v.status,
    note: v.note,
    createdBy: v.created_by,
    createdAt: toIso(v.created_at),
    publishedAt: toIso(v.published_at),
  };
}

async function validateRego(rego: string): Promise<{ ok: boolean; error?: string; decision?: unknown }> {
  const input = JSON.parse(JSON.stringify(POLICY_TEST_INPUT)) as PolicyInput;
  input.context.nowNs = Date.now() * 1_000_000;
  return testPolicy({ rego, input });
}

export function policyRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get(
    '/',
    asyncHandler(async (req, res) => {
      const rows = await ctx.db.query<any>(
        `SELECT p.*, pv.version AS current_version, pv.hash AS current_hash,
                (SELECT COUNT(*)::int FROM policy_versions v WHERE v.policy_id = p.id) AS version_count
           FROM policies p LEFT JOIN policy_versions pv ON pv.id = p.current_version_id
          WHERE p.org_id = $1 ORDER BY p.created_at ASC`,
        [req.auth!.orgId],
      );
      res.json({
        policies: rows.rows.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          category: p.category,
          currentVersionId: p.current_version_id,
          currentVersion: p.current_version !== null && p.current_version !== undefined ? Number(p.current_version) : null,
          currentHash: p.current_hash,
          versionCount: Number(p.version_count ?? 0),
          createdAt: toIso(p.created_at),
          updatedAt: toIso(p.updated_at),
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
      if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,79}$/.test(name)) throw new HttpError(400, 'Policy name must be 2-80 characters: letters, numbers, spaces, . _ -', 'validation_error');
      const dup = await ctx.db.one(`SELECT 1 FROM policies WHERE org_id = $1 AND name = $2`, [req.auth!.orgId, name]);
      if (dup) throw new HttpError(409, 'A policy with this name already exists', 'duplicate');
      const description = optionalString(b, 'description', 500) ?? '';
      const category = optionalString(b, 'category', 40) ?? 'general';
      const rego = typeof b.rego === 'string' ? b.rego : undefined;
      if (rego !== undefined) {
        const test = await validateRego(rego);
        if (!test.ok) throw new HttpError(400, `Policy does not compile or returns no decision: ${test.error}`, 'invalid_rego');
      }
      const published = b.publish === true;
      const created = await createPolicy(ctx, req.auth!.orgId, req.auth!.userId, { name, description, category, rego, publish: published });
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'policy.create', targetType: 'policy', targetId: created.policyId, metadata: { name, published } });
      res.status(201).json(created);
    }),
  );

  r.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const policy = await ctx.db.one<any>(`SELECT * FROM policies WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!policy) throw new HttpError(404, 'Policy not found', 'not_found');
      const versions = await ctx.db.query<any>(`SELECT pv.*, u.name AS created_by_name FROM policy_versions pv LEFT JOIN users u ON u.id = pv.created_by WHERE pv.policy_id = $1 ORDER BY pv.version DESC`, [policy.id]);
      res.json({
        policy: {
          id: policy.id,
          name: policy.name,
          description: policy.description,
          category: policy.category,
          currentVersionId: policy.current_version_id,
          createdAt: toIso(policy.created_at),
          updatedAt: toIso(policy.updated_at),
        },
        versions: versions.rows.map((v) => ({ ...mapVersion(v), createdByName: v.created_by_name })),
      });
    }),
  );

  // Create a new draft version.
  r.put(
    '/:id',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const rego = requireString(b, 'rego', 100_000);
      const note = optionalString(b, 'note', 300) ?? '';
      const test = await validateRego(rego);
      if (!test.ok) throw new HttpError(400, `Policy does not compile or returns no decision: ${test.error}`, 'invalid_rego');
      const version = await createDraftVersion(ctx, req.auth!.orgId, String(req.params.id), req.auth!.userId, { rego, note });
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'policy.draft.create', targetType: 'policy', targetId: String(req.params.id), metadata: { version: version.version } });
      res.status(201).json({ version: mapVersion(version) });
    }),
  );

  r.get(
    '/:id/versions/:vid',
    asyncHandler(async (req, res) => {
      const v = await ctx.db.one<any>(`SELECT * FROM policy_versions WHERE id = $1 AND policy_id = $2 AND org_id = $3`, [req.params.vid, req.params.id, req.auth!.orgId]);
      if (!v) throw new HttpError(404, 'Policy version not found', 'not_found');
      res.json({ version: mapVersion(v) });
    }),
  );

  r.post(
    '/:id/versions/:vid/publish',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const v = await publishPolicyVersion(ctx, req.auth!.orgId, String(req.params.id), String(req.params.vid));
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'policy.publish', targetType: 'policy', targetId: String(req.params.id), metadata: { version: v.version, hash: v.hash } });
      res.json({ version: mapVersion(v) });
    }),
  );

  r.post(
    '/:id/versions/:vid/rollback',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const policyId = String(req.params.id);
      const target = await ctx.db.one<any>(`SELECT * FROM policy_versions WHERE id = $1 AND policy_id = $2 AND org_id = $3`, [req.params.vid, policyId, req.auth!.orgId]);
      if (!target) throw new HttpError(404, 'Policy version not found', 'not_found');
      const draft = await createDraftVersion(ctx, req.auth!.orgId, policyId, req.auth!.userId, {
        rego: target.rego,
        note: `Rollback to version ${target.version}`,
      });
      const published = await publishPolicyVersion(ctx, req.auth!.orgId, policyId, draft.id);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'policy.rollback', targetType: 'policy', targetId: policyId, metadata: { toVersion: target.version, newVersion: published.version } });
      res.json({ version: mapVersion(published) });
    }),
  );

  // Test / simulate a draft or saved version against a sample input.
  r.post(
    '/:id/test',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      let rego: string | undefined = typeof b.rego === 'string' ? b.rego : undefined;
      if (!rego && b.versionId) {
        const v = await ctx.db.one<any>(`SELECT rego FROM policy_versions WHERE id = $1 AND policy_id = $2 AND org_id = $3`, [String(b.versionId), req.params.id, req.auth!.orgId]);
        if (!v) throw new HttpError(404, 'Policy version not found', 'not_found');
        rego = v.rego;
      }
      if (!rego) {
        const policy = await ctx.db.one<any>(`SELECT pv.rego FROM policies p JOIN policy_versions pv ON pv.id = p.current_version_id WHERE p.id = $1 AND p.org_id = $2`, [req.params.id, req.auth!.orgId]);
        if (!policy) throw new HttpError(404, 'Policy not found', 'not_found');
        rego = policy.rego;
      }
      let input: PolicyInput;
      if (b.input && typeof b.input === 'object') {
        input = { ...JSON.parse(JSON.stringify(POLICY_TEST_INPUT)), ...b.input } as PolicyInput;
        input.context = { ...(JSON.parse(JSON.stringify(POLICY_TEST_INPUT)).context), nowNs: Date.now() * 1_000_000, ...(b.input.context ?? {}) };
        input.capsule = { ...(JSON.parse(JSON.stringify(POLICY_TEST_INPUT)).capsule), ...(b.input.capsule ?? {}) };
        input.approval = { ...(JSON.parse(JSON.stringify(POLICY_TEST_INPUT)).approval), ...(b.input.approval ?? {}) };
      } else {
        input = JSON.parse(JSON.stringify(POLICY_TEST_INPUT)) as PolicyInput;
        input.context.nowNs = Date.now() * 1_000_000;
      }
      const regoSource: string = rego ?? '';
      const result = await testPolicy({ rego: regoSource, input, opaBin: ctx.config.opaBin, opaUrl: ctx.config.opaUrl ?? undefined });
      res.json({ ...result, hash: hashRego(regoSource) });
    }),
  );

  return r;
}
