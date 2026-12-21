import { canonicalize, randomHex, RECEIPT_PREFIX, type Decision, type OperationCategory, type SignedReceipt } from '@vericordon/shared';
import { sha256Hex, signCanonical } from '@vericordon/crypto';
import type { AppContext } from '../context';
import { ensureGatewayKey } from '../context';

export interface CreateReceiptInput {
  orgId: string;
  agentId: string;
  capsuleId: string;
  serverId: string;
  toolName: string;
  operationCategory: OperationCategory;
  decision: Decision;
  reason: string;
  policyHash: string;
  nonce: string;
  resultHash?: string;
  argumentsHash?: string;
  requestId?: string | null;
}

/**
 * Create and sign a receipt, extending the per-organisation hash chain.
 * Calls for the same org are serialised so seq and prevEventHash stay consistent.
 */
export async function createReceipt(ctx: AppContext, input: CreateReceiptInput): Promise<SignedReceipt> {
  const previous = ctx.receiptLocks.get(input.orgId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => (release = resolve));
  ctx.receiptLocks.set(input.orgId, previous.then(() => current));
  await previous.catch(() => undefined);
  try {
    const gatewayKey = await ensureGatewayKey(ctx);
    const prevRow = await ctx.db.one<any>(
      `SELECT seq, body FROM execution_receipts WHERE org_id = $1 ORDER BY seq DESC LIMIT 1`,
      [input.orgId],
    );
    const prevEventHash = prevRow ? sha256Hex(canonicalize(prevRow.body)) : '0'.repeat(64);
    const seqRow = await ctx.db.one<{ seq: string | number }>(
      `SELECT nextval(pg_get_serial_sequence('execution_receipts', 'seq')) AS seq`,
    );
    const seq = Number(seqRow!.seq);

    // Every receipt must commit to a result. Early denials (replay, approval, revocation, budget, etc.)
    // do not produce a tool result, so they commit to the canonical blocked marker. An empty resultHash
    // would make the signed receipt fail its own structure check during verification.
    const resultHash = input.resultHash ?? (input.decision === 'deny' ? sha256Hex(canonicalize({ blocked: true })) : '');

    const body = {
      receiptId: RECEIPT_PREFIX + randomHex(12),
      orgId: input.orgId,
      agentId: input.agentId,
      capsuleId: input.capsuleId,
      serverId: input.serverId,
      toolName: input.toolName,
      operationCategory: input.operationCategory,
      decision: input.decision,
      reason: input.reason,
      policyHash: input.policyHash,
      timestamp: new Date().toISOString(),
      nonce: input.nonce,
      seq,
      prevEventHash,
      resultHash,
      argumentsHash: input.argumentsHash ?? '',
      gatewayKeyId: gatewayKey.keyId,
    };
    const signature = signCanonical(body, gatewayKey.privateKey);
    const signed: SignedReceipt = { ...body, signature, algorithm: 'ed25519' };

    await ctx.db.query(
      `INSERT INTO execution_receipts
        (seq, receipt_id, org_id, agent_id, capsule_id, server_id, tool_name, operation_category, decision, reason,
         policy_hash, timestamp, nonce, prev_hash, result_hash, arguments_hash, gateway_key_id, signature, body, request_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
      [
        seq,
        signed.receiptId,
        input.orgId,
        input.agentId,
        input.capsuleId,
        input.serverId,
        input.toolName,
        input.operationCategory,
        input.decision,
        input.reason,
        input.policyHash,
        signed.timestamp,
        input.nonce,
        prevEventHash,
        signed.resultHash,
        signed.argumentsHash,
        gatewayKey.keyId,
        signature,
        JSON.stringify(signed),
        input.requestId ?? null,
      ],
    );

    ctx.hub.broadcast(input.orgId, {
      type: 'receipt.created',
      at: new Date().toISOString(),
      data: { receiptId: signed.receiptId, decision: signed.decision, toolName: signed.toolName, agentId: signed.agentId },
    });

    // Anchor asynchronously; enforcement never depends on blockchain availability.
    if (signed.decision === 'allow') {
      void (async () => {
        try {
          const { anchorPendingReceipts } = await import('./anchor');
          await anchorPendingReceipts(ctx, input.orgId);
        } catch (e) {
          console.error('[anchor]', (e as Error).message);
        }
      })();
    }
    return signed;
  } finally {
    release();
  }
}

export function resultHashOf(value: unknown): string {
  return sha256Hex(typeof value === 'string' ? value : canonicalize(value ?? null));
}
