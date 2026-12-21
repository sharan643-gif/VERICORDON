import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, '../../..');

export function loadEnvFile(path = resolve(REPO_ROOT, '.env')): void {
  if (!existsSync(path)) return;
  for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

export interface GatewayConfig {
  port: number;
  host: string;
  apiUrl: string;
  internalToken: string;
  webOrigin: string;
  nodeEnv: string;
  maxRequestBytes: string;
}

export function loadGatewayConfig(): GatewayConfig {
  loadEnvFile();
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  return {
    port: Number(process.env.GATEWAY_PORT ?? 4010),
    host: process.env.GATEWAY_HOST ?? '127.0.0.1',
    apiUrl: process.env.VERICORDON_API_URL ?? process.env.API_URL ?? 'http://127.0.0.1:4000',
    internalToken: process.env.INTERNAL_SERVICE_TOKEN ?? (nodeEnv === 'production' ? '' : 'vc_dev_internal_token'),
    webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
    nodeEnv,
    maxRequestBytes: process.env.MAX_REQUEST_BYTES ?? '1mb',
  };
}
