import { connectMcpServer, type McpClient, type McpServerConfig } from '@vericordon/mcp-adapters';
import type { GatewayConfig } from './config';

interface ServerInfo {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  config: McpServerConfig;
}

interface Pooled {
  client: McpClient | null;
  lastUsed: number;
  connecting: Promise<McpClient> | null;
}

/**
 * Resolves upstream MCP server configuration from the API and pools live
 * connections. Upstream servers are only ever reached through this process.
 */
export class UpstreamManager {
  private serverCache = new Map<string, { info: ServerInfo; fetchedAt: number }>();
  private pool = new Map<string, Pooled>();

  constructor(private config: GatewayConfig) {}

  private headers(): Record<string, string> {
    return { 'x-internal-token': this.config.internalToken, accept: 'application/json' };
  }

  async getServer(serverId: string): Promise<ServerInfo> {
    const cached = this.serverCache.get(serverId);
    if (cached && Date.now() - cached.fetchedAt < 30_000) return cached.info;
    const res = await fetch(`${this.config.apiUrl}/internal/servers/${encodeURIComponent(serverId)}`, { headers: this.headers() });
    if (res.status === 404) throw new Error('Unknown MCP server');
    if (!res.ok) throw new Error(`Failed to load MCP server configuration (HTTP ${res.status})`);
    const info = (await res.json()) as ServerInfo;
    this.serverCache.set(serverId, { info, fetchedAt: Date.now() });
    return info;
  }

  async getClient(serverId: string): Promise<McpClient> {
    const info = await this.getServer(serverId);
    let entry = this.pool.get(serverId);
    if (!entry) {
      entry = { client: null, lastUsed: Date.now(), connecting: null };
      this.pool.set(serverId, entry);
    }
    if (entry.client) {
      entry.lastUsed = Date.now();
      return entry.client;
    }
    if (entry.connecting) return entry.connecting;
    entry.connecting = (async () => {
      try {
        // For STDIO, connectMcpServer spawns the configured process. When containerImage is set,
        // the process runs inside Docker with network disabled (see mcp-adapters).
        const client = await connectMcpServer(info.config, 20000);
        entry!.client = client;
        entry!.lastUsed = Date.now();
        return client;
      } finally {
        entry!.connecting = null;
      }
    })();
    try {
      return await entry.connecting;
    } catch (e) {
      this.pool.delete(serverId);
      throw e;
    }
  }

  /** Drop a pooled connection (for example after an upstream failure). */
  async reset(serverId: string): Promise<void> {
    const entry = this.pool.get(serverId);
    if (!entry) return;
    this.pool.delete(serverId);
    if (entry.client) await entry.client.close().catch(() => undefined);
  }

  async closeAll(): Promise<void> {
    for (const [id] of this.pool) await this.reset(id);
  }
}
