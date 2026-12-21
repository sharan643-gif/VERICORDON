import { Router } from 'express';
import { toIso } from '@vericordon/db';
import { verifyReceipt } from '@vericordon/receipt-verifier';
import type { MerkleProof, SignedReceipt } from '@vericordon/shared';
import type { AppContext } from '../context';
import { getGatewayPublicKey } from '../context';
import { HttpError, asyncHandler, parseJsonObject, parsePagination, requireRole } from '../http';
import { anchorPendingReceipts, getReceiptProof, retryBatch } from '../services/anchor';

function mapReceipt(r: any) {
  return {
    receiptId: r.receipt_id,
    seq: Number(r.seq),
    agentId: r.agent_id,
    agentName: r.agent_name,
    capsuleId: r.capsule_id,
    serverId: r.server_id,
    serverName: r.server_name,
    toolName: r.tool_name,
    operationCategory: r.operation_category,
    decision: r.decision,
    reason: r.reason,
    policyHash: r.policy_hash,
    timestamp: toIso(r.timestamp),
    nonce: r.nonce,
    prevEventHash: r.prev_hash,
    resultHash: r.result_hash,
    argumentsHash: r.arguments_hash,
    gatewayKeyId: r.gateway_key_id,
    signature: r.signature,
    batchId: r.batch_id,
    createdAt: toIso(r.created_at),
  };
}

export function receiptRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get(
    '/',
    asyncHandler(async (req, res) => {
      const { limit, offset, page } = parsePagination(req.query);
      const where: string[] = ['r.org_id = $1'];
      const params: unknown[] = [req.auth!.orgId];
      for (const [q, col] of [
        ['decision', 'r.decision'],
        ['agentId', 'r.agent_id'],
        ['capsuleId', 'r.capsule_id'],
        ['batchId', 'r.batch_id'],
      ] as const) {
        const v = typeof req.query[q] === 'string' ? (req.query[q] as string) : '';
        if (v) {
          params.push(v);
          where.push(`${col} = $${params.length}`);
        }
      }
      if (typeof req.query.search === 'string' && req.query.search.trim()) {
        params.push(`%${req.query.search.trim()}%`);
        where.push(`(r.receipt_id ILIKE $${params.length} OR r.tool_name ILIKE $${params.length} OR r.capsule_id ILIKE $${params.length})`);
      }
      const whereSql = where.join(' AND ');
      const total = await ctx.db.one<any>(`SELECT COUNT(*)::int AS c FROM execution_receipts r WHERE ${whereSql}`, params);
      const rows = await ctx.db.query<any>(
        `SELECT r.*, a.name AS agent_name, s.name AS server_name FROM execution_receipts r
           LEFT JOIN agents a ON a.id = r.agent_id LEFT JOIN mcp_servers s ON s.id = r.server_id
          WHERE ${whereSql} ORDER BY r.seq DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset],
      );
      res.json({ receipts: rows.rows.map(mapReceipt), total: Number(total.c), page, limit });
    }),
  );

  r.get(
    '/export',
    asyncHandler(async (req, res) => {
      const params: unknown[] = [req.auth!.orgId];
      let extra = '';
      if (typeof req.query.capsuleId === 'string' && req.query.capsuleId) {
        params.push(req.query.capsuleId);
        extra = ` AND capsule_id = $${params.length}`;
      }
      const rows = await ctx.db.query<any>(`SELECT body FROM execution_receipts WHERE org_id = $1${extra} ORDER BY seq ASC LIMIT 5000`, params);
      const keys = await ctx.db.query<any>(`SELECT key_id, public_key FROM gateway_keys`);
      res.setHeader('content-disposition', `attachment; filename="vericordon-receipts-${new Date().toISOString().slice(0, 10)}.json"`);
      res.json({
        exportedAt: new Date().toISOString(),
        format: 'vericordon-receipts-v1',
        gatewayKeys: keys.rows.map((k) => ({ keyId: k.key_id, publicKey: k.public_key, algorithm: 'ed25519' })),
        receipts: rows.rows.map((x) => x.body),
      });
    }),
  );

  r.get(
    '/batches',
    asyncHandler(async (req, res) => {
      const { limit, offset, page } = parsePagination(req.query);
      const total = await ctx.db.one<any>(`SELECT COUNT(*)::int AS c FROM receipt_batches WHERE org_id = $1`, [req.auth!.orgId]);
      const rows = await ctx.db.query<any>(
        `SELECT id, merkle_root, from_seq, to_seq, leaf_count, status, tx_hash, block_number, chain_error, created_at, anchored_at
           FROM receipt_batches WHERE org_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
        [req.auth!.orgId, limit, offset],
      );
      res.json({
        batches: rows.rows.map((b) => ({
          id: b.id,
          merkleRoot: b.merkle_root,
          fromSeq: Number(b.from_seq),
          toSeq: Number(b.to_seq),
          leafCount: Number(b.leaf_count),
          status: b.status,
          txHash: b.tx_hash,
          blockNumber: b.block_number !== null ? Number(b.block_number) : null,
          chainError: b.chain_error,
          createdAt: toIso(b.created_at),
          anchoredAt: toIso(b.anchored_at),
        })),
        total: Number(total.c),
        page,
        limit,
      });
    }),
  );

  r.post(
    '/batches/:id/retry',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const result = await retryBatch(ctx, req.auth!.orgId, String(req.params.id));
      res.json(result);
    }),
  );

  r.post(
    '/anchor',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const result = await anchorPendingReceipts(ctx, req.auth!.orgId);
      res.json({ result });
    }),
  );

  /**
   * Standalone receipt verification. Works with receipts that are not in the
   * database (imported receipts), if a public key is supplied.
   */
  r.post(
    '/verify',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const receipt = b.receipt as SignedReceipt;
      if (!receipt || typeof receipt !== 'object') throw new HttpError(400, 'Field receipt is required', 'validation_error');
      const orgId = req.auth!.orgId;

      // The receipt must belong to this organisation (tenant isolation).
      if (receipt.orgId !== orgId) throw new HttpError(403, 'Receipt belongs to a different organisation', 'cross_tenant');

      let publicKey: string | null = typeof b.publicKey === 'string' && b.publicKey.trim() ? b.publicKey.trim() : null;
      if (!publicKey) publicKey = await getGatewayPublicKey(ctx, receipt.gatewayKeyId);
      const errors: string[] = [];
      let proof: MerkleProof | undefined;

      const stored = await ctx.db.one<any>(`SELECT receipt_id, body, batch_id FROM execution_receipts WHERE org_id = $1 AND receipt_id = $2`, [orgId, String(receipt.receiptId ?? '')]);
      if (!stored) {
        errors.push('Receipt was not found in this organisation ledger. Signature checks still run, but ledger and anchor checks are unavailable.');
      }

      if (!proof && typeof b.proof === 'object' && b.proof) proof = b.proof as MerkleProof;
      if (!proof && stored) {
        const p = await getReceiptProof(ctx, orgId, stored.receipt_id);
        if (p) proof = p.proof;
      }
      if (!publicKey) {
        errors.push(`No public key registered for gateway key id '${receipt.gatewayKeyId}'`);
      }

      const baseResult = verifyReceipt(receipt, publicKey ?? '', proof);

      // If a proof was computed from the ledger, also check the recomputed leaf against the proof.
      let ledgerMatch: boolean | null = null;
      if (stored) {
        const storedBody = typeof stored.body === 'string' ? JSON.parse(stored.body) : stored.body;
        // Compare everything except the signature (signature is deterministic for Ed25519, but compare full canonical).
        ledgerMatch = JSON.stringify(storedBody) === JSON.stringify(receipt);
        if (!ledgerMatch) errors.push('Imported receipt differs from the receipt stored in the ledger (tampered or a different receipt).');
      }

      let onChainRoot: boolean | null = null;
      let onChainProof: boolean | null = null;
      let batchInfo: any = null;
      if (proof) {
        if (stored) {
          const pInfo = await getReceiptProof(ctx, orgId, stored.receipt_id);
          batchInfo = pInfo ? { batchId: pInfo.batchId, merkleRoot: pInfo.merkleRoot, status: pInfo.status, txHash: pInfo.txHash, blockNumber: pInfo.blockNumber } : null;
          if (pInfo && pInfo.status === 'anchored') {
            const onChain = await ctx.chain.getBatchOnChain(pInfo.batchId);
            if (onChain) {
              onChainRoot = onChain.merkleRoot === pInfo.merkleRoot.toLowerCase();
              if (!onChainRoot) errors.push('On-chain Merkle root does not match the batch Merkle root');
              onChainProof = await ctx.chain.verifyLeafOnChain(pInfo.batchId, baseResult.checks.leafHash ?? '', proof.siblings.map((s) => s.hash));
              if (onChainProof === false) errors.push('On-chain Merkle inclusion proof failed');
            } else {
              errors.push('Batch is marked anchored but the on-chain batch could not be read');
            }
          }
        }
      }

      const valid = baseResult.valid && (ledgerMatch === null || ledgerMatch === true) && onChainRoot !== false && onChainProof !== false;
      res.json({
        valid,
        receiptId: receipt.receiptId,
        checks: {
          structure: baseResult.checks.structure,
          leafHash: baseResult.checks.leafHash,
          signature: baseResult.checks.signature,
          merkle: baseResult.checks.merkle,
          ledgerMatch,
          onChainRoot: onChainRoot ?? null,
          onChainProof: onChainProof ?? null,
        },
        errors,
        batch: batchInfo,
        proof: proof ?? null,
        publicKey: publicKey ?? null,
      });
    }),
  );

  r.get(
    '/:receiptId',
    asyncHandler(async (req, res) => {
      const row = await ctx.db.one<any>(
        `SELECT r.*, a.name AS agent_name, s.name AS server_name FROM execution_receipts r
           LEFT JOIN agents a ON a.id = r.agent_id LEFT JOIN mcp_servers s ON s.id = r.server_id
          WHERE r.receipt_id = $1 AND r.org_id = $2`,
        [req.params.receiptId, req.auth!.orgId],
      );
      if (!row) throw new HttpError(404, 'Receipt not found', 'not_found');
      const body = typeof row.body === 'string' ? JSON.parse(row.body) : row.body;
      const proof = await getReceiptProof(ctx, req.auth!.orgId, row.receipt_id);
      res.json({ receipt: body, meta: mapReceipt(row), proof });
    }),
  );

  return r;
}

export { parseJsonObject };
