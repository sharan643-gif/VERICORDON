import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_REGO_POLICY,
  POLICY_TEST_INPUT,
  PolicyEngineUnavailableError,
  evaluatePolicy,
  testPolicy,
  type PolicyInput,
} from '@vericordon/policy-engine';
import { resolveOpaBin, REPO_ROOT } from '../helpers/harness';

const OPA_BIN = resolveOpaBin();
const skip = OPA_BIN ? false : 'OPA binary not found (set OPA_BIN or place it at .tools/bin/opa)';
const opaOpts = { opaBin: OPA_BIN ?? undefined };

function baseInput(): PolicyInput {
  const input = JSON.parse(JSON.stringify(POLICY_TEST_INPUT)) as PolicyInput;
  input.context.nowNs = Date.now() * 1_000_000;
  input.capsule.expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  return input;
}

test('DEFAULT_REGO_POLICY matches infrastructure/opa/policies/vericordon.rego', () => {
  const file = resolve(REPO_ROOT, 'infrastructure/opa/policies/vericordon.rego');
  assert.equal(existsSync(file), true, 'infrastructure policy file must exist');
  assert.equal(readFileSync(file, 'utf8').trim(), DEFAULT_REGO_POLICY.trim());
});

test('baseline policy allows a permitted read_file call', { skip }, async () => {
  const res = await testPolicy({ rego: DEFAULT_REGO_POLICY, input: baseInput(), ...opaOpts });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.decision.allow, true);
  assert.equal(res.decision.requiresApproval, false);
  assert.equal(res.decision.violations.length, 0);
  assert.equal(res.decision.engine, 'opa');
});

test('baseline policy denies tools that are not in the capsule', { skip }, async () => {
  const input = baseInput();
  input.tool = { ...input.tool, name: 'write_file' };
  input.tool.category = 'filesystem.write';
  const res = await testPolicy({ rego: DEFAULT_REGO_POLICY, input, ...opaOpts });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.decision.allow, false);
  assert.ok(res.decision.violations.some((v) => v.rule === 'not_in_capsule'));
});

test('baseline policy denies explicitly forbidden tools', { skip }, async () => {
  const input = baseInput();
  input.capsule.forbiddenOperations = [{ serverId: 'srv_example', toolName: 'read_file' }];
  const res = await testPolicy({ rego: DEFAULT_REGO_POLICY, input, ...opaOpts });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.decision.allow, false);
  assert.ok(res.decision.violations.some((v) => v.rule === 'forbidden_by_capsule'));
});

test('baseline policy denies expired, revoked, exhausted and inactive-agent states', { skip }, async () => {
  const cases: { name: string; mutate: (i: PolicyInput) => void; rule: string }[] = [
    { name: 'expired', mutate: (i) => (i.capsule.expiresAt = new Date(Date.now() - 60_000).toISOString()), rule: 'capsule_expired' },
    { name: 'revoked', mutate: (i) => (i.capsule.revoked = true), rule: 'capsule_revoked' },
    { name: 'budget', mutate: (i) => (i.capsule.usedExecutions = i.capsule.maxExecutions), rule: 'budget_exhausted' },
    { name: 'agent', mutate: (i) => (i.agent.status = 'revoked'), rule: 'agent_inactive' },
  ];
  for (const c of cases) {
    const input = baseInput();
    c.mutate(input);
    const res = await testPolicy({ rego: DEFAULT_REGO_POLICY, input, ...opaOpts });
    assert.equal(res.ok, true, `${c.name}: ${!res.ok ? res.error : ''}`);
    if (!res.ok) continue;
    assert.equal(res.decision.allow, false, c.name);
    assert.ok(res.decision.violations.some((v) => v.rule === c.rule), `${c.name}: expected ${c.rule}, got ${res.decision.violations.map((v) => v.rule).join(',')}`);
  }
});

test('baseline policy blocks high and critical deterministic findings', { skip }, async () => {
  for (const severity of ['high', 'critical']) {
    const input = baseInput();
    input.findings = [{ category: 'path_traversal', severity, title: 'Path traversal detected' }];
    const res = await testPolicy({ rego: DEFAULT_REGO_POLICY, input, ...opaOpts });
    assert.equal(res.ok, true);
    if (!res.ok) continue;
    assert.equal(res.decision.allow, false);
    assert.ok(res.decision.violations.some((v) => v.rule === 'security_finding' && v.severity === 'critical'));
  }
  // Medium findings are recorded but do not block by themselves.
  const medium = baseInput();
  medium.findings = [{ category: 'prompt_injection', severity: 'medium', title: 'Indicator' }];
  const res = await testPolicy({ rego: DEFAULT_REGO_POLICY, input: medium, ...opaOpts });
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.decision.allow, true);
});

test('approval-gated tools require a valid approval bound to the operation hash', { skip }, async () => {
  const input = baseInput();
  input.capsule.allowedOperations = [{ serverId: 'srv_example', toolName: 'read_file', requiresApproval: true }];
  const noApproval = await testPolicy({ rego: DEFAULT_REGO_POLICY, input, ...opaOpts });
  assert.equal(noApproval.ok, true);
  if (!noApproval.ok) return;
  assert.equal(noApproval.decision.allow, false);
  assert.equal(noApproval.decision.requiresApproval, true);
  assert.equal(noApproval.decision.approvalSatisfied, false);
  assert.deepEqual(noApproval.decision.violations.map((v) => v.rule), ['approval_required']);

  const wrongOp = baseInput();
  wrongOp.capsule.allowedOperations = input.capsule.allowedOperations;
  wrongOp.context.operationHash = 'op-hash-1';
  wrongOp.approval = { valid: true, operationHash: 'op-hash-2' };
  const wrong = await testPolicy({ rego: DEFAULT_REGO_POLICY, input: wrongOp, ...opaOpts });
  assert.equal(wrong.ok, true);
  if (wrong.ok) {
    assert.equal(wrong.decision.allow, false);
    assert.equal(wrong.decision.approvalSatisfied, false);
  }

  const ok = baseInput();
  ok.capsule.allowedOperations = input.capsule.allowedOperations;
  ok.context.operationHash = 'op-hash-1';
  ok.approval = { valid: true, operationHash: 'op-hash-1' };
  const approved = await testPolicy({ rego: DEFAULT_REGO_POLICY, input: ok, ...opaOpts });
  assert.equal(approved.ok, true);
  if (approved.ok) {
    assert.equal(approved.decision.allow, true);
    assert.equal(approved.decision.requiresApproval, true);
    assert.equal(approved.decision.approvalSatisfied, true);
  }
});

test('sensitive categories require approval even without a capsule flag', { skip }, async () => {
  const input = baseInput();
  input.tool = { ...input.tool, category: 'shell.execute', name: 'read_file' };
  const res = await testPolicy({ rego: DEFAULT_REGO_POLICY, input, ...opaOpts });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.decision.allow, false);
  assert.equal(res.decision.requiresApproval, true);
  assert.ok(res.decision.violations.some((v) => v.rule === 'approval_required'));
});

test('policy engine fails closed: invalid Rego, missing decision, bad binary and unknown OPA URL', { skip }, async () => {
  const invalid = await testPolicy({ rego: 'package vericordon\ndecision := {', input: baseInput(), ...opaOpts });
  assert.equal(invalid.ok, false);
  assert.match(!invalid.ok ? invalid.error : '', /OPA|error|failed|unexpected/i);

  const noDecision = await testPolicy({ rego: 'package vericordon\nfoo := 1', input: baseInput(), ...opaOpts });
  assert.equal(noDecision.ok, false);

  const notObject = await testPolicy({ rego: 'package vericordon\ndecision := 42', input: baseInput(), ...opaOpts });
  assert.equal(notObject.ok, false);

  await assert.rejects(
    () => evaluatePolicy({ rego: DEFAULT_REGO_POLICY, input: baseInput(), opaBin: resolve(REPO_ROOT, 'does-not-exist-opa-bin') }),
    (e: unknown) => e instanceof PolicyEngineUnavailableError,
  );
  const badServer = await testPolicy({ rego: DEFAULT_REGO_POLICY, input: baseInput(), opaUrl: 'http://127.0.0.1:1' });
  assert.equal(badServer.ok, false);
});

test('evaluation runs real OPA: a custom permissive policy changes the decision', { skip }, async () => {
  const permissive = `package vericordon
decision := {
  "allow": true,
  "requiresApproval": false,
  "approvalSatisfied": false,
  "reason": "permissive test policy",
  "category": input.tool.category,
  "violations": [],
}`;
  const input = baseInput();
  input.tool = { ...input.tool, name: 'write_file' };
  const res = await testPolicy({ rego: permissive, input, ...opaOpts });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.decision.allow, true);
  assert.equal(res.decision.reason, 'permissive test policy');
});
