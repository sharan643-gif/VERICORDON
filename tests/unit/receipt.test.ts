import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, getMerkleProof, receiptLeafHash as cryptoLeafHash, signCanonical } from '@vericordon/crypto';
import { verifyReceipt, verifyReceiptSignature, checkReceiptStructure, receiptLeafHash, verifyMerkleProof } from '@vericordon/receipt-verifier';
import type { SignedReceipt } from '@vericordon/shared';

const kp = generateKeyPair();
const otherKp = generateKeyPair();

function body(overrides: Record<string, unknown> = {}) {
  return {
    receiptId: 'rcpt_0123456789abcdef01234567',
    orgId: 'org_1',
    agentId: 'agt_1',
    capsuleId: 'cap_1',
    serverId: 'srv_1',
    toolName: 'read_file',
    operationCategory: 'filesystem.read' as const,
    decision: 'allow' as const,
    reason: 'Allowed by Task Capsule and policy',
    policyHash: 'a'.repeat(64),
    timestamp: '2026-01-01T00:00:00.000Z',
    nonce: 'req-0001',
    seq: 1,
    prevEventHash: '0'.repeat(64),
    resultHash: 'b'.repeat(64),
    argumentsHash: 'c'.repeat(64),
    gatewayKeyId: kp.keyId,
    ...overrides,
  };
}

function sign(b: Record<string, unknown>): SignedReceipt {
  const signature = signCanonical(b, kp.privateKey);
  return { ...b, signature, algorithm: 'ed25519' } as SignedReceipt;
}

test('valid signed receipt passes structure, signature and hash checks', () => {
  const receipt = sign(body());
  const res = verifyReceipt(receipt, kp.publicKey);
  assert.equal(res.valid, true);
  assert.deepEqual(res.errors, []);
  assert.equal(res.checks.structure, true);
  assert.equal(res.checks.signature, true);
  assert.equal(res.checks.merkle, null);
  assert.match(res.checks.leafHash ?? '', /^[0-9a-f]{64}$/);
  assert.equal(res.checks.leafHash, receiptLeafHash(receipt as unknown as Record<string, unknown>));
  assert.equal(res.checks.leafHash, cryptoLeafHash(receipt as unknown as Record<string, unknown>));
});

test('tampering with any receipt field breaks the signature', () => {
  const receipt = sign(body());
  for (const [field, value] of Object.entries({ reason: 'tampered', decision: 'deny', toolName: 'delete_repo', seq: 2, resultHash: 'd'.repeat(64) })) {
    const tampered = { ...receipt, [field]: value } as SignedReceipt;
    const res = verifyReceipt(tampered, kp.publicKey);
    assert.equal(res.valid, false, `tampering ${field} must invalidate the receipt`);
    assert.equal(res.checks.signature, false);
  }
});

test('a receipt signed by another key or verified with another public key is rejected', () => {
  const receipt = sign(body());
  assert.equal(verifyReceipt(receipt, otherKp.publicKey).valid, false);
  assert.equal(verifyReceiptSignature(receipt, otherKp.publicKey), false);

  const b = body({ gatewayKeyId: otherKp.keyId });
  const otherSig = signCanonical(b, otherKp.privateKey);
  const otherReceipt = { ...b, signature: otherSig, algorithm: 'ed25519' } as SignedReceipt;
  assert.equal(verifyReceipt(otherReceipt, otherKp.publicKey).valid, true);
  assert.equal(verifyReceipt(otherReceipt, kp.publicKey).valid, false);
});

test('missing required fields and wrong algorithm fail structure checks', () => {
  const receipt = sign(body());
  const { toolName: _omit, ...missing } = receipt as any;
  const res = verifyReceipt(missing as SignedReceipt, kp.publicKey);
  assert.equal(res.valid, false);
  assert.equal(res.checks.structure, false);
  assert.ok(res.errors.some((e) => e.includes('toolName')));

  const wrongAlg = { ...receipt, algorithm: 'none' } as any;
  assert.equal(checkReceiptStructure(wrongAlg).ok, false);
  const badDecision = { ...receipt, decision: 'maybe' } as any;
  assert.equal(checkReceiptStructure(badDecision).ok, false);
  assert.equal(checkReceiptStructure(null).ok, false);
});

test('Merkle inclusion proof verifies and binds the receipt content', () => {
  const receipts = [1, 2, 3, 4, 5].map((seq) => sign(body({ seq, receiptId: `rcpt_${String(seq).padStart(24, '0')}`, nonce: `req-${seq}` })));
  const leaves = receipts.map((r) => receiptLeafHash(r as unknown as Record<string, unknown>));
  for (let i = 0; i < receipts.length; i++) {
    const proof = getMerkleProof(leaves, i);
    assert.equal(verifyMerkleProof(proof), true);
    const res = verifyReceipt(receipts[i], kp.publicKey, proof);
    assert.equal(res.valid, true, `receipt ${i} should verify with its proof`);
    assert.equal(res.checks.merkle, true);

    // Proof for another leaf does not verify for this receipt.
    const otherProof = getMerkleProof(leaves, (i + 1) % receipts.length);
    const cross = verifyReceipt(receipts[i], kp.publicKey, otherProof);
    assert.equal(cross.valid, false);
    assert.equal(cross.checks.merkle, false);
  }
  // A modified receipt no longer matches its proof.
  const tampered = { ...receipts[0], reason: 'changed after signing' } as SignedReceipt;
  const res = verifyReceipt(tampered, kp.publicKey, getMerkleProof(leaves, 0));
  assert.equal(res.valid, false);
  assert.equal(res.checks.merkle, false);
  assert.equal(res.checks.signature, false);
});
