import { Router } from 'express';
import type { AppContext } from '../context';
import { asyncHandler, requireInternal } from '../http';
import { authorizeGatewayCall, completeGatewayCall } from '../services/gateway';
import { serverConfigFromRow } from './mcp';

/**
 * Internal service endpoints used by the MCP security gateway.
 * Authenticated with the shared internal service token (X-Internal-Token).
 */
export function internalRoutes(ctx: AppContext): Router {
  const r = Router();
  r.use(requireInternal(ctx));

  r.post(
    '/gateway/authorize',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const result = await authorizeGatewayCall(ctx, {
        method: b.method === 'context' ? 'context' : 'tools/call',
        agentToken: String(b.agentToken ?? ''),
        capsuleToken: String(b.capsuleToken ?? ''),
        serverId: String(b.serverId ?? ''),
        requestId: typeof b.requestId === 'string' ? b.requestId : undefined,
        toolName: typeof b.toolName === 'string' ? b.toolName : undefined,
        arguments: b.arguments && typeof b.arguments === 'object' && !Array.isArray(b.arguments) ? b.arguments : {},
        approvalToken: typeof b.approvalToken === 'string' && b.approvalToken ? b.approvalToken : undefined,
      });
      res.json(result);
    }),
  );

  r.post(
    '/gateway/complete',
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const result = await completeGatewayCall(ctx, {
        authorizationId: String(b.authorizationId ?? ''),
        resultHash: typeof b.resultHash === 'string' ? b.resultHash : undefined,
        ok: b.ok === true,
        error: typeof b.error === 'string' ? b.error : undefined,
      });
      res.json(result);
    }),
  );

  // Decrypted MCP server connection config, used by the gateway to reach upstream servers.
  r.get(
    '/servers/:id',
    asyncHandler(async (req, res) => {
      const row = await ctx.db.one<any>(`SELECT * FROM mcp_servers WHERE id = $1`, [req.params.id]);
      if (!row) {
        res.status(404).json({ error: { code: 'not_found', message: 'MCP server not found' } });
        return;
      }
      res.json({ id: row.id, orgId: row.org_id, name: row.name, transport: row.transport, config: serverConfigFromRow(ctx, row) });
    }),
  );

  r.get(
    '/gateway-keys',
    asyncHandler(async (_req, res) => {
      const rows = await ctx.db.query<any>(`SELECT key_id, public_key, created_at FROM gateway_keys WHERE active = true`);
      res.json({ keys: rows.rows.map((k) => ({ keyId: k.key_id, publicKey: k.public_key, createdAt: k.created_at })) });
    }),
  );

  return r;
}
