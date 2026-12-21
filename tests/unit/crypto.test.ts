import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  buildMerkleTree,
  decryptSecret,
  encryptSecret,
  generateKeyPair,
  getMerkleProof,
  hashPassword,
  hashToken,
  keyIdFromPublicKey,
  merkleRoot,
  receiptLeafHash,
  signCanonical,
  signMessage,
  verifyCanonical,
  verifyMerkleProof,
  verifyMessage,
  verifyPassword,
} from '@vericordon/crypto';
import { canonicalize, decodeToken, encodeToken } from '@vericordon/shared';

test('canonicalize sorts object keys recursively and keeps arrays ordered', () => {
  assert.equal(canonicalize({ b: 1, a: [2, { d: 4, c: 3 }] }), '{"a":[2,{"c":3,"d":4}],"b":1}');
  assert.equal(canonicalize({ z: undefined, a: 1 }), '{"a":1}');
  assert.equal(canonicalize({ a: NaN }), '{"a":null}');
  // Key insertion order must not change the canonical form.
  assert.equal(canonicalize({ x: 1, y: 2 }), canonicalize({ y: 2, x: 1 }));
});

test('Ed25519 sign and verify round trip; tampering and wrong keys fail', () => {
  const kp = generateKeyPair();
  const other = generateKeyPair();
  assert.match(kp.keyId, /^key_[0-9a-f]{16}$/);
  assert.equal(kp.keyId, keyIdFromPublicKey(kp.publicKey));

  const payload = { tool: 'read_file', args: { path: 'docs/README.md' }, n: 1 };
  const sig = signCanonical(payload, kp.privateKey);
  assert.equal(verifyCanonical(payload, sig, kp.publicKey), true);
  assert.equal(verifyCanonical({ ...payload, n: 2 }, sig, kp.publicKey), false);
  assert.equal(verifyCanonical(payload, sig, other.publicKey), false);
  assert.equal(verifyCanonical(payload, 'not-a-signature', kp.publicKey), false);
  assert.equal(verifyMessage('hello', signMessage('hello', kp.privateKey), kp.publicKey), true);
  assert.equal(verifyMessage('hello', signMessage('hello', kp.privateKey), 'not json'), false);
});

test('Merkle tree proofs verify for 1..9 leaves and reject tampering', () => {
  for (let n = 1; n <= 9; n++) {
    const leaves = Array.from({ length: n }, (_, i) => randomBytes(32).toString('hex'));
    const tree = buildMerkleTree(leaves);
    assert.equal(tree.root, merkleRoot(leaves));
    for (let i = 0; i < n; i++) {
      const proof = getMerkleProof(leaves, i);
      assert.equal(proof.leaf, leaves[i]);
      assert.equal(proof.totalLeaves, n);
      assert.equal(verifyMerkleProof(proof), true, `proof ${i} of ${n} should verify`);
      // Wrong root
      assert.equal(verifyMerkleProof({ ...proof, root: 'f'.repeat(64) }), false);
      // Wrong leaf
      assert.equal(verifyMerkleProof({ ...proof, leaf: 'e'.repeat(64) }), false);
      // Tampered sibling
      if (proof.siblings.length > 0) {
        const siblings = proof.siblings.map((s, idx) => (idx === 0 ? { ...s, hash: '0'.repeat(64) } : s));
        assert.equal(verifyMerkleProof({ ...proof, siblings }), false);
      }
    }
  }
  assert.throws(() => getMerkleProof(['aa'], 1), /out of range/);
  assert.equal(verifyMerkleProof({ leaf: 'aa', leafIndex: 5, siblings: [], root: 'aa', totalLeaves: 1 }), false);
});

test('receiptLeafHash binds every field except the signature', () => {
  const base = { receiptId: 'rcpt_1', decision: 'allow', reason: 'ok', signature: 'sig1' };
  const h1 = receiptLeafHash(base);
  assert.match(h1, /^[0-9a-f]{64}$/);
  assert.equal(receiptLeafHash({ ...base, signature: 'sig2' }), h1, 'signature is excluded from the leaf hash');
  assert.notEqual(receiptLeafHash({ ...base, decision: 'deny' }), h1);
  assert.notEqual(receiptLeafHash({ ...base, reason: 'changed' }), h1);
});

test('AES-256-GCM secret encryption round trip, wrong key and tamper fail', () => {
  const key = randomBytes(32).toString('hex');
  const otherKey = randomBytes(32).toString('hex');
  const secret = '{"headers":{"Authorization":"Bearer super-secret-token"}}';
  const enc = encryptSecret(secret, key);
  assert.match(enc, /^v1\./);
  assert.notEqual(enc, secret);
  assert.equal(decryptSecret(enc, key), secret);
  // Randomized IV: two encryptions differ.
  assert.notEqual(encryptSecret(secret, key), enc);
  assert.throws(() => decryptSecret(enc, otherKey));
  const parts = enc.split('.');
  const tampered = [parts[0], parts[1], parts[2], parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA')].join('.');
  assert.throws(() => decryptSecret(tampered, key));
  assert.throws(() => encryptSecret('x', 'too-short'));
});

test('scrypt password hashing uses a random salt and verifies', () => {
  const a = hashPassword('Correct-Horse-Battery-1');
  const b = hashPassword('Correct-Horse-Battery-1');
  assert.notEqual(a, b);
  assert.match(a, /^scrypt\$16384\$8\$1\$/);
  assert.equal(verifyPassword('Correct-Horse-Battery-1', a), true);
  assert.equal(verifyPassword('wrong-password', a), false);
  assert.equal(verifyPassword('x', 'garbage'), false);
});

test('capsule token encoding round trips and hashToken is stable', () => {
  const payload = { capsuleId: 'cap_1', allowedOperations: [{ toolName: 'read_file' }], maxExecutions: 3 };
  const token = encodeToken(payload, 'sig-value');
  assert.match(token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  const decoded = decodeToken<typeof payload>(token);
  assert.deepEqual(decoded, { payload, signature: 'sig-value' });
  assert.throws(() => decodeToken('not-a-token'));
  assert.equal(hashToken('abc'), hashToken('abc'));
  assert.notEqual(hashToken('abc'), hashToken('abd'));
});
