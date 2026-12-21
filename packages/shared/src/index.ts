/**
 * Shared primitives, constants, types and canonical serialization for VeriCordon.
 */

export const PRODUCT_NAME = 'VeriCordon';
export const TAGLINE = 'Every AI action deserves permission. Every permission deserves proof.';
export const API_VERSION = 'v1';

export const CAPSULE_PREFIX = 'vc_cap_';
export const AGENT_TOKEN_PREFIX = 'vc_agt_';
export const API_KEY_PREFIX = 'vc_live_';
export const RECEIPT_PREFIX = 'rcpt_';
export const APPROVAL_PREFIX = 'apr_';
export const EVENT_PREFIX = 'evt_';

export type Role = 'owner' | 'admin' | 'member' | 'viewer';
export const ROLE_RANK: Record<Role, number> = { viewer: 1, member: 2, admin: 3, owner: 4 };

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';
export const SEVERITY_RANK: Record<Severity, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export type Decision = 'allow' | 'deny' | 'approval_required';

export type OperationCategory =
  | 'filesystem.read'
  | 'filesystem.write'
  | 'filesystem.delete'
  | 'github.read'
  | 'github.write'
  | 'github.destructive'
  | 'database.read'
  | 'database.write'
  | 'database.destructive'
  | 'network.request'
  | 'shell.execute'
  | 'external_api'
  | 'sensitive_data'
  | 'other';

export interface ToolSelector {
  serverId: string;
  toolName: string;
}

export interface ResourceRules {
  paths?: string[];
  repositories?: string[];
  hosts?: string[];
  databases?: string[];
  [key: string]: unknown;
}

export interface ArgumentConstraint {
  /** Dot-path inside the tool arguments, e.g. "path" or "repo.name". */
  path: string;
  op: 'eq' | 'neq' | 'in' | 'not_in' | 'matches' | 'starts_with' | 'ends_with' | 'exists' | 'max_length' | 'lte' | 'gte';
  value?: unknown;
}

export interface CapsulePermission {
  serverId: string;
  toolName: string;
  resourceRules?: ResourceRules;
  argConstraints?: ArgumentConstraint[];
  requiresApproval?: boolean;
}

export interface CapsulePayload {
  v: 1;
  capsuleId: string;
  orgId: string;
  agentId: string;
  issuedBy: string;
  title: string;
  description?: string;
  allowedOperations: CapsulePermission[];
  forbiddenOperations: ToolSelector[];
  maxExecutions: number;
  createdAt: string;
  expiresAt: string;
  policyVersionId: string;
  policyHash: string;
  nonce: string;
  issuerKeyId: string;
}

export interface ReceiptBody {
  receiptId: string;
  orgId: string;
  agentId: string;
  capsuleId: string;
  serverId: string;
  toolName: string;
  operationCategory: OperationCategory;
  decision: Decision;
  reason: string;
  policyHash: string;
  timestamp: string;
  nonce: string;
  seq: number;
  prevEventHash: string;
  resultHash: string;
  argumentsHash: string;
  gatewayKeyId: string;
}

export interface SignedReceipt extends ReceiptBody {
  signature: string;
  algorithm: 'ed25519';
}

export interface MerkleProof {
  leaf: string;
  leafIndex: number;
  siblings: { hash: string; position: 'left' | 'right' }[];
  root: string;
  totalLeaves: number;
}

export interface TokenBundle<T> {
  payload: T;
  signature: string;
  algorithm: 'ed25519';
  keyId: string;
}

/** Deterministic JSON serialization (sorted object keys, no whitespace). */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) return 'null';
    if (typeof value === 'undefined') return 'null';
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((v) => canonicalize(v === undefined ? null : v)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined && typeof obj[k] !== 'function')
    .sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(obj[k])).join(',') + '}';
}

export function encodeToken<T>(payload: T, signature: string): string {
  return `${Buffer.from(canonicalize(payload), 'utf8').toString('base64url')}.${signature}`;
}

export function decodeToken<T>(token: string): { payload: T; signature: string } {
  const idx = token.indexOf('.');
  if (idx <= 0) throw new Error('Malformed token');
  const payloadJson = Buffer.from(token.slice(0, idx), 'base64url').toString('utf8');
  const payload = JSON.parse(payloadJson) as T;
  const signature = token.slice(idx + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(signature)) throw new Error('Malformed token signature');
  return { payload, signature };
}

export function randomId(prefix: string, bytes = 16): string {
  const hex = Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('hex');
  return `${prefix}${hex}`;
}

export function randomHex(bytes = 16): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('hex');
}

export function truncate(s: string, max = 64): string {
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}

export function isHighSeverity(sev: Severity): boolean {
  return SEVERITY_RANK[sev] >= SEVERITY_RANK.high;
}

/** Extract a value at a dot-path (e.g. "path" or "repo.name"). */
export function getPath(obj: unknown, path: string): unknown {
  const parts = path.split('.');
  let cur: any = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}
