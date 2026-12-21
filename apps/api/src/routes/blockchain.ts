import { Router } from 'express';
import { toIso } from '@vericordon/db';
import type { AppContext } from '../context';
import { audit } from '../context';
import { asyncHandler, parsePagination, requireRole } from '../http';
import { retryBatch } from '../services/anchor';

export function blockchainRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get(
    '/status',
    asyncHandler(async (req, res) => {
      const orgId = req.auth!.orgId;
      const status = await ctx.chain.status();
      const counts = await ctx.db.one<any>(
        `SELECT
           (SELECT COUNT(*)::int FROM task_capsules WHERE org_id = $1 AND blockchain_status = 'confirmed') AS capsules_confirmed,
           (SELECT COUNT(*)::int FROM receipt_batches WHERE org_id = $1 AND status = 'anchored') AS batches_anchored,
           (SELECT COUNT(*)::int FROM receipt_batches WHERE org_id = $1 AND status = 'pending') AS batches_pending,
           (SELECT COUNT(*)::int FROM receipt_batches WHERE org_id = $1 AND status = 'failed') AS batches_failed,
           (SELECT COUNT(*)::int FROM execution_receipts WHERE org_id = $1) AS receipts_total,
           (SELECT COUNT(*)::int FROM execution_receipts r JOIN receipt_batches b ON b.id = r.batch_id WHERE r.org_id = $1 AND b.status = 'anchored') AS receipts_anchored`,
        [orgId],
      );
      const deployment = await ctx.db.one<any>(`SELECT * FROM chain_deployments WHERE chain_id = $1`, [status.chainId]);
      res.json({
        ...status,
        deployment: deployment
          ? {
              chainId: Number(deployment.chain_id),
              name: deployment.name,
              rpcUrl: deployment.rpc_url,
              registry: deployment.registry_address,
              revocationRegistry: deployment.revocation_address,
              receiptAnchor: deployment.anchor_address,
              deployedAt: toIso(deployment.deployed_at),
            }
          : null,
        counts: {
          capsulesConfirmed: Number(counts.capsules_confirmed),
          batchesAnchored: Number(counts.batches_anchored),
          batchesPending: Number(counts.batches_pending),
          batchesFailed: Number(counts.batches_failed),
          receiptsTotal: Number(counts.receipts_total),
          receiptsAnchored: Number(counts.receipts_anchored),
        },
      });
    }),
  );

  r.get(
    '/transactions',
    asyncHandler(async (req, res) => {
      const { limit, offset, page } = parsePagination(req.query);
      const where: string[] = ['org_id = $1'];
      const params: unknown[] = [req.auth!.orgId];
      for (const q of ['kind', 'status'] as const) {
        const v = typeof req.query[q] === 'string' ? (req.query[q] as string) : '';
        if (v) {
          params.push(v);
          where.push(`${q} = $${params.length}`);
        }
      }
      const whereSql = where.join(' AND ');
      const total = await ctx.db.one<any>(`SELECT COUNT(*)::int AS c FROM blockchain_transactions WHERE ${whereSql}`, params);
      const rows = await ctx.db.query<any>(`SELECT * FROM blockchain_transactions WHERE ${whereSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [
        ...params,
        limit,
        offset,
      ]);
      res.json({
        transactions: rows.rows.map((t) => ({
          id: t.id,
          kind: t.kind,
          refId: t.ref_id,
          txHash: t.tx_hash,
          chainId: t.chain_id !== null ? Number(t.chain_id) : null,
          contractAddress: t.contract_address,
          status: t.status,
          blockNumber: t.block_number !== null ? Number(t.block_number) : null,
          error: t.error,
          createdAt: toIso(t.created_at),
          confirmedAt: toIso(t.confirmed_at),
        })),
        total: Number(total.c),
        page,
        limit,
      });
    }),
  );

  // Reconcile pending transactions and index contract events.
  r.post(
    '/sync',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const synced = await ctx.chain.syncTransactions(req.auth!.orgId);
      await ctx.chain.ping();
      const indexed = await ctx.chain.indexEvents(req.auth!.orgId);
      res.json({ ok: true, transactionsUpdated: synced, eventsIndexed: indexed.indexed, chainAvailable: (await ctx.chain.status()).available });
    }),
  );

  // Retry failed or pending on-chain commitments for capsules and receipt batches.
  r.post(
    '/retry-failed',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const orgId = req.auth!.orgId;
      const capsules = await ctx.db.query<any>(
        `SELECT id, status, blockchain_status, payload_hash, policy_hash, issuer_key_id, expires_at FROM task_capsules
          WHERE org_id = $1 AND blockchain_status IN ('pending','failed') ORDER BY created_at ASC LIMIT 25`,
        [orgId],
      );
      let capsulesRetried = 0;
      let capsulesConfirmed = 0;
      for (const c of capsules.rows) {
        const res2 =
          c.status === 'revoked'
            ? await ctx.chain.revokeCapsule(orgId, c.id, 'revoked by user')
            : await ctx.chain.registerCapsule(orgId, c.id, c.payload_hash, c.policy_hash, c.issuer_key_id, toIso(c.expires_at) ?? '');
        capsulesRetried++;
        if (res2.status === 'confirmed') capsulesConfirmed++;
      }
      const batches = await ctx.db.query<any>(`SELECT id FROM receipt_batches WHERE org_id = $1 AND status = 'failed' ORDER BY created_at ASC LIMIT 25`, [orgId]);
      let batchesRetried = 0;
      let batchesAnchored = 0;
      for (const b of batches.rows) {
        const rb = await retryBatch(ctx, orgId, b.id);
        batchesRetried++;
        if (rb.anchored) batchesAnchored++;
      }
      await audit(ctx, { orgId, actorType: 'user', actorId: req.auth!.userId, action: 'blockchain.retry', metadata: { capsulesRetried, batchesRetried } });
      res.json({ ok: true, capsulesRetried, capsulesConfirmed, batchesRetried, batchesAnchored });
    }),
  );

  return r;
}
