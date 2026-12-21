export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let csrfToken: string | null = null;
export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

interface ApiOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

export async function api<T = any>(path: string, opts: ApiOptions = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (csrfToken && method !== 'GET' && method !== 'HEAD') headers['x-csrf-token'] = csrfToken;
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'include',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Cannot reach the VeriCordon API. Check that the API service is running.');
  }
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON response */
  }
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new CustomEvent('vc:unauthorized'));
    throw new ApiError(res.status, json?.error?.code ?? 'error', json?.error?.message ?? `Request failed (HTTP ${res.status})`, json?.error?.details);
  }
  return json as T;
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const res = await fetch(`/api/v1${path}`, { credentials: 'include' });
  if (!res.ok) throw new ApiError(res.status, 'download_failed', 'Download failed');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

// -------- metadata helpers --------
export interface MetaInfo {
  product: string;
  apiVersion: string;
  gatewayUrl: string;
  gatewayKey: string | null;
  /** Public Supabase Realtime settings (URL + anon key only; never the service-role key). */
  realtime: { url: string; anonKey: string } | null;
  features: { aiAnalyst: boolean; supabaseAuth?: boolean; realtime?: boolean };
}
let metaCache: MetaInfo | null = null;
export async function getMeta(): Promise<MetaInfo> {
  if (metaCache) return metaCache;
  const res = await fetch('/api/v1/meta');
  metaCache = (await res.json()) as MetaInfo;
  return metaCache;
}
