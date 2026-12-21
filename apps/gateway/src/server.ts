import express, { type Request, type Response } from 'express';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { canonicalize } from '@vericordon/shared';
import { loadGatewayConfig, type GatewayConfig } from './config';
import { UpstreamManager } from './upstream';

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, any>;
}

interface AuthorizeApiResult {
  decision: 'allow' | 'deny' | 'approval_required' | 'context';
  reason: string;
  violations: { rule: string; message: string; severity: string }[];
  receiptId?: string;
  approvalId?: string;
  operationHash?: string;
  approvalExpiresAt?: string;
  authorization?: { id: string; [k: string]: unknown };
  context?: { capsuleId: string; agentId: string; orgId: string; expiresAt: string; allowedOperations: { serverId: string; toolName: string }[] };
  errorCode?: string;
}

function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

function rpcError(id: string | number | null | undefined, code: number, message: string, data?: unknown) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

function rpcResult(id: string | number | null | undefined, result: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

class RateLimiter {
  private buckets = new Map<string, { count: number; resetAt: number }>();
  constructor(private windowMs: number, private max: number) {}
  allow(key: string): boolean {
    const now = Date.now();
    let b = this.buckets.get(key);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, b);
    }
    b.count++;
    return b.count <= this.max;
  }
}

export function createGateway(config: GatewayConfig) {
  const upstream = new UpstreamManager(config);
  const limiter = new RateLimiter(60_000, 300);

  async function apiCall<T>(path: string, body: unknown, timeoutMs = 20000): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${config.apiUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-token': config.internalToken },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();
      let parsed: any = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        /* non-JSON */
      }
      if (!res.ok) {
        const message = parsed?.error?.message ?? `HTTP ${res.status}`;
        throw new Error(`VeriCordon API error: ${message}`);
      }
      return parsed as T;
    } finally {
      clearTimeout(timer);
    }
  }

  interface Creds {
    agentToken: string;
    capsuleToken: string;
    serverId: string;
    requestIdHeader: string;
    approvalToken?: string;
  }

  function readCreds(req: Request): Creds | null {
    const auth = typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : '';
    const agentToken = String(req.headers['x-vericordon-agent-token'] ?? auth ?? '').trim();
    const capsuleToken = String(req.headers['x-vericordon-capsule'] ?? '').trim();
    const serverId = String(req.headers['x-vericordon-server'] ?? '').trim();
    const requestIdHeader = String(req.headers['x-vericordon-request-id'] ?? '').trim();
    const approvalToken = String(req.headers['x-vericordon-approval'] ?? '').trim() || undefined;
    if (!agentToken || !capsuleToken || !serverId) return null;
    if (!agentToken.startsWith('vc_agt_')) return null;
    return { agentToken, capsuleToken, serverId, requestIdHeader, approvalToken };
  }

  async function verifyContext(creds: Creds): Promise<{ ok: true; result: AuthorizeApiResult } | { ok: false; response: unknown }> {
    let auth: AuthorizeApiResult;
    try {
      auth = await apiCall<AuthorizeApiResult>('/internal/gateway/authorize', {
        method: 'context',
        agentToken: creds.agentToken,
        capsuleToken: creds.capsuleToken,
        serverId: creds.serverId,
      });
    } catch (e: any) {
      return { ok: false, response: rpcError(null, -32003, `VeriCordon authorization service unavailable (fail-closed): ${e?.message ?? 'error'}`) };
    }
    if (auth.decision !== 'context' || !auth.context) {
      return {
        ok: false,
        response: rpcError(null, -32003, `VeriCordon denied access: ${auth.reason}`, {
          decision: auth.decision,
          reason: auth.reason,
          errorCode: auth.errorCode,
        }),
      };
    }
    return { ok: true, result: auth };
  }

  async function handleRpc(req: Request, res: Response, msg: JsonRpcMessage): Promise<void> {
    const id = msg.id;
    res.setHeader('x-vericordon-gateway', 'vericordon');

    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      res.status(400).json(rpcError(id, -32600, 'Invalid JSON-RPC 2.0 request'));
      return;
    }
    const method = msg.method;

    // Notifications get no JSON-RPC response.
    if (method.startsWith('notifications/')) {
      res.status(202).end();
      return;
    }

    const creds = readCreds(req);
    if (!creds) {
      res.json(rpcError(id, -32001, 'Missing or malformed VeriCordon headers: provide an agent token (Authorization: Bearer vc_agt_... or x-vericordon-agent-token), x-vericordon-capsule and x-vericordon-server'));
      return;
    }
    if (!limiter.allow(sha256(creds.agentToken).slice(0, 16))) {
      res.json(rpcError(id, -32029, 'Rate limit exceeded for this agent'));
      return;
    }

    if (method === 'initialize') {
      const ctx = await verifyContext(creds);
      if (!ctx.ok) {
        res.json(ctx.response);
        return;
      }
      try {
        const client = await upstream.getClient(creds.serverId);
        const result = await client.request('initialize', msg.params ?? {}, 20000);
        res.json(rpcResult(id, result));
      } catch (e: any) {
        await upstream.reset(creds.serverId);
        res.json(rpcError(id, -32603, `Upstream MCP server error: ${e?.message ?? 'unknown error'}`));
      }
      return;
    }

    if (method === 'ping') {
      res.json(rpcResult(id, {}));
      return;
    }

    if (method === 'tools/list') {
      const ctx = await verifyContext(creds);
      if (!ctx.ok) {
        res.json(ctx.response);
        return;
      }
      try {
        const client = await upstream.getClient(creds.serverId);
        const result = await client.request<any>('tools/list', msg.params ?? {}, 20000);
        const allowed = new Set((ctx.result.context!.allowedOperations ?? []).filter((o) => o.serverId === creds.serverId).map((o) => o.toolName));
        const filtered = (result?.tools ?? []).filter((t: any) => allowed.has(String(t?.name)));
        res.json(rpcResult(id, { ...result, tools: filtered }));
      } catch (e: any) {
        await upstream.reset(creds.serverId);
        res.json(rpcError(id, -32603, `Upstream MCP server error: ${e?.message ?? 'unknown error'}`));
      }
      return;
    }

    if (method !== 'tools/call') {
      res.json(rpcError(id, -32601, `Method '${method}' is not allowed through the VeriCordon gateway`));
      return;
    }

    // ---- tools/call: full enforcement path ----
    const params = msg.params ?? {};
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? (params.arguments as Record<string, unknown>) : {};
    if (!toolName) {
      res.json(rpcError(id, -32602, 'Invalid params: tools/call requires a tool name'));
      return;
    }
    // Replay protection id: explicit header, or a deterministic value derived from the JSON-RPC id + call content.
    const requestId = creds.requestIdHeader || `rpc-${String(id ?? 'none')}-${sha256(canonicalize({ name: toolName, arguments: args })).slice(0, 32)}`;

    let auth: AuthorizeApiResult;
    try {
      auth = await apiCall<AuthorizeApiResult>('/internal/gateway/authorize', {
        method: 'tools/call',
        agentToken: creds.agentToken,
        capsuleToken: creds.capsuleToken,
        serverId: creds.serverId,
        requestId,
        toolName,
        arguments: args,
        approvalToken: creds.approvalToken,
      });
    } catch (e: any) {
      res.json(rpcError(id, -32003, `VeriCordon authorization service unavailable (fail-closed): ${e?.message ?? 'error'}`));
      return;
    }

    if (auth.decision === 'approval_required') {
      res.setHeader('x-vericordon-decision', 'approval_required');
      if (auth.receiptId) res.setHeader('x-vericordon-receipt-id', auth.receiptId);
      res.json(
        rpcError(id, -32003, `VeriCordon requires human approval before this operation can run. Approval request: ${auth.approvalId}. Approve it in the Approval Center, then retry with the approval token in x-vericordon-approval and a new request id.`, {
          decision: 'approval_required',
          reason: auth.reason,
          approvalId: auth.approvalId,
          operationHash: auth.operationHash,
          approvalExpiresAt: auth.approvalExpiresAt,
          receiptId: auth.receiptId,
          violations: auth.violations,
        }),
      );
      return;
    }
    if (auth.decision !== 'allow' || !auth.authorization) {
      res.setHeader('x-vericordon-decision', 'deny');
      if (auth.receiptId) res.setHeader('x-vericordon-receipt-id', auth.receiptId);
      res.json(
        rpcError(id, -32003, `VeriCordon denied the operation: ${auth.reason}`, {
          decision: 'deny',
          reason: auth.reason,
          receiptId: auth.receiptId,
          violations: auth.violations,
          errorCode: auth.errorCode,
        }),
      );
      return;
    }

    // Authorized: execute upstream, then complete the signed receipt.
    let result: unknown = null;
    let execError: string | null = null;
    try {
      const client = await upstream.getClient(creds.serverId);
      result = await client.callTool(toolName, args, 60000);
      if (result && typeof result === 'object' && (result as any).isError === true) {
        execError = 'Tool returned isError=true';
      }
    } catch (e: any) {
      execError = e?.message ?? 'Upstream execution failed';
      await upstream.reset(creds.serverId);
    }

    const resultHash = sha256(canonicalize(execError && result === null ? { error: execError } : result ?? null));
    let receiptId: string | undefined;
    try {
      const complete = await apiCall<{ receiptId: string }>('/internal/gateway/complete', {
        authorizationId: auth.authorization.id,
        resultHash,
        ok: !execError,
        error: execError ?? undefined,
      }, 15000);
      receiptId = complete.receiptId;
      if (receiptId) res.setHeader('x-vericordon-receipt-id', receiptId);
    } catch (e: any) {
      console.error('[gateway] failed to record completion receipt:', e?.message ?? e);
    }
    res.setHeader('x-vericordon-decision', 'allow');

    if (execError && result === null) {
      res.json(
        rpcError(id, -32603, `Upstream MCP server error: ${execError}`, {
          decision: 'allow',
          receiptId,
          executed: false,
        }),
      );
      return;
    }
    res.json(rpcResult(id, result));
  }

  const app = express();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const origin = req.headers.origin;
    if (origin && (origin === config.webOrigin || (config.nodeEnv !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'content-type, authorization, x-vericordon-agent-token, x-vericordon-capsule, x-vericordon-server, x-vericordon-request-id, x-vericordon-approval, mcp-session-id, mcp-protocol-version, accept',
    );
    res.setHeader('Access-Control-Expose-Headers', 'x-vericordon-receipt-id, x-vericordon-decision, mcp-session-id');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/health', async (_req, res) => {
    let apiReachable = false;
    try {
      const r = await fetch(`${config.apiUrl}/health`, { signal: AbortSignal.timeout(2000) });
      apiReachable = r.ok;
    } catch {
      apiReachable = false;
    }
    res.status(apiReachable ? 200 : 503).json({
      status: apiReachable ? 'ok' : 'degraded',
      service: 'vericordon-gateway',
      apiReachable,
      mode: 'gateway',
      note: 'All tool calls are mediated by the VeriCordon authorization API. If it is unreachable, calls are denied (fail-closed).',
    });
  });

  app.post(
    '/mcp',
    express.json({ limit: config.maxRequestBytes }),
    (req: Request, res: Response) => {
      void handleRpc(req, res, req.body as JsonRpcMessage).catch((e) => {
        console.error('[gateway] unhandled error:', e?.message ?? e);
        if (!res.headersSent) res.status(200).json(rpcError(req.body?.id, -32603, 'Internal gateway error'));
      });
    },
  );

  app.get('/mcp', (_req, res) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json(rpcError(null, -32000, 'Server-initiated SSE streams are not supported. Use POST /mcp with Streamable HTTP.'));
  });
  app.delete('/mcp', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  app.use((err: any, _req: Request, res: Response, _next: any) => {
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json(rpcError(null, -32700, 'Parse error: invalid JSON'));
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json(rpcError(null, -32600, 'Request body too large'));
      return;
    }
    console.error('[gateway] error:', err?.message ?? err);
    res.status(500).json(rpcError(null, -32603, 'Internal gateway error'));
  });

  return { app, upstream };
}

async function main() {
  const config = loadGatewayConfig();
  if (!config.internalToken) {
    console.error('[gateway] INTERNAL_SERVICE_TOKEN must be set in production');
    process.exit(1);
  }
  const { app, upstream } = createGateway(config);
  const server = createServer(app);
  server.listen(config.port, config.host, () => {
    console.log('');
    console.log('  VeriCordon MCP Security Gateway');
    console.log(`  Listening on   http://${config.host}:${config.port}`);
    console.log(`  MCP endpoint   http://${config.host}:${config.port}/mcp (Streamable HTTP)`);
    console.log(`  Authorization  ${config.apiUrl} (fail-closed)`);
    console.log('');
  });
  const shutdown = async (signal: string) => {
    console.log(`\n[gateway] ${signal} received, shutting down`);
    server.close();
    await upstream.closeAll().catch(() => undefined);
    setTimeout(() => process.exit(0), 200).unref();
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

const isMain = process.argv[1] && /server\.(ts|js)$/.test(process.argv[1]);
if (isMain) {
  main().catch((e) => {
    console.error('[gateway] fatal startup error:', e?.stack ?? e);
    process.exit(1);
  });
}
