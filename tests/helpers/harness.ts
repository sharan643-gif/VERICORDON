/**
 * Test harness: starts a real API process (embedded test database + OPA binary)
 * and a real gateway process on free ports with an isolated data directory.
 * Tests never connect to the production Supabase project.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const MOCK_MCP = resolve(REPO_ROOT, 'tests/fixtures/mock-mcp-server.mjs');
export const INTERNAL_TOKEN = 'vc_test_internal_token';
export const TEST_RUNS_DIR = resolve(REPO_ROOT, 'data/test-runs');

export function resolveOpaBin(): string | null {
  const candidates = [process.env.OPA_BIN, resolve(REPO_ROOT, '.tools/bin/opa.exe'), resolve(REPO_ROOT, '.tools/bin/opa')];
  for (const c of candidates) if (c && existsSync(c)) return c;
  return null;
}

export async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(check: () => Promise<boolean>, timeoutMs: number, label: string, logs?: () => string): Promise<void> {
  const start = Date.now();
  let lastError = '';
  while (Date.now() - start < timeoutMs) {
    try {
      if (await check()) return;
    } catch (e: any) {
      lastError = e?.message ?? String(e);
    }
    await sleep(150);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}${lastError ? ` (${lastError})` : ''}${logs ? `\n--- logs ---\n${logs().slice(-2000)}` : ''}`);
}

function killTree(child: ChildProcess | null): Promise<void> {
  return new Promise((resolveKill) => {
    if (!child || child.exitCode !== null || !child.pid) return resolveKill();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolveKill();
    };
    child.once('exit', finish);
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      child.kill('SIGTERM');
      setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          /* ignore */
        }
      }, 1500).unref();
    }
    setTimeout(finish, 4000).unref();
  });
}

export interface ApiClientOptions {
  cookie?: string;
  csrf?: string;
  bearer?: string;
}

export interface ApiResponse<T = any> {
  status: number;
  body: T;
  text: string;
}

export class TestStack {
  readonly dataDir: string;
  readonly token: string;
  apiUrl = '';
  gatewayUrl = '';
  apiPort = 0;
  gatewayPort = 0;
  private apiProc: ChildProcess | null = null;
  private gatewayProc: ChildProcess | null = null;
  private apiLog = '';
  private gatewayLog = '';
  private apiEnv: Record<string, string> = {};
  cookie = '';
  csrf = '';

  constructor(name: string, opts: { keepData?: boolean } = {}) {
    mkdirSync(TEST_RUNS_DIR, { recursive: true });
    this.dataDir = resolve(TEST_RUNS_DIR, `${name}-${randomBytes(4).toString('hex')}`);
    mkdirSync(this.dataDir, { recursive: true });
    this.token = INTERNAL_TOKEN;
    this.keepData = Boolean(opts.keepData);
  }
  private keepData: boolean;

  /** Environment for the API process. Chain is disabled (empty addresses) unless overridden. */
  private baseApiEnv(): Record<string, string> {
    const env: Record<string, string> = { ...(process.env as Record<string, string>) };
    // Remove inherited settings that could leak into the hermetic test stack.
    delete env.MASTER_KEY;
    delete env.DATABASE_URL;
    delete env.SUPABASE_URL;
    delete env.SUPABASE_ANON_KEY;
    delete env.SUPABASE_SERVICE_ROLE_KEY;
    delete env.OPA_URL;
    delete env.GEMINI_API_KEY;
    delete env.GATEWAY_PUBLIC_URL;
    delete env.CHAIN_RELAYER_PRIVATE_KEY;
    delete env.DEPLOYER_PRIVATE_KEY;
    delete env.CHAIN_ID;
    delete env.CHAIN_RPC_URL;
    delete env.RPC_URL;
    return {
      ...env,
      NODE_ENV: 'test',
      // Test-only embedded database; Supabase is used in all real environments.
      VERICORDON_TEST_EMBEDDED_DB: '1',
      HOST: '127.0.0.1',
      VERICORDON_DATA_DIR: this.dataDir,
      INTERNAL_SERVICE_TOKEN: this.token,
      WEB_ORIGIN: 'http://localhost:5173',
      OPA_BIN: resolveOpaBin() ?? resolve(REPO_ROOT, '.tools/bin/opa.exe'),
      // Empty addresses disable on-chain commitments for hermetic tests.
      REGISTRY_ADDRESS: '',
      REVOCATION_REGISTRY_ADDRESS: '',
      RECEIPT_ANCHOR_ADDRESS: '',
    };
  }

  async startApi(extraEnv: Record<string, string> = {}): Promise<void> {
    this.apiPort = await freePort();
    this.apiUrl = `http://127.0.0.1:${this.apiPort}`;
    const env = { ...this.baseApiEnv(), ...extraEnv, PORT: String(this.apiPort) };
    const proc = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/server.ts'], {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.apiProc = proc;
    this.apiLog = '';
    proc.stdout?.on('data', (d) => (this.apiLog += d.toString()));
    proc.stderr?.on('data', (d) => (this.apiLog += d.toString()));
    await waitFor(
      async () => {
        const res = await fetch(`${this.apiUrl}/health`);
        return res.ok;
      },
      30000,
      'API /health',
      () => this.apiLog,
    );
  }

  async stopApi(): Promise<void> {
    await killTree(this.apiProc);
    this.apiProc = null;
  }

  async startGateway(extraEnv: Record<string, string> = {}): Promise<void> {
    this.gatewayPort = await freePort();
    this.gatewayUrl = `http://127.0.0.1:${this.gatewayPort}`;
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      NODE_ENV: 'test',
      GATEWAY_HOST: '127.0.0.1',
      GATEWAY_PORT: String(this.gatewayPort),
      VERICORDON_API_URL: this.apiUrl,
      INTERNAL_SERVICE_TOKEN: this.token,
      WEB_ORIGIN: 'http://localhost:5173',
      ...extraEnv,
    };
    const proc = spawn(process.execPath, ['--import', 'tsx', 'apps/gateway/src/server.ts'], {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.gatewayProc = proc;
    this.gatewayLog = '';
    proc.stdout?.on('data', (d) => (this.gatewayLog += d.toString()));
    proc.stderr?.on('data', (d) => (this.gatewayLog += d.toString()));
    await waitFor(
      async () => {
        const res = await fetch(`${this.gatewayUrl}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        return res.status > 0;
      },
      20000,
      'gateway /mcp',
      () => this.gatewayLog,
    );
  }

  async stopGateway(): Promise<void> {
    await killTree(this.gatewayProc);
    this.gatewayProc = null;
  }

  async start(extraApiEnv: Record<string, string> = {}): Promise<void> {
    await this.startApi(extraApiEnv);
    await this.startGateway();
  }

  async stop(): Promise<void> {
    await this.stopGateway();
    await this.stopApi();
    if (!this.keepData) {
      await sleep(250);
      try {
        rmSync(this.dataDir, { recursive: true, force: true });
      } catch {
        /* PGlite may still hold files briefly on Windows */
      }
    }
  }

  getLogs(): string {
    return `API:\n${this.apiLog}\nGATEWAY:\n${this.gatewayLog}`;
  }

  /** Call the management API. Uses the stack's current session cookie + CSRF unless overridden. */
  async api<T = any>(method: string, path: string, body?: unknown, opts: ApiClientOptions = {}): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    // Bearer requests must not silently carry the stack's session cookie unless a test passes one explicitly.
    const cookie = opts.cookie !== undefined ? opts.cookie : opts.bearer ? '' : this.cookie;
    const csrf = opts.csrf !== undefined ? opts.csrf : opts.bearer ? '' : this.csrf;
    if (cookie) headers.cookie = cookie;
    if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
    else if (csrf && method !== 'GET' && method !== 'HEAD') headers['x-csrf-token'] = csrf;
    const res = await fetch(`${this.apiUrl}/api/v1${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON */
    }
    return { status: res.status, body: json, text };
  }

  /** Register a fresh organisation and make it the active session for this stack. */
  async register(overrides: Partial<{ email: string; password: string; name: string; orgName: string }> = {}): Promise<{ email: string; password: string; orgId: string; userId: string; csrfToken: string; cookie: string }> {
    const suffix = randomBytes(5).toString('hex');
    const input = {
      email: overrides.email ?? `t-${suffix}@example.com`,
      password: overrides.password ?? 'Test-Password-12345',
      name: overrides.name ?? 'Test User',
      orgName: overrides.orgName ?? `Test Org ${suffix}`,
    };
    const res = await fetch(`${this.apiUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`register failed: ${res.status} ${text}`);
    const json = JSON.parse(text);
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter((c): c is string => Boolean(c));
    const cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
    this.cookie = cookie;
    this.csrf = json.csrfToken;
    return { ...input, orgId: json.org.id, userId: json.user.id, csrfToken: json.csrfToken, cookie };
  }

  /** Send one JSON-RPC request through the real gateway process. */
  async rpc(
    method: string,
    params: unknown,
    creds: { agentToken: string; capsuleToken: string; serverId: string; requestId?: string; approvalToken?: string; omit?: ('agent' | 'capsule' | 'server')[] },
    rpcId: number | string = 1,
  ): Promise<{ status: number; headers: Headers; body: any }> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const omit = creds.omit ?? [];
    if (!omit.includes('agent')) headers.authorization = `Bearer ${creds.agentToken}`;
    if (!omit.includes('capsule')) headers['x-vericordon-capsule'] = creds.capsuleToken;
    if (!omit.includes('server')) headers['x-vericordon-server'] = creds.serverId;
    if (creds.requestId) headers['x-vericordon-request-id'] = creds.requestId;
    if (creds.approvalToken) headers['x-vericordon-approval'] = creds.approvalToken;
    const res = await fetch(`${this.gatewayUrl}/mcp`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: rpcId, method, params }),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* ignore */
    }
    return { status: res.status, headers: res.headers, body: json };
  }
}

/** Extract a human readable gateway decision from a JSON-RPC response. */
export function rpcDecision(r: { body: any }): { ok: boolean; decision: string; receiptId?: string; approvalId?: string; reason?: string; code?: number } {
  if (r.body?.error) {
    const d = r.body.error.data ?? {};
    return {
      ok: false,
      decision: d.decision ?? 'error',
      receiptId: d.receiptId,
      approvalId: d.approvalId,
      reason: d.reason ?? r.body.error.message,
      code: r.body.error.code,
    };
  }
  return { ok: true, decision: 'allow' };
}
