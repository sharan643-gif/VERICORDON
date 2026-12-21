import { randomHex } from '@vericordon/shared';
import { getMerkleProof, merkleRoot, receiptLeafHash } from '@vericordon/crypto';
import type { AppContext } from '../context';

/**
 * Collect all un-batched 'allow' receipts for an org, build a Merkle tree and
 * anchor the root on-chain. Safe to call concurrently (per-org guard).
 */
export async function anchorPendingReceipts(ctx: AppContext, orgId: string): Promise<{ batchId: string; anchored: boolean; error?: string } | null> {
  if (ctx.anchoring.has(orgId)) return null;
  ctx.anchoring.add(orgId);
  try {
    const rows = await ctx.db.query<any>(
      `SELECT seq, receipt_id, body FROM execution_receipts
        WHERE org_id = $1 AND batch_id IS NULL AND decision = 'allow'
        ORDER BY seq ASC LIMIT 100`,
      [orgId],
    );
    if (rows.rows.length === 0) return null;
    const leaves = rows.rows.map((r) => receiptLeafHash(r.body));
    const root = merkleRoot(leaves);
    const batchId = 'bat_' + randomHex(10);
    const fromSeq = Number(rows.rows[0].seq);
    const toSeq = Number(rows.rows[rows.rows.length - 1].seq);
    const receiptIds = rows.rows.map((r) => r.receipt_id);

    await ctx.db.query(
      `INSERT INTO receipt_batches (id, org_id, merkle_root, from_seq, to_seq, leaf_count, leaves, receipt_ids, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending')`,
      [batchId, orgId, root, fromSeq, toSeq, leaves.length, JSON.stringify(leaves), JSON.stringify(receiptIds)],
    );
    // Mark receipts as belonging to this batch.
    await ctx.db.query(`UPDATE execution_receipts SET batch_id = $1 WHERE org_id = $2 AND receipt_id = ANY($3::text[])`, [
      batchId,
      orgId,
      receiptIds,
    ]);

    const res = await ctx.chain.anchorBatch(orgId, batchId, root, fromSeq, toSeq, leaves.length);
    if (res.status === 'confirmed') {
      await ctx.db.query(`UPDATE receipt_batches SET status = 'anchored', tx_hash = $2, block_number = $3, anchored_at = now(), chain_error = NULL WHERE id = $1`, [
        batchId,
        res.txHash,
        res.blockNumber,
      ]);
    } else if (res.status === 'submitted') {
      await ctx.db.query(`UPDATE receipt_batches SET status = 'pending', tx_hash = $2 WHERE id = $1`, [batchId, res.txHash]);
    } else {
      await ctx.db.query(`UPDATE receipt_batches SET status = 'failed', chain_error = $2 WHERE id = $1`, [batchId, res.error ?? 'Anchoring failed']);
    }
    ctx.hub.broadcast(orgId, { type: 'blockchain.updated', at: new Date().toISOString(), data: { kind: 'receipt_anchor', batchId, status: res.status, txHash: res.txHash } });
    return { batchId, anchored: res.status === 'confirmed', error: res.error ?? undefined };
  } finally {
    ctx.anchoring.delete(orgId);
  }
}

/** Retry a failed batch using the same Merkle root. */
export async function retryBatch(ctx: AppContext, orgId: string, batchId: string): Promise<{ anchored: boolean; error?: string }> {
  const batch = await ctx.db.one<any>(`SELECT * FROM receipt_batches WHERE id = $1 AND org_id = $2`, [batchId, orgId]);
  if (!batch) throw new Error('Batch not found');
  if (batch.status === 'anchored') return { anchored: true };
  const res = await ctx.chain.anchorBatch(orgId, batchId, batch.merkle_root, Number(batch.from_seq), Number(batch.to_seq), Number(batch.leaf_count));
  if (res.status === 'confirmed') {
    await ctx.db.query(`UPDATE receipt_batches SET status = 'anchored', tx_hash = $2, block_number = $3, anchored_at = now(), chain_error = NULL WHERE id = $1`, [
      batchId,
      res.txHash,
      res.blockNumber,
    ]);
    return { anchored: true };
  }
  await ctx.db.query(`UPDATE receipt_batches SET status = $2, chain_error = $3, tx_hash = COALESCE($4, tx_hash) WHERE id = $1`, [
    batchId,
    res.status === 'submitted' ? 'pending' : 'failed',
    res.error,
    res.txHash,
  ]);
  return { anchored: false, error: res.error ?? undefined };
}

export interface ReceiptProofResult {
  batchId: string;
  merkleRoot: string;
  status: string;
  txHash: string | null;
  blockNumber: number | null;
  proof: ReturnType<typeof getMerkleProof>;
}

/** Build a Merkle inclusion proof for a receipt. Returns null if the receipt is not batched. */
export async function getReceiptProof(ctx: AppContext, orgId: string, receiptId: string): Promise<ReceiptProofResult | null> {
  const receipt = await ctx.db.one<any>(`SELECT batch_id FROM execution_receipts WHERE org_id = $1 AND receipt_id = $2`, [orgId, receiptId]);
  if (!receipt?.batch_id) return null;
  const batch = await ctx.db.one<any>(`SELECT * FROM receipt_batches WHERE id = $1 AND org_id = $2`, [receipt.batch_id, orgId]);
  if (!batch) return null;
  const leaves: string[] = Array.isArray(batch.leaves) ? batch.leaves : JSON.parse(batch.leaves);
  const receiptIds: string[] = Array.isArray(batch.receipt_ids) ? batch.receipt_ids : JSON.parse(batch.receipt_ids);
  const index = receiptIds.indexOf(receiptId);
  if (index < 0) return null;
  const proof = getMerkleProof(leaves, index);
  return {
    batchId: batch.id,
    merkleRoot: batch.merkle_root,
    status: batch.status,
    txHash: batch.tx_hash,
    blockNumber: batch.block_number !== null && batch.block_number !== undefined ? Number(batch.block_number) : null,
    proof,
  };
}
