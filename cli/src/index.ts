#!/usr/bin/env node
import { Command } from 'commander';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { VeriCordonClient, VeriCordonApiError, verifyReceiptOffline } from '@vericordon/sdk';
import type { ArgumentConstraint, MerkleProof, SignedReceipt } from '@vericordon/shared';
import { verifyMerkleProof, receiptLeafHash } from '@vericordon/receipt-verifier';

const VERSION = '0.1.0';
const LOCAL_CONFIG = resolve(process.cwd(), '.vericordon.json');
const CRED_DIR = resolve(homedir(), '.vericordon');
const CRED_FILE = resolve(CRED_DIR, 'credentials.json');

interface LocalConfig {
  apiUrl?: string;
  gatewayUrl?: string;
}
interface Credentials {
  apiUrl?: string;
  token?: string;
  apiKey?: string;
  user?: { id: string; email: string; name: string };
  org?: { id: string; name: string };
}

function readJson<T>(file: string): T | null {
  try {
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

function getConfig(): { apiUrl: string; gatewayUrl: string } {
  const local = readJson<LocalConfig>(LOCAL_CONFIG) ?? {};
  const creds = readJson<Credentials>(CRED_FILE) ?? {};
  const apiUrl = (process.env.VERICORDON_API_URL ?? local.apiUrl ?? creds.apiUrl ?? 'http://127.0.0.1:4000').replace(/\/$/, '');
  const gatewayUrl = (process.env.VERICORDON_GATEWAY_URL ?? local.gatewayUrl ?? 'http://127.0.0.1:4010').replace(/\/$/, '');
  return { apiUrl, gatewayUrl };
}

function getClient(): VeriCordonClient {
  const cfg = getConfig();
  const creds = readJson<Credentials>(CRED_FILE) ?? {};
  const apiKey = process.env.VERICORDON_API_KEY ?? creds.apiKey;
  const token = process.env.VERICORDON_API_TOKEN ?? creds.token;
  if (!apiKey && !token) {
    fail('Not logged in. Run: vericordon login --email <email> --password <password>  (or set VERICORDON_API_KEY)');
  }
  return new VeriCordonClient({ apiUrl: cfg.apiUrl, gatewayUrl: cfg.gatewayUrl, apiKey, sessionToken: token });
}

function fail(message: string, code = 1): never {
  console.error(`Error: ${message}`);
  process.exit(code);
}

function handleError(e: unknown): never {
  if (e instanceof VeriCordonApiError) {
    let hint = '';
    if (e.status === 401) hint = '\nHint: run "vericordon login" or check VERICORDON_API_KEY.';
    if (e.code === 'csrf_failed') hint = '\nHint: your session token is invalid for this request. Run "vericordon login" again.';
    fail(`${e.message} (HTTP ${e.status}, code ${e.code})${hint}`);
  }
  if (e instanceof Error) {
    if (/fetch failed|ECONNREFUSED/i.test(e.message)) {
      fail(`Cannot reach the VeriCordon API. Is it running? Check "vericordon doctor". (${e.message})`);
    }
    fail(e.message);
  }
  fail(String(e));
}

function printKeyValues(pairs: [string, string][]): void {
  const width = Math.max(...pairs.map(([k]) => k.length));
  for (const [k, v] of pairs) console.log(`${k.padEnd(width)}  ${v}`);
}

function table(rows: Record<string, string>[], maxWidths: Record<string, number> = {}): void {
  if (rows.length === 0) {
    console.log('(none)');
    return;
  }
  const cols = Object.keys(rows[0]);
  const widths: Record<string, number> = {};
  for (const c of cols) {
    widths[c] = Math.min(maxWidths[c] ?? 40, Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)));
  }
  console.log(cols.map((c) => c.toUpperCase().padEnd(widths[c])).join('  '));
  for (const r of rows) console.log(cols.map((c) => String(r[c] ?? '').slice(0, widths[c]).padEnd(widths[c])).join('  '));
}

const program = new Command();
program.name('vericordon').description('VeriCordon CLI - task-scoped authorization for AI agents').version(VERSION);

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------
program
  .command('init')
  .description('Create a local .vericordon.json configuration file')
  .option('--api-url <url>', 'VeriCordon API URL', 'http://127.0.0.1:4000')
  .option('--gateway-url <url>', 'VeriCordon gateway URL', 'http://127.0.0.1:4010')
  .option('--force', 'Overwrite an existing configuration file')
  .action(async (opts) => {
    if (existsSync(LOCAL_CONFIG) && !opts.force) {
      fail('.vericordon.json already exists. Use --force to overwrite it.');
    }
    writeFileSync(LOCAL_CONFIG, JSON.stringify({ apiUrl: opts.apiUrl, gatewayUrl: opts.gatewayUrl }, null, 2) + '\n');
    console.log(`Wrote ${LOCAL_CONFIG}`);
    try {
      const res = await fetch(`${String(opts.apiUrl).replace(/\/$/, '')}/health`);
      const health = (await res.json()) as any;
      console.log(`API reachable: ${health.status} (database: ${health.database?.ok ? 'ok' : 'down'}, policy engine: ${health.policyEngine?.available ? 'ok' : 'unavailable'})`);
    } catch {
      console.log('API is not reachable yet. Start it with "npm run dev" in the repository root.');
    }
    console.log('\nNext steps:');
    console.log('  1. vericordon register --email you@example.com --password "..." --name "Your Name" --org "Your Org"');
    console.log('     or vericordon login --email you@example.com --password "..."');
    console.log('  2. vericordon agent register --name DocsAgent-01');
    console.log('  3. vericordon mcp connect --name docs --transport stdio --command node --arg server.mjs --discover');
    console.log('  4. vericordon capsule create --agent <id> --title "Update docs" --server <id> --tool read_file --path "docs/*"');
    console.log('  5. vericordon mcp proxy --server <id>   (uses VERICORDON_AGENT_TOKEN and VERICORDON_CAPSULE_TOKEN)');
  });

// ---------------------------------------------------------------------------
// register / login / logout / whoami
// ---------------------------------------------------------------------------
program
  .command('register')
  .description('Create a user account and organisation, then log in')
  .requiredOption('--email <email>')
  .requiredOption('--password <password>', 'Password (at least 10 characters)')
  .requiredOption('--name <name>')
  .requiredOption('--org <orgName>')
  .action(async (opts) => {
    const cfg = getConfig();
    try {
      const res = await fetch(`${cfg.apiUrl}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: opts.email, password: opts.password, name: opts.name, orgName: opts.org }),
      });
      const body = (await res.json()) as any;
      if (!res.ok) fail(body?.error?.message ?? `Registration failed (HTTP ${res.status})`);
      const token = extractSessionCookie(res.headers);
      if (!token) fail('Registration succeeded but no session cookie was returned. Log in with "vericordon login".');
      mkdirSync(CRED_DIR, { recursive: true, mode: 0o700 });
      writeFileSync(CRED_FILE, JSON.stringify({ apiUrl: cfg.apiUrl, token, user: body.user, org: body.org }, null, 2), { mode: 0o600 });
      printKeyValues([
        ['Logged in as', `${body.user.email} (${body.role})`],
        ['Organisation', `${body.org.name} (${body.org.id})`],
        ['Credentials', CRED_FILE],
      ]);
    } catch (e) {
      handleError(e);
    }
  });

program
  .command('login')
  .description('Log in with email and password, or store an API key')
  .option('--email <email>')
  .option('--password <password>')
  .option('--api-key <key>', 'Store an API key (vc_live_...) instead of a session')
  .option('--api-url <url>', 'API URL to log in to')
  .action(async (opts) => {
    const cfg = getConfig();
    const apiUrl = (opts.apiUrl ?? cfg.apiUrl).replace(/\/$/, '');
    try {
      if (opts.apiKey) {
        if (!String(opts.apiKey).startsWith('vc_live_')) fail('API keys start with vc_live_');
        const client = new VeriCordonClient({ apiUrl, apiKey: opts.apiKey, gatewayUrl: cfg.gatewayUrl });
        const me = await client.request('GET', '/org');
        mkdirSync(CRED_DIR, { recursive: true, mode: 0o700 });
        writeFileSync(CRED_FILE, JSON.stringify({ apiUrl, apiKey: opts.apiKey, org: { id: me.id, name: me.name } }, null, 2), { mode: 0o600 });
        console.log(`Stored API key for organisation "${me.name}" in ${CRED_FILE}`);
        return;
      }
      const email = opts.email ?? process.env.VERICORDON_EMAIL;
      const password = opts.password ?? process.env.VERICORDON_PASSWORD;
      if (!email || !password) fail('Provide --email and --password (or VERICORDON_EMAIL / VERICORDON_PASSWORD), or use --api-key.');
      const res = await fetch(`${apiUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const body = (await res.json()) as any;
      if (!res.ok) fail(body?.error?.message ?? `Login failed (HTTP ${res.status})`);
      const token = extractSessionCookie(res.headers);
      if (!token) fail('Login succeeded but no session cookie was returned.');
      mkdirSync(CRED_DIR, { recursive: true, mode: 0o700 });
      writeFileSync(CRED_FILE, JSON.stringify({ apiUrl, token, user: body.user, org: body.org }, null, 2), { mode: 0o600 });
      printKeyValues([
        ['Logged in as', `${body.user.email} (${body.role})`],
        ['Organisation', `${body.org.name} (${body.org.id})`],
        ['Credentials', CRED_FILE],
      ]);
    } catch (e) {
      handleError(e);
    }
  });

function extractSessionCookie(headers: Headers): string | null {
  const cookies = typeof (headers as any).getSetCookie === 'function' ? (headers as any).getSetCookie() : [headers.get('set-cookie')].filter(Boolean);
  for (const c of cookies as string[]) {
    const m = /vc_session=([^;]+)/.exec(c);
    if (m) return m[1];
  }
  return null;
}

program
  .command('logout')
  .description('Remove locally stored credentials')
  .action(() => {
    if (existsSync(CRED_FILE)) {
      const creds = readJson<Credentials>(CRED_FILE);
      try {
        if (creds?.token) {
          const cfg = getConfig();
          void fetch(`${cfg.apiUrl}/api/v1/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${creds.token}` } }).catch(() => {});
        }
      } catch {
        /* ignore */
      }
      unlinkSync(CRED_FILE);
    }
    console.log('Logged out.');
  });

program
  .command('whoami')
  .description('Show the current user and organisation')
  .action(async () => {
    try {
      const client = getClient();
      const me = await client.request('GET', '/auth/me');
      printKeyValues([
        ['User', `${me.user.name} <${me.user.email}>`],
        ['Organisation', `${me.org.name} (${me.org.id})`],
        ['Role', me.role],
      ]);
    } catch (e) {
      handleError(e);
    }
  });

// ---------------------------------------------------------------------------
// agent
// ---------------------------------------------------------------------------
const agent = program.command('agent').description('Manage AI agents');

agent
  .command('register')
  .description('Register a new agent')
  .requiredOption('--name <name>')
  .option('--description <text>', 'Agent description', '')
  .option('--with-credential', 'Also generate an agent credential token')
  .action(async (opts) => {
    try {
      const client = getClient();
      const res = await client.agents.create({ name: opts.name, description: opts.description });
      printKeyValues([
        ['Agent ID', res.agent.id],
        ['Name', res.agent.name],
        ['Status', res.agent.status],
      ]);
      if (opts.withCredential) {
        const cred = await client.agents.createCredential(res.agent.id, 'cli');
        console.log('\nAgent credential (shown once, store securely):');
        console.log(cred.token);
        console.log('\nExport it for the gateway proxy:');
        console.log(`  export VERICORDON_AGENT_TOKEN=${cred.token}`);
      } else {
        console.log(`\nGenerate a credential with: vericordon agent cred --agent ${res.agent.id}`);
      }
    } catch (e) {
      handleError(e);
    }
  });

agent
  .command('cred')
  .description('Generate a new credential token for an agent')
  .requiredOption('--agent <id>')
  .option('--label <label>', 'Label for the credential', 'cli')
  .action(async (opts) => {
    try {
      const client = getClient();
      const res = await client.agents.createCredential(opts.agent, opts.label);
      console.log('Agent credential (shown once, store securely):');
      console.log(res.token);
      console.log(`\nCredential ID: ${res.credential.id}`);
    } catch (e) {
      handleError(e);
    }
  });

agent
  .command('list')
  .description('List registered agents')
  .action(async () => {
    try {
      const client = getClient();
      const res = await client.agents.list();
      table(
        res.agents.map((a: any) => ({
          id: a.id,
          name: a.name,
          status: a.status,
          credentials: String(a.credentialCount ?? 0),
          activeCapsules: String(a.activeCapsules ?? 0),
          lastSeen: a.lastSeenAt ? String(a.lastSeenAt).slice(0, 19) : 'never',
        })),
      );
    } catch (e) {
      handleError(e);
    }
  });

agent
  .command('revoke')
  .description('Revoke an agent and all its credentials and capsules')
  .requiredOption('--agent <id>')
  .action(async (opts) => {
    try {
      const client = getClient();
      await client.agents.revoke(opts.agent);
      console.log(`Agent ${opts.agent} revoked. All credentials and capsules for this agent are now revoked.`);
    } catch (e) {
      handleError(e);
    }
  });

// ---------------------------------------------------------------------------
// mcp
// ---------------------------------------------------------------------------
const mcp = program.command('mcp').description('Connect and discover MCP servers');

function parseKeyValues(list: string[] | undefined, separator: string, flag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of list ?? []) {
    const idx = item.indexOf(separator);
    if (idx <= 0) fail(`Invalid ${flag} value "${item}". Expected format KEY${separator}VALUE.`);
    out[item.slice(0, idx).trim()] = item.slice(idx + 1).trim();
  }
  return out;
}

mcp
  .command('connect')
  .description('Register an MCP server, then optionally test and discover its tools')
  .requiredOption('--name <name>')
  .option('--transport <type>', 'stdio or http', 'stdio')
  .option('--command <command>', 'STDIO: executable to launch')
  .option('--arg <value>', 'STDIO: argument (repeatable)', collect, [] as string[])
  .option('--env <KEY=VALUE>', 'STDIO: environment variable (repeatable)', collect, [] as string[])
  .option('--cwd <dir>', 'STDIO: working directory')
  .option('--container-image <image>', 'STDIO: run the server inside this Docker image (network disabled)')
  .option('--url <url>', 'HTTP: Streamable HTTP endpoint URL')
  .option('--header <KEY: VALUE>', 'HTTP: request header (repeatable)', collect, [] as string[])
  .option('--discover', 'Test the connection and discover tools after registering')
  .action(async (opts) => {
    try {
      const client = getClient();
      const input: Record<string, unknown> = { name: opts.name, transport: opts.transport };
      if (opts.transport === 'stdio') {
        if (!opts.command) fail('STDIO transport requires --command <executable>');
        input.command = opts.command;
        input.args = opts.arg;
        if (opts.cwd) input.cwd = opts.cwd;
        if (opts.containerImage) input.containerImage = opts.containerImage;
        const env = parseKeyValues(opts.env, '=', '--env');
        if (Object.keys(env).length) input.env = env;
      } else {
        if (!opts.url) fail('HTTP transport requires --url <url>');
        input.url = opts.url;
        const headers = parseKeyValues(opts.header, ':', '--header');
        if (Object.keys(headers).length) input.headers = headers;
      }
      const res = await client.mcpServers.create(input);
      console.log(`Registered MCP server "${res.server.name}" (${res.server.id})`);
      if (opts.discover) {
        const test = (await client.mcpServers.test(res.server.id)) as any;
        if (!test.ok) fail(`Connection test failed: ${test.error}`);
        console.log(`Connection healthy (${test.latencyMs}ms, ${test.toolCount} tools).`);
        const disc = (await client.mcpServers.discover(res.server.id)) as any;
        console.log(`Discovered tools: ${disc.discovered} (added ${disc.added}, changed ${disc.changed}, unchanged ${disc.unchanged})`);
      }
      console.log(`\nClient config: vericordon mcp config --server ${res.server.id} --client generic`);
    } catch (e) {
      handleError(e);
    }
  });

mcp
  .command('discover')
  .description('Discover tools on a registered MCP server')
  .requiredOption('--server <id>')
  .action(async (opts) => {
    try {
      const client = getClient();
      const disc = (await client.mcpServers.discover(opts.server)) as any;
      console.log(`Discovered ${disc.discovered} tools (added ${disc.added}, changed ${disc.changed}, unchanged ${disc.unchanged}).`);
      const detail = (await client.mcpServers.get(opts.server)) as any;
      table(detail.tools.map((t: any) => ({ name: t.name, approved: String(t.approved), changed: String(t.changed), version: String(t.version), server: detail.server.name })), { name: 28 });
      const changed = detail.tools.filter((t: any) => t.changed);
      if (changed.length > 0) {
        console.log('\nTools with changed schemas are blocked until approved:');
        for (const t of changed) console.log(`  vericordon mcp approve --server ${opts.server} --tool ${t.id}`);
      }
    } catch (e) {
      handleError(e);
    }
  });

mcp
  .command('approve')
  .description('Approve the current schema hash of a tool')
  .requiredOption('--server <id>')
  .requiredOption('--tool <toolId>')
  .action(async (opts) => {
    try {
      const client = getClient();
      await client.request('POST', `/mcp-servers/${encodeURIComponent(opts.server)}/tools/${encodeURIComponent(opts.tool)}/approve`, {});
      console.log('Tool schema approved.');
    } catch (e) {
      handleError(e);
    }
  });

mcp
  .command('config')
  .description('Generate MCP client configuration for a registered server')
  .requiredOption('--server <id>')
  .option('--client <client>', 'generic | claude-desktop | claude-code | cursor | vscode', 'generic')
  .action(async (opts) => {
    try {
      const client = getClient();
      const res = (await client.mcpServers.clientConfig(opts.server, opts.client)) as any;
      console.log(JSON.stringify(res.config, null, 2));
      console.log('');
      for (const note of res.notes ?? []) console.log(`# ${note}`);
    } catch (e) {
      handleError(e);
    }
  });

mcp
  .command('proxy')
  .description('Run a STDIO MCP proxy that forwards every tool call to the VeriCordon gateway')
  .requiredOption('--server <id>')
  .option('--agent-token <token>', 'Agent credential (or VERICORDON_AGENT_TOKEN)')
  .option('--capsule-token <token>', 'Task Capsule token (or VERICORDON_CAPSULE_TOKEN)')
  .option('--gateway-url <url>', 'Gateway URL (or VERICORDON_GATEWAY_URL)')
  .action(async (opts) => {
    const cfg = getConfig();
    const agentToken = opts.agentToken ?? process.env.VERICORDON_AGENT_TOKEN;
    const capsuleToken = opts.capsuleToken ?? process.env.VERICORDON_CAPSULE_TOKEN;
    if (!agentToken) fail('Missing agent token. Pass --agent-token or set VERICORDON_AGENT_TOKEN (generate one with "vericordon agent cred --agent <id>").');
    if (!capsuleToken) fail('Missing Task Capsule token. Pass --capsule-token or set VERICORDON_CAPSULE_TOKEN (get one with "vericordon capsule create ...").');
    const here = dirname(fileURLToPath(import.meta.url));
    const proxyPath = resolve(here, '../../apps/gateway/src/stdio-proxy.ts');
    if (!existsSync(proxyPath)) fail(`STDIO proxy not found at ${proxyPath}. Run the CLI from the repository, or use the HTTP gateway endpoint directly.`);
    let loaderArgs: string[];
    try {
      loaderArgs = ['--import', import.meta.resolve('tsx')];
    } catch {
      loaderArgs = ['--import', 'tsx'];
    }
    const child = spawn(process.execPath, [...loaderArgs, proxyPath], {
      stdio: 'inherit',
      env: {
        ...process.env,
        VERICORDON_GATEWAY_URL: opts.gatewayUrl ?? cfg.gatewayUrl,
        VERICORDON_AGENT_TOKEN: agentToken,
        VERICORDON_CAPSULE_TOKEN: capsuleToken,
        VERICORDON_SERVER_ID: opts.server,
      },
    });
    const forward = (signal: NodeJS.Signals) => {
      try {
        child.kill(signal);
      } catch {
        /* ignore */
      }
    };
    process.on('SIGINT', () => forward('SIGINT'));
    process.on('SIGTERM', () => forward('SIGTERM'));
    child.on('exit', (code) => process.exit(code ?? 0));
  });

function collect(value: string, previous: string[]): string[] {
  return [...(previous ?? []), value];
}

// ---------------------------------------------------------------------------
// capsule
// ---------------------------------------------------------------------------
const capsule = program.command('capsule').description('Create and manage Task Capsules');

capsule
  .command('create')
  .description('Create, sign and issue a Task Capsule')
  .requiredOption('--agent <id>', 'Agent that will receive the capsule')
  .requiredOption('--title <title>', 'Task title, e.g. "Update documentation"')
  .requiredOption('--server <id>', 'Target MCP server id')
  .requiredOption('--tool <name>', 'Permitted tool on that server (repeatable)', collect, [] as string[])
  .option('--path <glob>', 'Allowed path pattern for filesystem resource rules (repeatable)', collect, [] as string[])
  .option('--repo <owner/name>', 'Allowed repository pattern (repeatable)', collect, [] as string[])
  .option('--host <host>', 'Allowed network host pattern (repeatable)', collect, [] as string[])
  .option('--database <name>', 'Allowed database pattern (repeatable)', collect, [] as string[])
  .option('--approval-tool <name>', 'Tool that requires human approval (repeatable)', collect, [] as string[])
  .option('--max-executions <n>', 'Maximum tool executions', '30')
  .option('--expires-minutes <n>', 'Minutes until the capsule expires', '30')
  .option('--description <text>', 'Task description', '')
  .option('--policy <id>', 'Policy id to bind (defaults to the baseline policy)')
  .option('--print-token', 'Print the full signed token (needed by agents)')
  .action(async (opts) => {
    try {
      const client = getClient();
      if (!opts.tool || opts.tool.length === 0) fail('Provide at least one --tool <name>. Run "vericordon mcp discover --server <id>" first to see available tools.');
      const options = (await client.capsules.options()) as any;
      const agent = options.agents.find((a: any) => a.id === opts.agent);
      if (!agent) fail(`Active agent "${opts.agent}" not found. Run "vericordon agent list".`);
      const server = options.servers.find((s: any) => s.id === opts.server);
      if (!server) fail(`MCP server "${opts.server}" not found. Run "vericordon mcp connect ..." or use the MCP page in the dashboard.`);
      const toolNames: string[] = [...new Set(opts.tool as string[])];
      const available = options.tools.filter((t: any) => t.serverId === opts.server).map((t: any) => t.name);
      const missing = toolNames.filter((t) => !available.includes(t));
      if (missing.length > 0) {
        fail(`Tool(s) ${missing.join(', ')} are not discovered on server "${server.name}". Available tools: ${available.join(', ') || '(none - run mcp discover)'}`);
      }
      const resourceRules: Record<string, string[]> = {};
      if (opts.path?.length) resourceRules.paths = opts.path;
      if (opts.repo?.length) resourceRules.repositories = opts.repo;
      if (opts.host?.length) resourceRules.hosts = opts.host;
      if (opts.database?.length) resourceRules.databases = opts.database;
      const permissions = toolNames.map((toolName) => ({
        serverId: opts.server,
        toolName,
        ...(Object.keys(resourceRules).length ? { resourceRules } : {}),
        requiresApproval: (opts.approvalTool as string[]).includes(toolName),
      }));
      const res = (await client.capsules.create({
        agentId: opts.agent,
        title: opts.title,
        description: opts.description,
        permissions,
        maxExecutions: Number(opts.maxExecutions),
        expiresInMinutes: Number(opts.expiresMinutes),
        ...(opts.policy ? { policyId: opts.policy } : {}),
      })) as any;
      printKeyValues([
        ['Capsule ID', res.capsule.id],
        ['Status', res.capsule.status],
        ['Agent', `${res.capsule.agentName} (${res.capsule.agentId})`],
        ['Allowed tools', permissions.map((p) => p.toolName).join(', ')],
        ['Max executions', String(res.capsule.maxExecutions)],
        ['Expires', res.capsule.expiresAt],
        ['Policy hash', res.capsule.policyHash],
        ['Payload hash', res.capsule.payloadHash],
        ['Blockchain', res.capsule.blockchainStatus],
      ]);
      if (opts.printToken) {
        console.log('\nSigned Task Capsule token (keep secret, give only to the agent):');
        console.log(res.token);
        console.log(`\n  export VERICORDON_CAPSULE_TOKEN=${res.token}`);
      } else {
        console.log(`\nThe signed token was issued. Retrieve it later with the dashboard or SDK (capsule.token("${res.capsule.id}")).`);
      }
    } catch (e) {
      handleError(e);
    }
  });

capsule
  .command('inspect')
  .description('Show a Task Capsule, its permissions and recent activity')
  .requiredOption('--capsule <id>')
  .option('--json', 'Print raw JSON')
  .action(async (opts) => {
    try {
      const client = getClient();
      const res = (await client.capsules.get(opts.capsule)) as any;
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      const c = res.capsule;
      printKeyValues([
        ['Capsule ID', c.id],
        ['Title', c.title],
        ['Status', c.status],
        ['Agent', `${c.agentName} (${c.agentId})`],
        ['Issued by', c.issuedByName ?? c.issuedBy ?? 'n/a'],
        ['Created', c.createdAt],
        ['Expires', c.expiresAt],
        ['Budget', `${c.usedExecutions} used / ${c.maxExecutions} max (${c.remainingExecutions} remaining)`],
        ['Policy hash', c.policyHash],
        ['Payload hash', c.payloadHash],
        ['Signature', c.signature.slice(0, 32) + '…'],
        ['Issuer key', c.issuerKeyId],
        ['Blockchain', `${c.blockchainStatus}${c.chainTxHash ? ' tx ' + c.chainTxHash : ''}`],
        ['Revoked', c.revokedAt ?? 'no'],
      ]);
      console.log('\nAllowed operations:');
      table(
        res.permissions.map((p: any) => ({
          tool: p.toolName,
          server: p.serverName ?? p.serverId,
          approval: p.requiresApproval ? 'required' : 'no',
          resourceRules: Object.keys(p.resourceRules ?? {}).length ? JSON.stringify(p.resourceRules) : '-',
          argConstraints: (p.argConstraints ?? []).length ? JSON.stringify(p.argConstraints) : '-',
        })),
      );
      if (res.forbiddenOperations?.length) {
        console.log('\nForbidden operations:');
        table(res.forbiddenOperations.map((f: any) => ({ server: f.serverId, tool: f.toolName })));
      }
      if (res.recentReceipts?.length) {
        console.log('\nRecent executions:');
        table(
          res.recentReceipts.map((r: any) => ({
            receipt: r.receiptId,
            tool: r.toolName,
            decision: r.decision,
            at: String(r.timestamp).slice(0, 19),
            anchored: r.anchored ? 'yes' : 'no',
          })),
        );
      }
    } catch (e) {
      handleError(e);
    }
  });

capsule
  .command('revoke')
  .description('Revoke a Task Capsule immediately')
  .requiredOption('--capsule <id>')
  .action(async (opts) => {
    try {
      const client = getClient();
      const res = (await client.capsules.revoke(opts.capsule)) as any;
      console.log(`Task Capsule ${opts.capsule} revoked.${res.chainTxHash ? ` Revocation transaction: ${res.chainTxHash}` : ''}`);
    } catch (e) {
      handleError(e);
    }
  });

capsule
  .command('token')
  .description('Print the signed token of an active capsule (keep it secret)')
  .requiredOption('--capsule <id>')
  .action(async (opts) => {
    try {
      const client = getClient();
      const res = (await client.capsules.token(opts.capsule)) as any;
      console.log(res.token);
    } catch (e) {
      handleError(e);
    }
  });

capsule
  .command('list')
  .description('List Task Capsules')
  .option('--status <status>', 'active | revoked | expired | exhausted')
  .action(async (opts) => {
    try {
      const client = getClient();
      const res = (await client.capsules.list(opts.status ? { status: opts.status } : {})) as any;
      table(
        res.capsules.map((c: any) => ({
          id: c.id,
          title: c.title,
          agent: c.agentName ?? '',
          status: c.status,
          budget: `${c.usedExecutions}/${c.maxExecutions}`,
          expires: String(c.expiresAt).slice(0, 19),
          chain: c.blockchainStatus,
        })),
        { title: 28 },
      );
    } catch (e) {
      handleError(e);
    }
  });

// ---------------------------------------------------------------------------
// policy
// ---------------------------------------------------------------------------
const policy = program.command('policy').description('Test and validate OPA/Rego policies');

policy
  .command('test')
  .description('Evaluate a policy against a sample input')
  .option('--policy <id>', 'Policy id (defaults to the first policy in the organisation)')
  .option('--version <id>', 'Policy version id')
  .option('--rego-file <file>', 'Test unsaved Rego from this file')
  .option('--input-file <file>', 'JSON policy input (defaults to a built-in sample)')
  .option('--json', 'Print raw JSON result')
  .action(async (opts) => {
    try {
      const client = getClient();
      const policies = (await client.policies.list()) as any;
      const policyId = opts.policy ?? policies.policies[0]?.id;
      if (!policyId) fail('No policy found in this organisation.');
      const body: Record<string, unknown> = {};
      if (opts.regoFile) {
        if (!existsSync(opts.regoFile)) fail(`File not found: ${opts.regoFile}`);
        body.rego = readFileSync(opts.regoFile, 'utf8');
      }
      if (opts.version) body.versionId = opts.version;
      if (opts.inputFile) {
        if (!existsSync(opts.inputFile)) fail(`File not found: ${opts.inputFile}`);
        try {
          body.input = JSON.parse(readFileSync(opts.inputFile, 'utf8'));
        } catch {
          fail(`Input file is not valid JSON: ${opts.inputFile}`);
        }
      }
      const res = (await client.policies.test(policyId, body)) as any;
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else if (res.ok) {
        const d = res.decision;
        printKeyValues([
          ['Decision', d.allow ? (d.requiresApproval && !d.approvalSatisfied ? 'approval required' : 'ALLOW') : 'DENY'],
          ['Reason', d.reason],
          ['Category', d.category],
          ['Requires approval', String(d.requiresApproval)],
          ['Engine', d.engine],
          ['Policy hash', res.hash],
        ]);
        if (d.violations?.length) {
          console.log('\nViolations:');
          for (const v of d.violations) console.log(`  - [${v.severity}] ${v.rule}: ${v.message}`);
        }
      } else {
        console.error(`Policy test failed: ${res.error}`);
        process.exit(1);
      }
    } catch (e) {
      handleError(e);
    }
  });

policy
  .command('validate')
  .description('Validate that Rego compiles and returns a decision (or validate the current policy)')
  .option('--file <file>', 'Rego file to validate')
  .option('--policy <id>', 'Policy id to validate (defaults to the first policy)')
  .action(async (opts) => {
    try {
      const client = getClient();
      const policies = (await client.policies.list()) as any;
      const policyId = opts.policy ?? policies.policies[0]?.id;
      if (!policyId) fail('No policy found in this organisation.');
      const body: Record<string, unknown> = {};
      if (opts.file) {
        if (!existsSync(opts.file)) fail(`File not found: ${opts.file}`);
        body.rego = readFileSync(opts.file, 'utf8');
      }
      const res = (await client.policies.test(policyId, body)) as any;
      if (res.ok) {
        console.log(`Policy is valid. Compiles with OPA${opts.file ? '' : ` (${res.decision.engine})`}. Decision on sample input: ${res.decision.allow ? 'allow' : 'deny'}. Hash: ${res.hash}`);
      } else {
        console.error(`Policy is invalid: ${res.error}`);
        process.exit(1);
      }
    } catch (e) {
      handleError(e);
    }
  });

// ---------------------------------------------------------------------------
// receipt
// ---------------------------------------------------------------------------
const receipt = program.command('receipt').description('Verify signed execution receipts');

receipt
  .command('verify')
  .description('Verify a receipt file (single receipt or export bundle), offline or against the API')
  .argument('<file>', 'JSON file with a receipt or an export bundle')
  .option('--public-key <jwk>', 'Gateway Ed25519 public key (JWK JSON string)')
  .option('--proof <file>', 'Merkle proof JSON file')
  .option('--remote', 'Also verify against the API (ledger match and on-chain proof)')
  .option('--json', 'Print raw JSON')
  .action(async (file, opts) => {
    try {
      if (!existsSync(file)) fail(`File not found: ${file}`);
      let parsed: any;
      try {
        parsed = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        fail('File is not valid JSON.');
      }
      const proofFile: MerkleProof | undefined = opts.proof ? JSON.parse(readFileSync(opts.proof, 'utf8')) : undefined;
      const keyMap = new Map<string, string>();
      if (opts.publicKey) {
        try {
          keyMap.set('__default__', JSON.stringify(JSON.parse(opts.publicKey)));
        } catch {
          keyMap.set('__default__', String(opts.publicKey));
        }
      }
      for (const k of parsed.gatewayKeys ?? []) keyMap.set(k.keyId, k.publicKey);

      let items: { receipt: SignedReceipt; proof?: MerkleProof }[] = [];
      if (Array.isArray(parsed.receipts)) {
        items = parsed.receipts.map((r: SignedReceipt) => ({ receipt: r }));
      } else if (parsed.receipt && typeof parsed.receipt === 'object') {
        items = [{ receipt: parsed.receipt as SignedReceipt, proof: parsed.proof ?? proofFile }];
      } else {
        items = [{ receipt: parsed as SignedReceipt, proof: proofFile }];
      }
      if (items.length === 0) fail('No receipts found in file.');

      let validCount = 0;
      let invalidCount = 0;
      const details: any[] = [];
      for (const item of items) {
        const r = item.receipt;
        if (opts.remote) {
          const client = getClient();
          const res = (await client.receipts.verify(r, item.proof ? { proof: item.proof } : {})) as any;
          details.push(res);
          if (res.valid) validCount++;
          else invalidCount++;
          if (!opts.json) {
            console.log(`${res.valid ? 'VALID  ' : 'INVALID'} ${r.receiptId}  decision=${r.decision} tool=${r.toolName}`);
            console.log(`   signature=${res.checks.signature} structure=${res.checks.structure} merkle=${res.checks.merkle} ledger=${res.checks.ledgerMatch} onChainRoot=${res.checks.onChainRoot} onChainProof=${res.checks.onChainProof}`);
            for (const err of res.errors ?? []) console.log(`   ! ${err}`);
          }
          continue;
        }
        const pub = keyMap.get(r.gatewayKeyId) ?? keyMap.get('__default__');
        if (!pub) {
          invalidCount++;
          const msg = `No public key for gateway key id "${r.gatewayKeyId}". Pass --public-key or verify an export bundle that contains gatewayKeys.`;
          details.push({ receiptId: r.receiptId, valid: false, error: msg });
          if (!opts.json) console.log(`INVALID ${r.receiptId}: ${msg}`);
          continue;
        }
        const res = verifyReceiptOffline(r, pub, item.proof);
        let merkleOk: boolean | null = null;
        if (item.proof) {
          merkleOk = item.proof.leaf === receiptLeafHash(r as any) && verifyMerkleProof(item.proof);
        }
        const valid = res.valid && (merkleOk === null || merkleOk === true);
        details.push({ receiptId: r.receiptId, valid, checks: res.checks, merkleOk, errors: res.errors });
        if (valid) validCount++;
        else invalidCount++;
        if (!opts.json) {
          console.log(`${valid ? 'VALID  ' : 'INVALID'} ${r.receiptId}  decision=${r.decision} tool=${r.toolName} agent=${r.agentId}`);
          console.log(`   structure=${res.checks.structure} signature=${res.checks.signature}${merkleOk !== null ? ` merkle=${merkleOk}` : ''}`);
          for (const err of res.errors) console.log(`   ! ${err}`);
          if (merkleOk === false) console.log('   ! Merkle proof does not match this receipt');
        }
      }
      if (opts.json) {
        console.log(JSON.stringify({ valid: invalidCount === 0, validCount, invalidCount, details }, null, 2));
      } else {
        console.log(`\n${validCount} valid, ${invalidCount} invalid`);
      }
      if (invalidCount > 0) process.exit(1);
    } catch (e) {
      handleError(e);
    }
  });

// ---------------------------------------------------------------------------
// approvals
// ---------------------------------------------------------------------------
const approval = program.command('approval').description('Review pending approval requests');

approval
  .command('list')
  .description('List approval requests')
  .option('--status <status>', 'pending | approved | rejected | expired | consumed | all', 'pending')
  .action(async (opts) => {
    try {
      const client = getClient();
      const res = (await client.approvals.list(opts.status)) as any;
      table(
        res.approvals.map((a: any) => ({
          id: a.id,
          status: a.status,
          tool: a.toolName,
          agent: a.agentName ?? '',
          arguments: JSON.stringify(a.argumentsRedacted ?? a.arguments ?? {}),
          expires: String(a.expiresAt).slice(0, 19),
        })),
        { arguments: 50 },
      );
    } catch (e) {
      handleError(e);
    }
  });

approval
  .command('approve')
  .description('Approve one exact pending operation and print its single-use approval token')
  .requiredOption('--id <approvalId>')
  .option('--note <note>', 'Decision note', '')
  .action(async (opts) => {
    try {
      const client = getClient();
      const res = (await client.approvals.approve(opts.id, opts.note)) as any;
      printKeyValues([
        ['Approval ID', res.approvalId],
        ['Status', res.status],
        ['Operation hash', res.operationHash],
        ['Expires', res.expiresAt],
        ['Signature', res.signature.slice(0, 32) + '…'],
      ]);
      console.log('\nApproval token (single use, bound to this exact operation):');
      console.log(res.approvalToken);
      console.log(`\n  export VERICORDON_APPROVAL_TOKEN=${res.approvalToken}`);
    } catch (e) {
      handleError(e);
    }
  });

approval
  .command('reject')
  .description('Reject a pending approval request')
  .requiredOption('--id <approvalId>')
  .option('--note <note>', 'Decision note', '')
  .action(async (opts) => {
    try {
      const client = getClient();
      await client.approvals.reject(opts.id, opts.note);
      console.log(`Approval ${opts.id} rejected.`);
    } catch (e) {
      handleError(e);
    }
  });

// ---------------------------------------------------------------------------
// status / doctor
// ---------------------------------------------------------------------------
program
  .command('status')
  .description('Show organisation status from the live backend')
  .action(async () => {
    try {
      const client = getClient();
      const summary = (await client.dashboard.summary()) as any;
      const chain = (await client.blockchain.status()) as any;
      const m = summary.metrics;
      printKeyValues([
        ['Registered agents', `${m.registeredAgents} (${m.activeAgents} active)`],
        ['MCP servers', `${m.mcpServers} (${m.healthyServers} healthy, ${m.discoveredTools} tools)`],
        ['Active capsules', `${m.activeCapsules} of ${m.totalCapsules}`],
        ['Executions', `${m.totalExecutions} total, ${m.allowedOperations} allowed, ${m.blockedOperations} blocked`],
        ['Approvals pending', String(m.pendingApprovals)],
        ['Security incidents', `${m.securityIncidents} (${m.policyViolations} policy violations)`],
        ['Receipts anchored', `${m.receiptsAnchored} (${summary.blockchain.batchesAnchored} batches)`],
        ['Blockchain', chain.available ? `${chain.mode} chain ${chain.chainId}, block ${chain.blockNumber}` : `${chain.mode} (not available)`],
      ]);
    } catch (e) {
      handleError(e);
    }
  });

program
  .command('doctor')
  .description('Check configuration, API, gateway, policy engine, blockchain and login')
  .action(async () => {
    const cfg = getConfig();
    const creds = readJson<Credentials>(CRED_FILE) ?? {};
    let critical = false;
    const check = (ok: boolean, label: string, detail = '') => {
      console.log(`${ok ? 'OK  ' : 'FAIL'}  ${label}${detail ? ' - ' + detail : ''}`);
      if (!ok) critical = true;
    };
    console.log(`VeriCordon doctor`);
    console.log(`Config file: ${existsSync(LOCAL_CONFIG) ? LOCAL_CONFIG : '(not found, using defaults)'}`);
    console.log(`API URL:     ${cfg.apiUrl}`);
    console.log(`Gateway URL: ${cfg.gatewayUrl}\n`);

    let health: any = null;
    try {
      const res = await fetch(`${cfg.apiUrl}/health`);
      health = await res.json();
      check(res.ok && health.status === 'ok', 'API reachable', `version ${health.version}, database ${health.database?.dialect}`);
    } catch {
      check(false, 'API reachable', `cannot connect to ${cfg.apiUrl}. Start it with "npm run dev".`);
    }
    if (health) {
      check(Boolean(health.database?.ok), 'Database', health.database?.dialect ?? 'unknown');
      check(Boolean(health.policyEngine?.available), 'OPA policy engine', health.policyEngine?.available ? 'evaluation works' : health.policyEngine?.error ?? 'unavailable (all tool calls will be denied)');
      console.log(`${health.blockchain?.available ? 'OK  ' : 'WARN'}  Blockchain node - ${health.blockchain?.available ? `${health.blockchain.mode} chain ${health.blockchain.chainId}` : 'not available; enforcement still works, anchoring is queued as failed until retried'}`);
      console.log(`${health.aiAnalyst?.configured ? 'OK  ' : 'WARN'}  AI security analyst - ${health.aiAnalyst?.configured ? 'configured' : 'not configured (optional; set GEMINI_API_KEY)'}`);
    }
    try {
      const res = await fetch(`${cfg.gatewayUrl}/health`);
      const gw = (await res.json()) as any;
      check(res.ok && gw.apiReachable, 'Security gateway reachable', `listening at ${cfg.gatewayUrl}/mcp`);
    } catch {
      check(false, 'Security gateway reachable', `cannot connect to ${cfg.gatewayUrl}. Start it with "npm run dev".`);
    }
    const hasCreds = Boolean(process.env.VERICORDON_API_KEY || process.env.VERICORDON_API_TOKEN || creds.apiKey || creds.token);
    if (!hasCreds) {
      console.log('WARN  Login - no stored credentials. Run "vericordon login --email ... --password ..." or "vericordon login --api-key vc_live_...".');
    } else {
      try {
        const client = getClient();
        const me = await client.request('GET', '/auth/me');
        check(true, 'Authentication', `${me.user?.email ?? 'api key'} @ ${me.org?.name ?? 'organisation'}`);
      } catch (e: any) {
        check(false, 'Authentication', e?.message ?? 'invalid credentials - run "vericordon login" again');
      }
    }
    // Local helper tools (informational only).
    for (const [name, bin] of [
      ['Foundry forge', resolve(process.cwd(), '.tools/bin/forge.exe')],
      ['OPA binary', resolve(process.cwd(), '.tools/bin/opa.exe')],
    ] as const) {
      if (existsSync(bin)) {
        const r = spawnSync(bin, ['--version'], { encoding: 'utf8' });
        console.log(`OK    ${name} - ${(r.stdout || r.stderr || '').split('\n')[0].trim()}`);
      } else {
        console.log(`INFO  ${name} - not found at ${bin} (optional when OPA_URL or PATH is configured)`);
      }
    }
    if (critical) {
      console.log('\nDoctor found critical problems.');
      process.exit(1);
    }
    console.log('\nNo critical problems found.');
  });

program.parseAsync(process.argv).catch((e) => handleError(e));
