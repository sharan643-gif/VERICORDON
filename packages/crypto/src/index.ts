import {
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
  generateKeyPairSync,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  scryptSync,
  timingSafeEqual,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from 'node:crypto';
import { canonicalize, type MerkleProof } from '@vericordon/shared';

export interface KeyPair {
  publicKey: string;
  privateKey: string;
  keyId: string;
}

/** Generate an Ed25519 key pair. Keys are stored as JWK JSON strings. */
export function generateKeyPair(): KeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  const priv = privateKey.export({ format: 'jwk' }) as Record<string, unknown>;
  const pubJson = JSON.stringify(pub);
  const privJson = JSON.stringify(priv);
  return { publicKey: pubJson, privateKey: privJson, keyId: keyIdFromPublicKey(pubJson) };
}

export function keyIdFromPublicKey(publicKeyJwk: string): string {
  return 'key_' + sha256Hex(publicKeyJwk).slice(0, 16);
}

function toPrivateKey(jwk: string): KeyObject {
  return createPrivateKey({ key: JSON.parse(jwk), format: 'jwk' });
}

function toPublicKey(jwk: string): KeyObject {
  return createPublicKey({ key: JSON.parse(jwk), format: 'jwk' });
}

/** Sign a UTF-8 message with Ed25519. Returns a base64url signature. */
export function signMessage(message: string | Buffer, privateKeyJwk: string): string {
  const key = toPrivateKey(privateKeyJwk);
  const data = typeof message === 'string' ? Buffer.from(message, 'utf8') : message;
  return cryptoSign(null, data, key).toString('base64url');
}

/** Verify an Ed25519 signature (base64url) over a UTF-8 message. Never throws. */
export function verifyMessage(message: string | Buffer, signature: string, publicKeyJwk: string): boolean {
  try {
    const key = toPublicKey(publicKeyJwk);
    const data = typeof message === 'string' ? Buffer.from(message, 'utf8') : message;
    const sig = Buffer.from(signature, 'base64url');
    if (sig.length !== 64) return false;
    return cryptoVerify(null, data, key, sig);
  } catch {
    return false;
  }
}

/** Sign a canonical JSON value. */
export function signCanonical(value: unknown, privateKeyJwk: string): string {
  return signMessage(canonicalize(value), privateKeyJwk);
}

export function verifyCanonical(value: unknown, signature: string, publicKeyJwk: string): boolean {
  return verifyMessage(canonicalize(value), signature, publicKeyJwk);
}

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function sha256Base64Url(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('base64url');
}

/** Hash a high-entropy token for at-rest storage. */
export function hashToken(token: string): string {
  return sha256Hex(token);
}

export function safeEqualHex(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    return ba.length === bb.length && timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

export function hmacHex(key: string, data: string): string {
  return createHmac('sha256', key).update(data).digest('hex');
}

// ---------------------------------------------------------------------------
// Symmetric encryption for stored secrets (AES-256-GCM)
// ---------------------------------------------------------------------------

export function parseMasterKey(masterKeyHex: string): Buffer {
  const key = Buffer.from(masterKeyHex.trim(), 'hex');
  if (key.length !== 32) {
    throw new Error('MASTER_KEY must be a 64-character hex string (32 bytes)');
  }
  return key;
}

/** Encrypt a UTF-8 string. Output format: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptSecret(plaintext: string, masterKeyHex: string): string {
  const key = parseMasterKey(masterKeyHex);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

export function decryptSecret(payload: string, masterKeyHex: string): string {
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Unsupported ciphertext format');
  const key = parseMasterKey(masterKeyHex);
  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const ct = Buffer.from(parts[3], 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

// ---------------------------------------------------------------------------
// Password hashing (scrypt)
// ---------------------------------------------------------------------------

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const n = 16384;
  const derived = scryptSync(password, salt, 64, { N: n, r: 8, p: 1 });
  return `scrypt$${n}$8$1$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, nStr, rStr, pStr, saltB64, hashB64] = stored.split('$');
    if (scheme !== 'scrypt') return false;
    const salt = Buffer.from(saltB64, 'base64url');
    const expected = Buffer.from(hashB64, 'base64url');
    const derived = scryptSync(password, salt, expected.length, {
      N: Number(nStr),
      r: Number(rStr),
      p: Number(pStr),
    });
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Merkle tree (SHA-256, sorted pairs)
// ---------------------------------------------------------------------------

function merkleParent(a: string, b: string): string {
  const [left, right] = a <= b ? [a, b] : [b, a];
  // Hash the raw concatenated bytes so the tree matches the on-chain ReceiptAnchor.verifyLeaf.
  return createHash('sha256').update(Buffer.from(left, 'hex')).update(Buffer.from(right, 'hex')).digest('hex');
}

export interface MerkleTree {
  root: string;
  leaves: string[];
  layers: string[][];
}

export function buildMerkleTree(leaves: string[]): MerkleTree {
  if (leaves.length === 0) {
    return { root: sha256Hex(''), leaves: [], layers: [[]] };
  }
  const layers: string[][] = [leaves.slice()];
  let current = leaves.slice();
  while (current.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < current.length; i += 2) {
      const a = current[i];
      const b = i + 1 < current.length ? current[i + 1] : current[i];
      next.push(merkleParent(a, b));
    }
    layers.push(next);
    current = next;
  }
  return { root: current[0], leaves: leaves.slice(), layers };
}

export function merkleRoot(leaves: string[]): string {
  return buildMerkleTree(leaves).root;
}

export function getMerkleProof(leaves: string[], index: number): MerkleProof {
  if (index < 0 || index >= leaves.length) throw new Error('Leaf index out of range');
  const tree = buildMerkleTree(leaves);
  const siblings: MerkleProof['siblings'] = [];
  let idx = index;
  for (let level = 0; level < tree.layers.length - 1; level++) {
    const layer = tree.layers[level];
    const isRight = idx % 2 === 1;
    const siblingIdx = isRight ? idx - 1 : idx + 1;
    const siblingHash = siblingIdx < layer.length ? layer[siblingIdx] : layer[idx];
    siblings.push({ hash: siblingHash, position: isRight ? 'left' : 'right' });
    idx = Math.floor(idx / 2);
  }
  return {
    leaf: leaves[index],
    leafIndex: index,
    siblings,
    root: tree.root,
    totalLeaves: leaves.length,
  };
}

export function verifyMerkleProof(proof: MerkleProof): boolean {
  if (!proof || typeof proof.leaf !== 'string' || typeof proof.root !== 'string') return false;
  if (proof.leafIndex < 0 || proof.leafIndex >= proof.totalLeaves) return false;
  let hash = proof.leaf;
  for (const sib of proof.siblings) {
    if (!sib || typeof sib.hash !== 'string') return false;
    hash = sib.position === 'left' ? merkleParent(sib.hash, hash) : merkleParent(hash, sib.hash);
  }
  return hash === proof.root;
}

/**
 * Merkle leaf for a receipt: sha256 of the canonical receipt without its signature.
 * This binds the full signed content deterministically.
 */
export function receiptLeafHash(signedReceipt: Record<string, unknown>): string {
  const { signature: _sig, ...body } = signedReceipt;
  return sha256Hex(canonicalize(body));
}
