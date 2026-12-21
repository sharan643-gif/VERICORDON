import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { canonicalize, randomHex, type CapsulePayload } from '@vericordon/shared';
import { encryptSecret, decryptSecret, sha256Hex } from '@vericordon/crypto';
import { connectMcpServer, discoverTools, type DiscoveredTool, type McpServerConfig } from '@vericordon/mcp-adapters';
import type { AppContext } from '../context';
import { audit } from '../context';
import { HttpError, asyncHandler, optionalString, parseJsonArray, parseJsonObject, requireRole, requireString } from '../http';
import { hashToolSchema } from '../services/security-intel';

function mapServer(row: any) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    transport: row.transport,
    command: row.command,
    args: parseJsonArray(row.args),
    envKeys: parseJsonArray(row.env_keys),
    cwd: row.cwd,
    url: row.url,
    headerKeys: parseJsonArray(row.header_keys),
    containerImage: row.container_image,
    status: row.status,
    healthStatus: row.health_status,
    lastHealthAt: row.last_health_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    toolCount: row.tool_count !== undefined ? Number(row.tool_count) : undefined,
  };
}

export function serverConfigFromRow(ctx: AppContext, row: any): McpServerConfig {
  const env = row.env_enc ? (JSON.parse(decryptSecret(row.env_enc, ctx.config.masterKey)) as Record<string, string>) : {};
  const headers = row.headers_enc ? (JSON.parse(decryptSecret(row.headers_enc, ctx.config.masterKey)) as Record<string, string>) : {};
  return {
    transport: row.transport,
    command: row.command,
    args: parseJsonArray<string>(row.args),
    env,
    cwd: row.cwd,
    url: row.url,
    headers,
    containerImage: row.container_image,
  };
}

async function recordSchemaEvent(ctx: AppContext, orgId: string, serverId: string, toolName: string, approvedHash: string, newHash: string) {
  const id = 'evt_' + randomHex(10);
  await ctx.db.query(
    `INSERT INTO security_events (id, org_id, server_id, tool_name, finding_id, category, severity, detection_source, title, description, evidence, remediation, enforcement_result)
     VALUES ($1,$2,$3,$4,'vc.tool.schema_changed','tool_schema_change','high','schema-hash-comparison',$5,$6,$7,$8,'blocked')`,
    [
      id,
      orgId,
      serverId,
      toolName,
      `Tool schema changed for '${toolName}'`,
      'The discovered input schema no longer matches the approved schema hash. Calls to this tool are blocked until the change is reviewed and approved.',
      JSON.stringify({ toolName, approvedSchemaHash: approvedHash, newSchemaHash: newHash }),
      'Inspect the new schema, then approve it on the MCP integration page if the change is expected.',
    ],
  );
  ctx.hub.broadcast(orgId, { type: 'security.event', at: new Date().toISOString(), data: { id, category: 'tool_schema_change', severity: 'high' } });
}

export function mcpRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get(
    '/',
    asyncHandler(async (req, res) => {
      const rows = await ctx.db.query<any>(
        `SELECT s.*, (SELECT COUNT(*)::int FROM mcp_tools t WHERE t.server_id = s.id) AS tool_count
           FROM mcp_servers s WHERE s.org_id = $1 ORDER BY s.created_at DESC`,
        [req.auth!.orgId],
      );
      res.json({ servers: rows.rows.map(mapServer) });
    }),
  );

  r.post(
    '/',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const name = requireString(b, 'name', 80).trim();
      const transport = requireString(b, 'transport', 10);
      if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,79}$/.test(name)) throw new HttpError(400, 'Server name must be 2-80 characters: letters, numbers, spaces, . _ -', 'validation_error');
      if (transport !== 'stdio' && transport !== 'http') throw new HttpError(400, "Transport must be 'stdio' or 'http'", 'validation_error');
      const dup = await ctx.db.one(`SELECT 1 FROM mcp_servers WHERE org_id = $1 AND name = $2`, [req.auth!.orgId, name]);
      if (dup) throw new HttpError(409, 'An MCP server with this name already exists', 'duplicate');

      const description = optionalString(b, 'description', 500) ?? '';
      let command: string | null = null;
      let args: string[] = [];
      let cwd: string | null = null;
      let url: string | null = null;
      let containerImage: string | null = null;
      let envEnc: string | null = null;
      let envKeys: string[] = [];
      let headersEnc: string | null = null;
      let headerKeys: string[] = [];

      if (transport === 'stdio') {
        command = requireString(b, 'command', 300).trim();
        if (b.args !== undefined) {
          if (!Array.isArray(b.args) || b.args.some((x: unknown) => typeof x !== 'string')) throw new HttpError(400, 'Field args must be an array of strings', 'validation_error');
          args = b.args as string[];
        }
        cwd = optionalString(b, 'cwd', 500) ?? null;
        containerImage = optionalString(b, 'containerImage', 300) ?? null;
        const env = parseJsonObject<Record<string, unknown>>(b.env ?? {});
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(env)) if (typeof v === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) clean[k] = v;
        if (Object.keys(clean).length > 0) {
          envEnc = encryptSecret(JSON.stringify(clean), ctx.config.masterKey);
          envKeys = Object.keys(clean);
        }
      } else {
        url = requireString(b, 'url', 2000).trim();
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          throw new HttpError(400, 'URL is not valid', 'validation_error');
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new HttpError(400, 'URL must use http or https', 'validation_error');
        const headers = parseJsonObject<Record<string, unknown>>(b.headers ?? {});
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(headers)) if (typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(k)) clean[k] = v;
        if (Object.keys(clean).length > 0) {
          headersEnc = encryptSecret(JSON.stringify(clean), ctx.config.masterKey);
          headerKeys = Object.keys(clean);
        }
      }

      const id = 'srv_' + randomHex(8);
      await ctx.db.query(
        `INSERT INTO mcp_servers (id, org_id, name, description, transport, command, args, env_enc, env_keys, cwd, url, headers_enc, header_keys, container_image)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [id, req.auth!.orgId, name, description, transport, command, JSON.stringify(args), envEnc, JSON.stringify(envKeys), cwd, url, headersEnc, JSON.stringify(headerKeys), containerImage],
      );
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'mcp_server.register', targetType: 'mcp_server', targetId: id, metadata: { name, transport } });
      const row = await ctx.db.one<any>(`SELECT * FROM mcp_servers WHERE id = $1`, [id]);
      res.status(201).json({ server: mapServer(row) });
    }),
  );

  r.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const row = await ctx.db.one<any>(`SELECT * FROM mcp_servers WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!row) throw new HttpError(404, 'MCP server not found', 'not_found');
      const tools = await ctx.db.query<any>(`SELECT * FROM mcp_tools WHERE server_id = $1 ORDER BY name ASC`, [row.id]);
      res.json({
        server: mapServer(row),
        tools: tools.rows.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          inputSchema: t.input_schema,
          schemaHash: t.schema_hash,
          approvedSchemaHash: t.approved_schema_hash,
          approved: Boolean(t.approved_schema_hash) && t.approved_schema_hash === t.schema_hash,
          changed: Boolean(t.approved_schema_hash) && t.approved_schema_hash !== t.schema_hash,
          version: t.version,
          firstSeenAt: t.first_seen_at,
          lastSeenAt: t.last_seen_at,
        })),
      });
    }),
  );

  r.patch(
    '/:id',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const row = await ctx.db.one<any>(`SELECT * FROM mcp_servers WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!row) throw new HttpError(404, 'MCP server not found', 'not_found');
      const b = req.body ?? {};
      const description = optionalString(b, 'description', 500);
      if (description !== undefined) await ctx.db.query(`UPDATE mcp_servers SET description = $2, updated_at = now() WHERE id = $1`, [row.id, description]);
      if (b.containerImage !== undefined) {
        const img = optionalString(b, 'containerImage', 300) ?? null;
        await ctx.db.query(`UPDATE mcp_servers SET container_image = $2, updated_at = now() WHERE id = $1`, [row.id, img]);
      }
      if (b.url !== undefined && row.transport === 'http') {
        const url = String(b.url ?? '');
        try {
          const u = new URL(url);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
        } catch {
          throw new HttpError(400, 'URL is not valid', 'validation_error');
        }
        await ctx.db.query(`UPDATE mcp_servers SET url = $2, updated_at = now() WHERE id = $1`, [row.id, url]);
      }
      if (row.transport === 'http' && b.headers && typeof b.headers === 'object') {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(b.headers as Record<string, unknown>)) if (typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(k)) clean[k] = v;
        await ctx.db.query(`UPDATE mcp_servers SET headers_enc = $2, header_keys = $3, updated_at = now() WHERE id = $1`, [
          row.id,
          Object.keys(clean).length ? encryptSecret(JSON.stringify(clean), ctx.config.masterKey) : null,
          JSON.stringify(Object.keys(clean)),
        ]);
      }
      const updated = await ctx.db.one<any>(`SELECT * FROM mcp_servers WHERE id = $1`, [row.id]);
      res.json({ server: mapServer(updated) });
    }),
  );

  r.delete(
    '/:id',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const row = await ctx.db.one<any>(`SELECT * FROM mcp_servers WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!row) throw new HttpError(404, 'MCP server not found', 'not_found');
      const active = await ctx.db.one<any>(
        `SELECT COUNT(*)::int AS c FROM task_capsules c JOIN capsule_permissions p ON p.capsule_id = c.id
          WHERE c.org_id = $1 AND c.status = 'active' AND p.server_id = $2`,
        [req.auth!.orgId, row.id],
      );
      if (Number(active.c) > 0) throw new HttpError(409, 'Revoke active Task Capsules that use this server first', 'in_use');
      await ctx.db.query(`DELETE FROM mcp_servers WHERE id = $1`, [row.id]);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'mcp_server.delete', targetType: 'mcp_server', targetId: row.id });
      res.json({ ok: true });
    }),
  );

  // Connection test: connect, initialize, list tools. Does not persist tools.
  r.post(
    '/:id/test',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const row = await ctx.db.one<any>(`SELECT * FROM mcp_servers WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!row) throw new HttpError(404, 'MCP server not found', 'not_found');
      const started = Date.now();
      try {
        const tools = await discoverTools(serverConfigFromRow(ctx, row), 15000);
        const latency = Date.now() - started;
        await ctx.db.query(`UPDATE mcp_servers SET health_status = 'healthy', last_health_at = now(), last_error = NULL, status = CASE WHEN status = 'unconfigured' THEN 'configured' ELSE status END, updated_at = now() WHERE id = $1`, [row.id]);
        res.json({ ok: true, latencyMs: latency, toolCount: tools.length, tools: tools.map((t) => ({ name: t.name, description: t.description })) });
      } catch (e: any) {
        const latency = Date.now() - started;
        const message = e?.message ?? 'Connection failed';
        await ctx.db.query(`UPDATE mcp_servers SET health_status = 'unhealthy', last_health_at = now(), last_error = $2, updated_at = now() WHERE id = $1`, [row.id, String(message).slice(0, 500)]);
        res.status(200).json({ ok: false, latencyMs: latency, error: message });
      }
    }),
  );

  // Discover tools and store schemas.
  r.post(
    '/:id/discover',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const row = await ctx.db.one<any>(`SELECT * FROM mcp_servers WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!row) throw new HttpError(404, 'MCP server not found', 'not_found');
      let discovered: DiscoveredTool[];
      try {
        discovered = await discoverTools(serverConfigFromRow(ctx, row), 15000);
      } catch (e: any) {
        await ctx.db.query(`UPDATE mcp_servers SET health_status = 'unhealthy', last_health_at = now(), last_error = $2 WHERE id = $1`, [row.id, String(e?.message ?? 'Discovery failed').slice(0, 500)]);
        throw new HttpError(502, `Could not discover tools: ${e?.message ?? 'connection failed'}`, 'mcp_unreachable');
      }
      let added = 0;
      let changed = 0;
      let unchanged = 0;
      for (const t of discovered) {
        const schemaHash = hashToolSchema(t.inputSchema);
        const existing = await ctx.db.one<any>(`SELECT * FROM mcp_tools WHERE server_id = $1 AND name = $2`, [row.id, t.name]);
        if (!existing) {
          await ctx.db.query(
            `INSERT INTO mcp_tools (id, org_id, server_id, name, description, input_schema, schema_hash, approved_schema_hash, version)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$7,1)`,
            ['tol_' + randomHex(8), req.auth!.orgId, row.id, t.name, t.description ?? '', JSON.stringify(t.inputSchema ?? {}), schemaHash],
          );
          added++;
        } else if (existing.approved_schema_hash && existing.schema_hash !== schemaHash) {
          await ctx.db.query(
            `UPDATE mcp_tools SET description = $2, input_schema = $3, schema_hash = $4, version = version + 1, last_seen_at = now() WHERE id = $1`,
            [existing.id, t.description ?? '', JSON.stringify(t.inputSchema ?? {}), schemaHash],
          );
          await recordSchemaEvent(ctx, req.auth!.orgId, row.id, t.name, existing.approved_schema_hash, schemaHash);
          changed++;
        } else {
          await ctx.db.query(`UPDATE mcp_tools SET description = $2, input_schema = $3, schema_hash = $4, approved_schema_hash = COALESCE(approved_schema_hash, $4), last_seen_at = now() WHERE id = $1`, [
            existing.id,
            t.description ?? '',
            JSON.stringify(t.inputSchema ?? {}),
            schemaHash,
          ]);
          unchanged++;
        }
      }
      await ctx.db.query(`UPDATE mcp_servers SET health_status = 'healthy', last_health_at = now(), last_error = NULL, status = 'connected', updated_at = now() WHERE id = $1`, [row.id]);
      // Remove tools that no longer exist on the server.
      const names = discovered.map((t) => t.name);
      if (names.length > 0) {
        await ctx.db.query(`DELETE FROM mcp_tools WHERE server_id = $1 AND NOT (name = ANY($2::text[]))`, [row.id, names]);
      } else {
        await ctx.db.query(`DELETE FROM mcp_tools WHERE server_id = $1`, [row.id]);
      }
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'mcp_server.discover', targetType: 'mcp_server', targetId: row.id, metadata: { added, changed, unchanged } });
      res.json({ ok: true, discovered: discovered.length, added, changed, unchanged });
    }),
  );

  r.post(
    '/:id/tools/:toolId/approve',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const tool = await ctx.db.one<any>(`SELECT * FROM mcp_tools WHERE id = $1 AND server_id = $2 AND org_id = $3`, [req.params.toolId, req.params.id, req.auth!.orgId]);
      if (!tool) throw new HttpError(404, 'Tool not found', 'not_found');
      await ctx.db.query(`UPDATE mcp_tools SET approved_schema_hash = schema_hash WHERE id = $1`, [tool.id]);
      await audit(ctx, { orgId: req.auth!.orgId, actorType: 'user', actorId: req.auth!.userId, action: 'mcp_tool.approve_schema', targetType: 'mcp_tool', targetId: tool.id, metadata: { schemaHash: tool.schema_hash } });
      res.json({ ok: true });
    }),
  );

  // Client configuration generators.
  r.get(
    '/:id/client-config',
    asyncHandler(async (req, res) => {
      const row = await ctx.db.one<any>(`SELECT * FROM mcp_servers WHERE id = $1 AND org_id = $2`, [req.params.id, req.auth!.orgId]);
      if (!row) throw new HttpError(404, 'MCP server not found', 'not_found');
      const client = String(req.query.client ?? 'generic');
      const gatewayUrl = process.env.GATEWAY_PUBLIC_URL ?? 'http://localhost:4010';
      const mcpUrl = `${gatewayUrl.replace(/\/$/, '')}/mcp`;
      const key = row.name.replace(/[^A-Za-z0-9_-]+/g, '-').toLowerCase();

      const headerTemplate = {
        Authorization: 'Bearer ${VERICORDON_AGENT_TOKEN}',
        'x-vericordon-capsule': '${VERICORDON_CAPSULE_TOKEN}',
        'x-vericordon-server': row.id,
        'x-vericordon-request-id': '${VERICORDON_REQUEST_ID}',
      };

      let config: unknown;
      let notes: string[];
      if (client === 'claude-desktop' || client === 'stdio-proxy') {
        config = {
          mcpServers: {
            [key]: {
              command: 'vericordon',
              args: ['mcp', 'proxy', '--server', row.id],
              env: {
                VERICORDON_GATEWAY_URL: gatewayUrl,
                VERICORDON_AGENT_TOKEN: '<your agent token>',
                VERICORDON_CAPSULE_TOKEN: '<your Task Capsule token>',
              },
            },
          },
        };
        notes = [
          'Claude Desktop starts MCP servers over STDIO. The VeriCordon stdio proxy forwards every JSON-RPC message to the remote security gateway, where policy is enforced.',
          'Install the CLI first: npm run build && npm link (from the repository root), or run it with: npx tsx cli/src/index.ts mcp proxy --server ' + row.id,
          'The proxy does not isolate the local process. Use the gateway with HTTP servers or container isolation for stronger guarantees.',
        ];
      } else if (client === 'vscode') {
        config = {
          servers: {
            [key]: {
              type: 'http',
              url: mcpUrl,
              headers: headerTemplate,
            },
          },
          inputs: [],
        };
        notes = [
          'Add this to .vscode/mcp.json. VS Code prompts for the ${input:...} values when a server starts.',
          'Replace the placeholder headers with real agent token and Task Capsule token values using VS Code input variables if you prefer prompts.',
        ];
      } else if (client === 'cursor') {
        config = { mcpServers: { [key]: { url: mcpUrl, headers: headerTemplate } } };
        notes = ['Add this to ~/.cursor/mcp.json or .cursor/mcp.json. Replace the placeholder header values with your agent token and Task Capsule token.'];
      } else if (client === 'claude-code') {
        config = {
          mcpServers: {
            [key]: { type: 'http', url: mcpUrl, headers: headerTemplate },
          },
        };
        notes = ['Add this to .mcp.json (project scope) or ~/.claude.json (user scope). Streaming HTTP transport is required.'];
      } else {
        config = {
          mcpServers: {
            [key]: {
              type: 'http',
              url: mcpUrl,
              headers: headerTemplate,
            },
          },
        };
        notes = [
          'Generic Streamable HTTP MCP client configuration. The client must support custom headers and the Streamable HTTP transport.',
          'The headers identify the agent, the Task Capsule and the target server. The security gateway validates all three on every request.',
          'A new x-vericordon-request-id value is required for each tool call (replay protection).',
        ];
      }
      res.json({ client, server: { id: row.id, name: row.name }, gatewayUrl, mcpUrl, config, notes });
    }),
  );

  return r;
}

/** Used by the capsule wizard to show allowed tool selectors for an org. */
export async function listOrgTools(ctx: AppContext, orgId: string): Promise<any[]> {
  const rows = await ctx.db.query<any>(
    `SELECT t.id, t.server_id, t.name, t.description, t.input_schema, t.schema_hash, t.approved_schema_hash, t.version, s.name AS server_name, s.transport
       FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id WHERE t.org_id = $1 ORDER BY s.name, t.name`,
    [orgId],
  );
  return rows.rows.map((t) => ({
    id: t.id,
    serverId: t.server_id,
    serverName: t.server_name,
    transport: t.transport,
    name: t.name,
    description: t.description,
    inputSchema: t.input_schema,
    schemaHash: t.schema_hash,
    approved: Boolean(t.approved_schema_hash) && t.approved_schema_hash === t.schema_hash,
    version: t.version,
  }));
}

export function capsuleSigningMessage(payload: CapsulePayload): string {
  return canonicalize(payload);
}

export function schemaDigest(schema: unknown): string {
  return sha256Hex(canonicalize(schema ?? {}));
}
