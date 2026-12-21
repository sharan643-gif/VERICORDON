import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export const MCP_PROTOCOL_VERSION = '2025-06-18';

export interface McpServerConfig {
  transport: 'stdio' | 'http';
  command?: string | null;
  args?: string[] | null;
  env?: Record<string, string> | null;
  cwd?: string | null;
  url?: string | null;
  headers?: Record<string, string> | null;
  /** Optional container image. When set, STDIO servers are launched inside Docker instead of on the host. */
  containerImage?: string | null;
}

export interface DiscoveredTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpCallResult {
  content?: unknown[];
  isError?: boolean;
  [key: string]: unknown;
}

export class McpError extends Error {
  code: number;
  data?: unknown;
  constructor(message: string, code = -32000, data?: unknown) {
    super(message);
    this.name = 'McpError';
    this.code = code;
    this.data = data;
  }
}

export interface McpClient {
  readonly transport: 'stdio' | 'http';
  request<T = any>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>;
  notify(method: string, params?: Record<string, unknown>): Promise<void>;
  listTools(): Promise<DiscoveredTool[]>;
  callTool(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<McpCallResult>;
  close(): Promise<void>;
}

const DEFAULT_TIMEOUT = 20000;

// ---------------------------------------------------------------------------
// STDIO transport
// ---------------------------------------------------------------------------

class StdioMcpClient implements McpClient {
  readonly transport = 'stdio' as const;
  private child: ChildProcessWithoutNullStreams;
  private buffer = '';
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private stderrTail = '';
  private exited = false;

  constructor(config: McpServerConfig) {
    let command = config.command ?? '';
    let args = config.args ?? [];
    const spawnEnv: Record<string, string> = {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? process.env.USERPROFILE ?? '',
      SystemRoot: process.env.SystemRoot ?? '',
      TEMP: process.env.TEMP ?? '',
      TMP: process.env.TMP ?? '',
      ...(config.env ?? {}),
    };
    let useShell = process.platform === 'win32' && (/\.(cmd|bat)$/i.test(command) || !/\.[A-Za-z0-9]+$/.test(command));
    if (useShell && /\s/.test(command)) command = `"${command}"`;

    if (config.containerImage) {
      args = [
        'run',
        '--rm',
        '-i',
        '--network=none',
        '--memory=256m',
        '--pids-limit=128',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        config.containerImage,
        ...args,
      ];
      command = 'docker';
      useShell = false;
    }

    if (!command) throw new McpError('STDIO MCP server has no command configured');
    this.child = spawn(command, args, {
      cwd: config.cwd ?? undefined,
      env: spawnEnv as NodeJS.ProcessEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: useShell,
      windowsHide: true,
    });

    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => this.onData(chunk));
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2000);
    });
    this.child.on('error', (err) => {
      this.exited = true;
      this.failAll(new McpError(`STDIO server failed to start: ${err.message}`));
    });
    this.child.on('exit', (code, signal) => {
      this.exited = true;
      this.failAll(
        new McpError(
          `STDIO server exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})${this.stderrTail ? `: ${this.stderrTail.trim().slice(-300)}` : ''}`,
        ),
      );
    });
  }

  private failAll(err: Error) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  private onData(chunk: string) {
    this.buffer += chunk;
    let idx: number;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        continue; // Servers may print non-JSON diagnostics to stdout; ignore them.
      }
      if (msg && typeof msg.id === 'number' && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        clearTimeout(p.timer);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new McpError(String(msg.error.message ?? 'MCP error'), Number(msg.error.code ?? -32000), msg.error.data));
        else p.resolve(msg.result);
      }
    }
  }

  async notify(method: string, params?: Record<string, unknown>): Promise<void> {
    if (this.exited) return;
    try {
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params: params ?? {} }) + '\n');
    } catch {
      /* ignore */
    }
  }

  request<T = any>(method: string, params?: Record<string, unknown>, timeoutMs = DEFAULT_TIMEOUT): Promise<T> {
    if (this.exited) return Promise.reject(new McpError('STDIO server is not running'));
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params: params ?? {} });
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new McpError(`MCP request '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.child.stdin.write(payload + '\n');
      } catch (e: any) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new McpError(`Failed to write to STDIO server: ${e.message}`));
      }
    });
  }

  async listTools(): Promise<DiscoveredTool[]> {
    const tools: DiscoveredTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await this.request<any>('tools/list', cursor ? { cursor } : {});
      for (const t of res?.tools ?? []) {
        tools.push({ name: String(t.name), description: String(t.description ?? ''), inputSchema: t.inputSchema ?? {} });
      }
      cursor = res?.nextCursor;
      if (!cursor) break;
    }
    return tools;
  }

  callTool(name: string, args: Record<string, unknown>, timeoutMs = DEFAULT_TIMEOUT): Promise<McpCallResult> {
    return this.request<McpCallResult>('tools/call', { name, arguments: args }, timeoutMs);
  }

  async close(): Promise<void> {
    this.exited = true;
    this.failAll(new McpError('Client closed'));
    try {
      this.child.stdin.end();
      this.child.kill();
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Streamable HTTP transport
// ---------------------------------------------------------------------------

class HttpMcpClient implements McpClient {
  readonly transport = 'http' as const;
  private url: string;
  private headers: Record<string, string>;
  private sessionId: string | null = null;
  private nextId = 1;
  private protocolVersion = MCP_PROTOCOL_VERSION;

  constructor(config: McpServerConfig) {
    if (!config.url) throw new McpError('HTTP MCP server has no URL configured');
    let parsed: URL;
    try {
      parsed = new URL(config.url);
    } catch {
      throw new McpError('HTTP MCP server URL is invalid');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new McpError('MCP URL must use http or https');
    this.url = parsed.toString();
    this.headers = config.headers ?? {};
  }

  private buildHeaders(): Record<string, string> {
    const h: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': this.protocolVersion,
      ...this.headers,
    };
    if (this.sessionId) h['mcp-session-id'] = this.sessionId;
    return h;
  }

  private async post(body: unknown, timeoutMs = DEFAULT_TIMEOUT): Promise<{ status: number; contentType: string; text: string; sessionId: string | null }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const sid = res.headers.get('mcp-session-id');
      if (sid) this.sessionId = sid;
      const text = await res.text();
      return { status: res.status, contentType: res.headers.get('content-type') ?? '', text, sessionId: sid };
    } finally {
      clearTimeout(timer);
    }
  }

  private parseSse(text: string, id: number): any {
    let last: any = null;
    for (const block of text.split(/\r?\n\r?\n/)) {
      const dataLines = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim());
      if (dataLines.length === 0) continue;
      try {
        const msg = JSON.parse(dataLines.join('\n'));
        if (msg && msg.id === id) return msg;
        if (msg && msg.id === undefined) last = msg;
      } catch {
        /* ignore non-JSON events */
      }
    }
    return last;
  }

  async request<T = any>(method: string, params?: Record<string, unknown>, timeoutMs = DEFAULT_TIMEOUT): Promise<T> {
    const id = this.nextId++;
    try {
      const res = await this.post({ jsonrpc: '2.0', id, method, params: params ?? {} }, timeoutMs);
      if (res.status === 404 && this.sessionId) {
        // Session expired; reset and retry once.
        this.sessionId = null;
        return this.request<T>(method, params, timeoutMs);
      }
      if (res.status >= 400) {
        throw new McpError(`MCP HTTP server returned HTTP ${res.status}: ${res.text.slice(0, 300)}`);
      }
      let msg: any;
      if (res.contentType.includes('text/event-stream')) {
        msg = this.parseSse(res.text, id);
      } else {
        msg = res.text ? JSON.parse(res.text) : null;
      }
      if (!msg) throw new McpError(`MCP HTTP server returned an empty response for '${method}'`);
      if (msg.error) throw new McpError(String(msg.error.message ?? 'MCP error'), Number(msg.error.code ?? -32000), msg.error.data);
      return msg.result as T;
    } catch (e: any) {
      if (e instanceof McpError) throw e;
      if (e?.name === 'AbortError') throw new McpError(`MCP request '${method}' timed out after ${timeoutMs}ms`);
      throw new McpError(`MCP HTTP request failed: ${e?.message ?? String(e)}`);
    }
  }

  async notify(method: string, params?: Record<string, unknown>): Promise<void> {
    try {
      await this.post({ jsonrpc: '2.0', method, params: params ?? {} }, 10000);
    } catch {
      /* notifications are best-effort */
    }
  }

  async listTools(): Promise<DiscoveredTool[]> {
    const tools: DiscoveredTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await this.request<any>('tools/list', cursor ? { cursor } : {});
      for (const t of res?.tools ?? []) {
        tools.push({ name: String(t.name), description: String(t.description ?? ''), inputSchema: t.inputSchema ?? {} });
      }
      cursor = res?.nextCursor;
      if (!cursor) break;
    }
    return tools;
  }

  callTool(name: string, args: Record<string, unknown>, timeoutMs = DEFAULT_TIMEOUT): Promise<McpCallResult> {
    return this.request<McpCallResult>('tools/call', { name, arguments: args }, timeoutMs);
  }

  async close(): Promise<void> {
    if (this.sessionId) {
      try {
        await fetch(this.url, { method: 'DELETE', headers: this.buildHeaders() });
      } catch {
        /* ignore */
      }
    }
  }
}

/** Connect to an MCP server and complete the initialize handshake. */
export async function connectMcpServer(config: McpServerConfig, timeoutMs = DEFAULT_TIMEOUT): Promise<McpClient> {
  let client: McpClient;
  if (config.transport === 'stdio') {
    client = new StdioMcpClient(config);
  } else if (config.transport === 'http') {
    client = new HttpMcpClient(config);
  } else {
    throw new McpError(`Unsupported transport: ${String((config as any).transport)}`);
  }

  try {
    const init = await client.request<any>(
      'initialize',
      {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'vericordon', version: '0.1.0' },
      },
      timeoutMs,
    );
    await client.notify('notifications/initialized');
    void init;
    return client;
  } catch (e) {
    await client.close().catch(() => undefined);
    throw e;
  }
}

/** Convenience: connect, list tools, close. */
export async function discoverTools(config: McpServerConfig, timeoutMs = DEFAULT_TIMEOUT): Promise<DiscoveredTool[]> {
  const client = await connectMcpServer(config, timeoutMs);
  try {
    return await client.listTools();
  } finally {
    await client.close();
  }
}

export function newRequestId(): string {
  return randomUUID();
}
