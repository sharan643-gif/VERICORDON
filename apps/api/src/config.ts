import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, '../../..');
export const DATA_DIR = process.env.VERICORDON_DATA_DIR ? resolve(process.env.VERICORDON_DATA_DIR) : resolve(REPO_ROOT, 'data');

/** Minimal .env loader (no dependency). Existing environment variables win. */
export function loadEnvFile(path = resolve(REPO_ROOT, '.env')): void {
  if (!existsSync(path)) return;
  const text = readFileSync(path, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

function readOrCreateSecret(file: string, bytes: number): string {
  mkdirSync(DATA_DIR, { recursive: true });
  const p = resolve(DATA_DIR, file);
  if (existsSync(p)) return readFileSync(p, 'utf8').trim();
  const value = randomBytes(bytes).toString('hex');
  writeFileSync(p, value, { encoding: 'utf8', mode: 0o600 });
  return value;
}

export interface ChainConfig {
  enabled: boolean;
  rpcUrl: string;
  chainId: number;
  explorerUrl: string | null;
  registryAddress: string | null;
  revocationAddress: string | null;
  anchorAddress: string | null;
  /** Relayer account key. Read from the environment only; never stored in the database. */
  relayerPrivateKey: string | null;
  mode: 'local' | 'testnet' | 'unavailable';
}

export interface AppConfig {
  nodeEnv: string;
  port: number;
  host: string;
  webOrigin: string;
  masterKey: string;
  internalToken: string;
  databaseUrl: string;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  supabaseServiceRoleKey: string | null;
  opaBin: string;
  opaUrl: string | null;
  geminiApiKey: string | null;
  chain: ChainConfig;
  sessionCookieName: string;
  sessionTtlHours: number;
  approvalTtlMinutes: number;
  maxRequestBytes: string;
}

interface DeploymentFile {
  chainId?: number;
  name?: string;
  rpcUrl?: string;
  registry?: string;
  revocationRegistry?: string;
  receiptAnchor?: string;
}

export function loadDeploymentFile(): DeploymentFile | null {
  const dirs = [DATA_DIR, resolve(REPO_ROOT, 'data')];
  for (const name of ['deployments.json', 'deployments.local.json']) {
    for (const dir of dirs) {
      const p = resolve(dir, name);
      if (existsSync(p)) {
        try {
          return JSON.parse(readFileSync(p, 'utf8')) as DeploymentFile;
        } catch {
          /* ignore malformed file */
        }
      }
    }
  }
  return null;
}

/** Default Anvil account #0. Public test key, for local development only. */
export const ANVIL_DEFAULT_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

export function loadConfig(): AppConfig {
  loadEnvFile();
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const deployment = loadDeploymentFile();
  const chainId = Number(process.env.CHAIN_ID ?? deployment?.chainId ?? 31337);
  const rpcUrl = process.env.CHAIN_RPC_URL ?? process.env.RPC_URL ?? deployment?.rpcUrl ?? 'http://127.0.0.1:8545';
  const registryAddress = process.env.REGISTRY_ADDRESS ?? deployment?.registry ?? null;
  const revocationAddress = process.env.REVOCATION_REGISTRY_ADDRESS ?? deployment?.revocationRegistry ?? null;
  const anchorAddress = process.env.RECEIPT_ANCHOR_ADDRESS ?? deployment?.receiptAnchor ?? null;
  const deployed = Boolean(registryAddress && revocationAddress && anchorAddress);
  const relayerPrivateKey =
    process.env.CHAIN_RELAYER_PRIVATE_KEY ?? process.env.DEPLOYER_PRIVATE_KEY ?? (chainId === 31337 ? ANVIL_DEFAULT_KEY : null);
  const explorerUrl = process.env.CHAIN_EXPLORER_URL ?? null;
  const mode: ChainConfig['mode'] = !deployed ? 'unavailable' : chainId === 31337 ? 'local' : 'testnet';

  const masterKey = process.env.MASTER_KEY ?? readOrCreateSecret('master.key', 32);
  const internalToken = process.env.INTERNAL_SERVICE_TOKEN ?? (nodeEnv === 'production' ? '' : 'vc_dev_internal_token');
  if (nodeEnv === 'production' && !process.env.INTERNAL_SERVICE_TOKEN) {
    throw new Error('INTERNAL_SERVICE_TOKEN must be set in production');
  }

  const opaBin = process.env.OPA_BIN ?? resolve(REPO_ROOT, '.tools/bin/opa.exe');
  const opaFallback = existsSync(opaBin) ? opaBin : 'opa';

  const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim() || null;
  const supabaseAnonKey = (process.env.SUPABASE_ANON_KEY ?? '').trim() || null;
  const supabaseServiceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim() || null;
  const databaseUrl = (process.env.DATABASE_URL ?? '').trim();
  if (nodeEnv === 'production') {
    const missing: string[] = [];
    if (!supabaseUrl) missing.push('SUPABASE_URL');
    if (!supabaseAnonKey) missing.push('SUPABASE_ANON_KEY');
    if (!supabaseServiceRoleKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
    if (!/^postgres(ql)?:\/\//i.test(databaseUrl)) missing.push('DATABASE_URL');
    if (missing.length > 0) {
      throw new Error(`Supabase configuration is required in production (missing: ${missing.join(', ')})`);
    }
  }

  return {
    nodeEnv,
    port: Number(process.env.PORT ?? 4000),
    host: process.env.HOST ?? '127.0.0.1',
    webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
    masterKey,
    internalToken,
    databaseUrl,
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceRoleKey,
    opaBin: opaFallback,
    opaUrl: process.env.OPA_URL ?? null,
    geminiApiKey: process.env.GEMINI_API_KEY ?? null,
    chain: {
      enabled: deployed,
      rpcUrl,
      chainId,
      explorerUrl,
      registryAddress,
      revocationAddress,
      anchorAddress,
      relayerPrivateKey,
      mode,
    },
    sessionCookieName: 'vc_session',
    sessionTtlHours: 24 * 7,
    approvalTtlMinutes: Number(process.env.APPROVAL_TTL_MINUTES ?? 10),
    maxRequestBytes: process.env.MAX_REQUEST_BYTES ?? '1mb',
  };
}
