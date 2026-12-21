import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface PolicyViolation {
  rule: string;
  message: string;
  severity: string;
}

export interface PolicyInput {
  agent: { id: string; status: string };
  capsule: {
    id: string;
    allowedOperations: { serverId: string; toolName: string; requiresApproval?: boolean }[];
    forbiddenOperations: { serverId: string; toolName: string }[];
    maxExecutions: number;
    usedExecutions: number;
    expiresAt: string;
    revoked: boolean;
  };
  tool: { name: string; serverId: string; category: string; description?: string; schemaHash?: string };
  arguments: Record<string, unknown>;
  findings: { category: string; severity: string; title: string }[];
  approval: { valid: boolean; operationHash: string };
  context: { nowNs: number; operationHash: string; requestId: string };
}

export interface PolicyDecision {
  allow: boolean;
  requiresApproval: boolean;
  approvalSatisfied: boolean;
  reason: string;
  category: string;
  violations: PolicyViolation[];
  engine: 'opa' | 'opa-server';
}

export class PolicyEngineUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyEngineUnavailableError';
  }
}

export interface EvaluateOptions {
  rego: string;
  input: PolicyInput;
  /** Path to the OPA binary. Falls back to OPA_BIN env or "opa" on PATH. */
  opaBin?: string;
  /** Optional OPA server base URL. When set, the local binary is not used. */
  opaUrl?: string;
  timeoutMs?: number;
}

function runOpaBinary(opaBin: string, rego: string, input: unknown, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let dir: string | null = null;
    let settled = false;
    const finish = (err: Error | null, value?: unknown) => {
      if (settled) return;
      settled = true;
      if (dir) rm(dir, { recursive: true, force: true }).catch(() => {});
      if (err) reject(err);
      else resolve(value);
    };

    (async () => {
      try {
        dir = await mkdtemp(join(tmpdir(), 'vericordon-policy-'));
        await writeFile(join(dir, 'policy.rego'), rego, 'utf8');
        const child = spawn(
          opaBin,
          ['eval', '--format=json', '--stdin-input', '-d', join(dir, 'policy.rego'), 'data.vericordon.decision'],
          { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
        );
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => {
          child.kill();
          finish(new Error('OPA evaluation timed out'));
        }, timeoutMs);
        child.stdout.on('data', (d) => (stdout += d.toString()));
        child.stderr.on('data', (d) => (stderr += d.toString()));
        child.on('error', (e) => {
          clearTimeout(timer);
          finish(new Error(`Unable to start OPA: ${e.message}`));
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code !== 0) {
            finish(new Error(`OPA exited with code ${code}: ${stderr.trim().slice(0, 500)}`));
            return;
          }
          try {
            const parsed = JSON.parse(stdout);
            if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
              finish(new Error(`OPA policy error: ${JSON.stringify(parsed.errors[0]).slice(0, 500)}`));
              return;
            }
            const value = parsed?.result?.[0]?.expressions?.[0]?.value;
            if (value === undefined) {
              finish(new Error('OPA returned no decision (undefined)'));
              return;
            }
            finish(null, value);
          } catch (e: any) {
            finish(new Error(`Invalid OPA output: ${e.message}`));
          }
        });
        child.stdin.write(JSON.stringify(input));
        child.stdin.end();
      } catch (e: any) {
        finish(e instanceof Error ? e : new Error(String(e)));
      }
    })();
  });
}

async function runOpaServer(opaUrl: string, input: unknown, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${opaUrl.replace(/\/$/, '')}/v1/data/vericordon/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`OPA server returned HTTP ${res.status}`);
    const body = (await res.json()) as any;
    if (body.result === undefined) throw new Error('OPA server returned no decision');
    return body.result;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeDecision(raw: any, engine: 'opa' | 'opa-server'): PolicyDecision {
  if (!raw || typeof raw !== 'object') throw new Error('Policy decision is not an object');
  if (typeof raw.allow !== 'boolean') throw new Error('Policy decision has no boolean "allow" field');
  const violations: PolicyViolation[] = Array.isArray(raw.violations)
    ? raw.violations.map((v: any) => ({
        rule: String(v?.rule ?? 'unknown'),
        message: String(v?.message ?? ''),
        severity: String(v?.severity ?? 'medium'),
      }))
    : [];
  return {
    allow: raw.allow === true,
    requiresApproval: raw.requiresApproval === true,
    approvalSatisfied: raw.approvalSatisfied === true,
    reason: String(raw.reason ?? (raw.allow ? 'Allowed' : 'Denied')),
    category: String(raw.category ?? 'other'),
    violations,
    engine,
  };
}

/**
 * Evaluate a Rego policy. Throws PolicyEngineUnavailableError when the policy
 * engine is not reachable or returns an invalid answer. Callers MUST fail closed.
 */
export async function evaluatePolicy(opts: EvaluateOptions): Promise<PolicyDecision> {
  const timeoutMs = opts.timeoutMs ?? 5000;
  try {
    let raw: unknown;
    let engine: 'opa' | 'opa-server';
    if (opts.opaUrl ?? process.env.OPA_URL) {
      raw = await runOpaServer(opts.opaUrl ?? (process.env.OPA_URL as string), opts.input, timeoutMs);
      engine = 'opa-server';
    } else {
      const bin = opts.opaBin ?? process.env.OPA_BIN ?? 'opa';
      raw = await runOpaBinary(bin, opts.rego, opts.input, timeoutMs);
      engine = 'opa';
    }
    return normalizeDecision(raw, engine);
  } catch (e: any) {
    throw new PolicyEngineUnavailableError(e?.message ?? 'Policy engine unavailable');
  }
}

/** Test/simulate a policy against arbitrary input. Returns the raw decision or an error. */
export async function testPolicy(opts: {
  rego: string;
  input: PolicyInput;
  opaBin?: string;
  opaUrl?: string;
}): Promise<{ ok: true; decision: PolicyDecision } | { ok: false; error: string }> {
  try {
    const decision = await evaluatePolicy(opts);
    return { ok: true, decision };
  } catch (e: any) {
    return { ok: false, error: e?.message ?? 'Policy test failed' };
  }
}

export { DEFAULT_REGO_POLICY, POLICY_TEST_INPUT } from './default-policy';
