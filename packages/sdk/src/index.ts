/**
 * VeriCordon developer SDK.
 *
 * Usage:
 *   const vc = new VeriCordonClient({ apiUrl, apiKey });
 *   const capsule = await vc.capsules.create({ ... });
 *   const gw = vc.gateway({ agentToken, capsuleToken: capsule.token, serverId });
 *   const res = await gw.callTool('read_file', { path: 'docs/README.md' });
 */
import { randomUUID } from 'node:crypto';
import {
  verifyMerkleProof,
  verifyReceiptSignature,
  verifyReceipt,
  receiptLeafHash,
  type ReceiptVerificationResult,
} from '@vericordon/receipt-verifier';
import type { ArgumentConstraint, CapsulePayload, MerkleProof, ResourceRules, SignedReceipt } from '@vericordon/shared';

export { verifyMerkleProof, verifyReceiptSignature, verifyReceipt, receiptLeafHash };
export type { ReceiptVerificationResult, SignedReceipt, MerkleProof, CapsulePayload };

export interface ClientOptions {
  apiUrl: string;
  /** API key (vc_live_...). Recommended for server-side integrations. */
  apiKey?: string;
  /** Session bearer token (used by the CLI after login). */
  sessionToken?: string;
  gatewayUrl?: string;
}

export class VeriCordonApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'VeriCordonApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface CapsulePermissionInput {
  serverId: string;
  toolName: string;
  resourceRules?: ResourceRules;
  argConstraints?: ArgumentConstraint[];
  requiresApproval?: boolean;
}

export interface CreateCapsuleInput {
  agentId: string;
  title: string;
  description?: string;
  permissions: CapsulePermissionInput[];
  forbiddenOperations?: { serverId: string; toolName: string }[];
  maxExecutions?: number;
  expiresInMinutes?: number;
  policyId?: string;
}

export interface GatewayCallSuccess {
  ok: true;
  result: unknown;
  decision: 'allow';
  receiptId: string | null;
}

export interface GatewayCallFailure {
  ok: false;
  decision: 'deny' | 'approval_required' | 'error';
  reason: string;
  code?: number;
  approvalId?: string;
  operationHash?: string;
  approvalExpiresAt?: string;
  receiptId?: string | null;
  violations?: { rule: string; message: string; severity: string }[];
  errorCode?: string;
}

export type GatewayCallResult = GatewayCallSuccess | GatewayCallFailure;

export interface GatewayClientOptions {
  gatewayUrl: string;
  agentToken: string;
  capsuleToken: string;
  serverId: string;
  approvalToken?: string;
}

/** Client for the VeriCordon MCP security gateway (Streamable HTTP JSON-RPC). */
export class VeriCordonGatewayClient {
  private nextId = 1;
  constructor(private opts: GatewayClientOptions) {}

  private async send(method: string, params: Record<string, unknown>, extraHeaders: Record<string, string> = {}, notification = false) {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
      authorization: `Bearer ${this.opts.agentToken}`,
      'x-vericordon-capsule': this.opts.capsuleToken,
      'x-vericordon-server': this.opts.serverId,
      ...extraHeaders,
    };
    if (this.opts.approvalToken) headers['x-vericordon-approval'] = this.opts.approvalToken;
    const body = { jsonrpc: '2.0', ...(notification ? {} : { id: this.nextId++ }), method, params };
    const res = await fetch(`${this.opts.gatewayUrl.replace(/\/$/, '')}/mcp`, { method: 'POST', headers, body: JSON.stringify(body) });
    if (res.status === 202) return { status: res.status, headers: res.headers, json: null as any };
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      throw new Error(`Gateway returned a non-JSON response (HTTP ${res.status})`);
    }
    return { status: res.status, headers: res.headers, json };
  }

  async initialize(): Promise<unknown> {
    const r = await this.send('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'vericordon-sdk', version: '0.1.0' },
    });
    if (r.json?.error) throw new VeriCordonApiError(403, 'gateway_denied', r.json.error.message, r.json.error.data);
    await this.send('notifications/initialized', {}, {}, true);
    return r.json?.result;
  }

  async listTools(): Promise<{ name: string; description?: string; inputSchema?: unknown }[]> {
    const r = await this.send('tools/list', {});
    if (r.json?.error) throw new VeriCordonApiError(403, 'gateway_denied', r.json.error.message, r.json.error.data);
    return r.json?.result?.tools ?? [];
  }

  /** Call a tool through the gateway. Returns a structured result instead of throwing on policy denial. */
  async callTool(
    name: string,
    args: Record<string, unknown> = {},
    opts: { approvalToken?: string; requestId?: string } = {},
  ): Promise<GatewayCallResult> {
    const extra: Record<string, string> = { 'x-vericordon-request-id': opts.requestId ?? `sdk-${randomUUID()}` };
    if (opts.approvalToken) extra['x-vericordon-approval'] = opts.approvalToken;
    let r;
    try {
      r = await this.send('tools/call', { name, arguments: args }, extra);
    } catch (e: any) {
      return { ok: false, decision: 'error', reason: `Gateway request failed: ${e?.message ?? 'network error'}` };
    }
    const receiptHeader = r.headers.get('x-vericordon-receipt-id');
    if (r.json?.error) {
      const data = r.json.error.data ?? {};
      const decision = data.decision === 'approval_required' ? 'approval_required' : data.decision === 'deny' ? 'deny' : 'error';
      return {
        ok: false,
        decision,
        reason: data.reason ?? r.json.error.message ?? 'Request failed',
        code: r.json.error.code,
        approvalId: data.approvalId,
        operationHash: data.operationHash,
        approvalExpiresAt: data.approvalExpiresAt,
        receiptId: data.receiptId ?? receiptHeader,
        violations: data.violations,
        errorCode: data.errorCode,
      };
    }
    return { ok: true, decision: 'allow', result: r.json?.result, receiptId: receiptHeader };
  }

  /** Raw JSON-RPC escape hatch. Only initialize, ping, tools/list and tools/call are permitted. */
  async request<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const r = await this.send(method, params);
    if (r.json?.error) throw new VeriCordonApiError(403, 'gateway_denied', r.json.error.message, r.json.error.data);
    return r.json?.result as T;
  }
}

/** Client for the VeriCordon management API. */
export class VeriCordonClient {
  readonly apiUrl: string;
  readonly gatewayUrl: string;
  private headers: Record<string, string>;

  constructor(private opts: ClientOptions) {
    this.apiUrl = opts.apiUrl.replace(/\/$/, '');
    this.gatewayUrl = (opts.gatewayUrl ?? 'http://localhost:4010').replace(/\/$/, '');
    if (!opts.apiKey && !opts.sessionToken) throw new Error('VeriCordonClient requires apiKey or sessionToken');
    this.headers = opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : { authorization: `Bearer ${opts.sessionToken}` };
  }

  async request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.apiUrl}/api/v1${path}`, {
      method,
      headers: { ...this.headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* ignore */
    }
    if (!res.ok) {
      throw new VeriCordonApiError(res.status, json?.error?.code ?? 'error', json?.error?.message ?? `HTTP ${res.status}`, json?.error?.details);
    }
    return json as T;
  }

  gateway(opts: { agentToken: string; capsuleToken: string; serverId: string; approvalToken?: string }): VeriCordonGatewayClient {
    return new VeriCordonGatewayClient({ gatewayUrl: this.gatewayUrl, ...opts });
  }

  agents = {
    list: () => this.request('GET', '/agents'),
    create: (input: { name: string; description?: string }) => this.request('POST', '/agents', input),
    get: (id: string) => this.request('GET', `/agents/${encodeURIComponent(id)}`),
    revoke: (id: string) => this.request('POST', `/agents/${encodeURIComponent(id)}/revoke`, {}),
    createCredential: (id: string, label = 'sdk') => this.request('POST', `/agents/${encodeURIComponent(id)}/credentials`, { label }),
    listCredentials: (id: string) => this.request('GET', `/agents/${encodeURIComponent(id)}/credentials`),
    revokeCredential: (id: string, credId: string) => this.request('DELETE', `/agents/${encodeURIComponent(id)}/credentials/${encodeURIComponent(credId)}`),
    activity: (id: string) => this.request('GET', `/agents/${encodeURIComponent(id)}/activity`),
  };

  mcpServers = {
    list: () => this.request('GET', '/mcp-servers'),
    create: (input: Record<string, unknown>) => this.request('POST', '/mcp-servers', input),
    get: (id: string) => this.request('GET', `/mcp-servers/${encodeURIComponent(id)}`),
    test: (id: string) => this.request('POST', `/mcp-servers/${encodeURIComponent(id)}/test`, {}),
    discover: (id: string) => this.request('POST', `/mcp-servers/${encodeURIComponent(id)}/discover`, {}),
    clientConfig: (id: string, client = 'generic') => this.request('GET', `/mcp-servers/${encodeURIComponent(id)}/client-config?client=${encodeURIComponent(client)}`),
  };

  capsules = {
    options: () => this.request('GET', '/capsules/options'),
    list: (params: Record<string, string | number> = {}) => {
      const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)] as [string, string])).toString();
      return this.request('GET', `/capsules${q ? `?${q}` : ''}`);
    },
    create: (input: CreateCapsuleInput) => this.request('POST', '/capsules', input),
    get: (id: string) => this.request('GET', `/capsules/${encodeURIComponent(id)}`),
    token: (id: string) => this.request('GET', `/capsules/${encodeURIComponent(id)}/token`),
    revoke: (id: string) => this.request('POST', `/capsules/${encodeURIComponent(id)}/revoke`, {}),
  };

  approvals = {
    list: (status = 'pending') => this.request('GET', `/approvals?status=${encodeURIComponent(status)}`),
    get: (id: string) => this.request('GET', `/approvals/${encodeURIComponent(id)}`),
    approve: (id: string, note = '') => this.request('POST', `/approvals/${encodeURIComponent(id)}/approve`, { note }),
    reject: (id: string, note = '') => this.request('POST', `/approvals/${encodeURIComponent(id)}/reject`, { note }),
  };

  receipts = {
    list: (params: Record<string, string | number> = {}) => {
      const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)] as [string, string])).toString();
      return this.request('GET', `/receipts${q ? `?${q}` : ''}`);
    },
    get: (receiptId: string) => this.request('GET', `/receipts/${encodeURIComponent(receiptId)}`),
    verify: (receipt: SignedReceipt, extra: { proof?: MerkleProof; publicKey?: string } = {}) => this.request('POST', '/receipts/verify', { receipt, ...extra }),
    batches: () => this.request('GET', '/receipts/batches'),
    anchor: () => this.request('POST', '/receipts/anchor', {}),
  };

  policies = {
    list: () => this.request('GET', '/policies'),
    get: (id: string) => this.request('GET', `/policies/${encodeURIComponent(id)}`),
    test: (id: string, input: Record<string, unknown>) => this.request('POST', `/policies/${encodeURIComponent(id)}/test`, input),
  };

  dashboard = {
    summary: () => this.request('GET', '/dashboard/summary'),
  };

  blockchain = {
    status: () => this.request('GET', '/blockchain/status'),
    transactions: () => this.request('GET', '/blockchain/transactions'),
  };
}

/** Helper: create a Task Capsule and return it with its signed token. */
export async function createTaskCapsule(client: VeriCordonClient, input: CreateCapsuleInput) {
  return client.capsules.create(input);
}

/** Verify a receipt offline using a trusted public key, with optional Merkle proof. */
export function verifyReceiptOffline(receipt: SignedReceipt, publicKeyJwk: string, proof?: MerkleProof): ReceiptVerificationResult {
  return verifyReceipt(receipt, publicKeyJwk, proof);
}
