/**
 * Immutable baseline Rego policy. Every organisation is seeded with this policy.
 * It is fail-closed: anything not explicitly permitted by the Task Capsule is denied.
 * Keep this file in sync with infrastructure/opa/policies/vericordon.rego.
 */
export const DEFAULT_REGO_POLICY = "package vericordon\n\n# Baseline VeriCordon policy. Default deny. Version 1.\n# Input: { agent, capsule, tool, arguments, findings, approval, context }\n# Output: data.vericordon.decision\n\nallowed_by_capsule if {\n\tsome op in input.capsule.allowedOperations\n\top.serverId == input.tool.serverId\n\top.toolName == input.tool.name\n}\n\nmatched_op := op if {\n\tsome op in input.capsule.allowedOperations\n\top.serverId == input.tool.serverId\n\top.toolName == input.tool.name\n}\n\nforbidden_by_capsule if {\n\tsome op in input.capsule.forbiddenOperations\n\top.serverId == input.tool.serverId\n\top.toolName == input.tool.name\n}\n\nexpired if {\n\ttime.parse_rfc3339_ns(input.capsule.expiresAt) <= input.context.nowNs\n}\n\nbudget_exhausted if {\n\tinput.capsule.usedExecutions >= input.capsule.maxExecutions\n}\n\nrevoked if {\n\tinput.capsule.revoked == true\n}\n\nagent_inactive if {\n\tinput.agent.status != \"active\"\n}\n\nhigh_severity_finding if {\n\tsome f in input.findings\n\tf.severity in {\"high\", \"critical\"}\n}\n\ntool_requires_approval if {\n\tmatched_op.requiresApproval == true\n}\n\nsensitive_category if {\n\tinput.tool.category in {\n\t\t\"filesystem.delete\",\n\t\t\"database.destructive\",\n\t\t\"github.destructive\",\n\t\t\"shell.execute\",\n\t}\n}\n\ndefault approval_required := false\n\napproval_required if {\n\ttool_requires_approval\n}\n\napproval_required if {\n\tsensitive_category\n}\n\ndefault approval_valid := false\n\napproval_valid if {\n\tinput.approval.valid == true\n\tinput.approval.operationHash == input.context.operationHash\n}\n\nviolations_set contains {\"rule\": \"not_in_capsule\", \"severity\": \"high\", \"message\": sprintf(\"Tool '%s' on server '%s' is not permitted by the Task Capsule\", [input.tool.name, input.tool.serverId])} if {\n\tnot allowed_by_capsule\n}\n\nviolations_set contains {\"rule\": \"forbidden_by_capsule\", \"severity\": \"high\", \"message\": sprintf(\"Tool '%s' is explicitly forbidden by the Task Capsule\", [input.tool.name])} if {\n\tforbidden_by_capsule\n}\n\nviolations_set contains {\"rule\": \"capsule_expired\", \"severity\": \"high\", \"message\": \"The Task Capsule has expired\"} if {\n\texpired\n}\n\nviolations_set contains {\"rule\": \"capsule_revoked\", \"severity\": \"high\", \"message\": \"The Task Capsule has been revoked\"} if {\n\trevoked\n}\n\nviolations_set contains {\"rule\": \"agent_inactive\", \"severity\": \"high\", \"message\": \"The agent is not active\"} if {\n\tagent_inactive\n}\n\nviolations_set contains {\"rule\": \"budget_exhausted\", \"severity\": \"high\", \"message\": \"The Task Capsule execution budget is exhausted\"} if {\n\tbudget_exhausted\n}\n\nviolations_set contains {\"rule\": \"security_finding\", \"severity\": \"critical\", \"message\": sprintf(\"A high severity security finding blocks this operation: %s\", [f.title])} if {\n\tsome f in input.findings\n\tf.severity in {\"high\", \"critical\"}\n}\n\nviolations_set contains {\"rule\": \"approval_required\", \"severity\": \"medium\", \"message\": \"Human approval is required before this operation can run\"} if {\n\tapproval_required\n\tnot approval_valid\n}\n\nviolations := [v | some v in violations_set]\n\nallow := count(violations) == 0\n\nreason := \"Allowed by Task Capsule and policy\" if {\n\tallow\n}\n\nreason := concat(\"; \", [v.message | some v in violations]) if {\n\tnot allow\n}\n\ndecision := {\n\t\"allow\": allow,\n\t\"requiresApproval\": approval_required,\n\t\"approvalSatisfied\": approval_valid,\n\t\"reason\": reason,\n\t\"category\": input.tool.category,\n\t\"violations\": violations,\n}\n";

export const POLICY_TEST_INPUT = {
  agent: { id: 'agt_example', status: 'active' },
  capsule: {
    id: 'vc_cap_example',
    allowedOperations: [{ serverId: 'srv_example', toolName: 'read_file', requiresApproval: false }],
    forbiddenOperations: [],
    maxExecutions: 10,
    usedExecutions: 0,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    revoked: false,
  },
  tool: { name: 'read_file', serverId: 'srv_example', category: 'filesystem.read', description: '' },
  arguments: { path: 'docs/README.md' },
  findings: [],
  approval: { valid: false, operationHash: '' },
  context: { nowNs: Date.now() * 1_000_000, operationHash: '', requestId: 'req_example' },
} as const;
