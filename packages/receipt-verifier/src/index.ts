import { canonicalize, type MerkleProof, type SignedReceipt } from '@vericordon/shared';
import { receiptLeafHash, verifyMerkleProof, verifyMessage } from '@vericordon/crypto';

export { verifyMerkleProof };

export interface ReceiptVerificationResult {
  valid: boolean;
  checks: {
    structure: boolean;
    leafHash?: string;
    signature: boolean;
    merkle?: boolean | null;
    onChain?: boolean | null;
  };
  errors: string[];
}

const REQUIRED_FIELDS: (keyof SignedReceipt)[] = [
  'receiptId',
  'orgId',
  'agentId',
  'capsuleId',
  'serverId',
  'toolName',
  'operationCategory',
  'decision',
  'reason',
  'policyHash',
  'timestamp',
  'nonce',
  'seq',
  'prevEventHash',
  'resultHash',
  'argumentsHash',
  'gatewayKeyId',
  'signature',
];

export function checkReceiptStructure(receipt: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!receipt || typeof receipt !== 'object') return { ok: false, errors: ['Receipt is not an object'] };
  const r = receipt as Record<string, unknown>;
  for (const f of REQUIRED_FIELDS) {
    if (r[f] === undefined || r[f] === null || r[f] === '') errors.push(`Missing field: ${f}`);
  }
  if (r.algorithm !== 'ed25519') errors.push('algorithm must be "ed25519"');
  if (typeof r.seq !== 'number') errors.push('seq must be a number');
  if (!['allow', 'deny', 'approval_required'].includes(String(r.decision))) errors.push('decision is invalid');
  return { ok: errors.length === 0, errors };
}

/**
 * Verify a signed receipt. `publicKeyJwk` must be supplied by the verifier
 * (for example from a trusted key registry), never trusted from the receipt itself.
 */
export function verifyReceiptSignature(receipt: SignedReceipt, publicKeyJwk: string): boolean {
  try {
    const { signature, algorithm: _alg, ...body } = receipt;
    if (!signature) return false;
    return verifyMessage(canonicalize(body), signature, publicKeyJwk);
  } catch {
    return false;
  }
}

/**
 * Verify a signed receipt and, optionally, its Merkle inclusion proof.
 * The leaf hash is recomputed from the receipt itself, so any modification
 * to any field makes the proof fail.
 */
export function verifyReceipt(
  receipt: SignedReceipt,
  publicKeyJwk: string,
  proof?: MerkleProof,
): ReceiptVerificationResult {
  const errors: string[] = [];
  const struct = checkReceiptStructure(receipt);
  if (!struct.ok) errors.push(...struct.errors);

  const signatureOk = struct.ok && verifyReceiptSignature(receipt, publicKeyJwk);
  if (!signatureOk) errors.push('Receipt signature is invalid or the signing key does not match');

  const leafHash = receiptLeafHash(receipt as unknown as Record<string, unknown>);
  let merkle: boolean | undefined;
  if (proof) {
    if (proof.leaf !== leafHash) {
      merkle = false;
      errors.push('Receipt does not match the Merkle proof leaf (receipt was modified or proof belongs to another receipt)');
    } else if (!verifyMerkleProof(proof)) {
      merkle = false;
      errors.push('Merkle inclusion proof is invalid');
    } else {
      merkle = true;
    }
  }

  return {
    valid: struct.ok && signatureOk && (merkle === undefined || merkle === true),
    checks: { structure: struct.ok, leafHash, signature: signatureOk, merkle: merkle ?? null },
    errors,
  };
}

export { receiptLeafHash };
