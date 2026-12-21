#!/usr/bin/env node
/**
 * VeriCordon STDIO-to-HTTP proxy.
 *
 * Bridges an MCP STDIO client (for example Claude Desktop) to the remote
 * VeriCordon security gateway. Every JSON-RPC message is forwarded over HTTP
 * to POST /mcp with the agent token, Task Capsule token and target server id.
 * Authorization is enforced by the gateway, never by this proxy.
 *
 * Environment:
 *   VERICORDON_GATEWAY_URL   default http://127.0.0.1:4010
 *   VERICORDON_AGENT_TOKEN   agent credential (vc_agt_...)
 *   VERICORDON_CAPSULE_TOKEN Task Capsule token (vc_cap_...)
 *   VERICORDON_SERVER_ID     target MCP server id
 */
import { randomUUID } from 'node:crypto';

const gatewayUrl = (process.env.VERICORDON_GATEWAY_URL ?? 'http://127.0.0.1:4010').replace(/\/$/, '');
const agentToken = process.env.VERICORDON_AGENT_TOKEN ?? '';
const capsuleToken = process.env.VERICORDON_CAPSULE_TOKEN ?? '';
const serverId = process.env.VERICORDON_SERVER_ID ?? '';

if (!agentToken || !capsuleToken || !serverId) {
  process.stderr.write('[vericordon-proxy] Missing VERICORDON_AGENT_TOKEN, VERICORDON_CAPSULE_TOKEN or VERICORDON_SERVER_ID\n');
  process.exit(1);
}

function send(msg: unknown) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function forward(msg: any) {
  const id = msg?.id;
  try {
    const res = await fetch(`${gatewayUrl}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Bearer ${agentToken}`,
        'x-vericordon-capsule': capsuleToken,
        'x-vericordon-server': serverId,
        'x-vericordon-request-id': 'stdio-' + randomUUID(),
      },
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(90000),
    });
    if (res.status === 202) return;
    const text = await res.text();
    if (!text) {
      if (id !== undefined) send({ jsonrpc: '2.0', id: id ?? null, error: { code: -32603, message: `Gateway returned HTTP ${res.status} with an empty body` } });
      return;
    }
    const parsed = JSON.parse(text);
    // Notifications never get a response.
    if (id === undefined && parsed?.error) {
      process.stderr.write(`[vericordon-proxy] gateway error: ${parsed.error.message}\n`);
      return;
    }
    if (id !== undefined) send(parsed);
  } catch (e: any) {
    process.stderr.write(`[vericordon-proxy] request failed: ${e?.message ?? e}\n`);
    if (id !== undefined) {
      send({ jsonrpc: '2.0', id: id ?? null, error: { code: -32003, message: `VeriCordon gateway unreachable (fail-closed): ${e?.message ?? 'network error'}` } });
    }
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  let idx: number;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON' } });
      continue;
    }
    void forward(msg);
  }
});
process.stdin.on('end', () => {
  setTimeout(() => process.exit(0), 250).unref();
});
process.stderr.write(`[vericordon-proxy] forwarding STDIO MCP messages to ${gatewayUrl}/mcp (server ${serverId})\n`);
