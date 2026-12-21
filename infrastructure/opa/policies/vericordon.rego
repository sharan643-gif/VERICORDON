package vericordon

# Baseline VeriCordon policy. Default deny. Version 1.
# Input: { agent, capsule, tool, arguments, findings, approval, context }
# Output: data.vericordon.decision

allowed_by_capsule if {
	some op in input.capsule.allowedOperations
	op.serverId == input.tool.serverId
	op.toolName == input.tool.name
}

matched_op := op if {
	some op in input.capsule.allowedOperations
	op.serverId == input.tool.serverId
	op.toolName == input.tool.name
}

forbidden_by_capsule if {
	some op in input.capsule.forbiddenOperations
	op.serverId == input.tool.serverId
	op.toolName == input.tool.name
}

expired if {
	time.parse_rfc3339_ns(input.capsule.expiresAt) <= input.context.nowNs
}

budget_exhausted if {
	input.capsule.usedExecutions >= input.capsule.maxExecutions
}

revoked if {
	input.capsule.revoked == true
}

agent_inactive if {
	input.agent.status != "active"
}

high_severity_finding if {
	some f in input.findings
	f.severity in {"high", "critical"}
}

tool_requires_approval if {
	matched_op.requiresApproval == true
}

sensitive_category if {
	input.tool.category in {
		"filesystem.delete",
		"database.destructive",
		"github.destructive",
		"shell.execute",
	}
}

default approval_required := false

approval_required if {
	tool_requires_approval
}

approval_required if {
	sensitive_category
}

default approval_valid := false

approval_valid if {
	input.approval.valid == true
	input.approval.operationHash == input.context.operationHash
}

violations_set contains {"rule": "not_in_capsule", "severity": "high", "message": sprintf("Tool '%s' on server '%s' is not permitted by the Task Capsule", [input.tool.name, input.tool.serverId])} if {
	not allowed_by_capsule
}

violations_set contains {"rule": "forbidden_by_capsule", "severity": "high", "message": sprintf("Tool '%s' is explicitly forbidden by the Task Capsule", [input.tool.name])} if {
	forbidden_by_capsule
}

violations_set contains {"rule": "capsule_expired", "severity": "high", "message": "The Task Capsule has expired"} if {
	expired
}

violations_set contains {"rule": "capsule_revoked", "severity": "high", "message": "The Task Capsule has been revoked"} if {
	revoked
}

violations_set contains {"rule": "agent_inactive", "severity": "high", "message": "The agent is not active"} if {
	agent_inactive
}

violations_set contains {"rule": "budget_exhausted", "severity": "high", "message": "The Task Capsule execution budget is exhausted"} if {
	budget_exhausted
}

violations_set contains {"rule": "security_finding", "severity": "critical", "message": sprintf("A high severity security finding blocks this operation: %s", [f.title])} if {
	some f in input.findings
	f.severity in {"high", "critical"}
}

violations_set contains {"rule": "approval_required", "severity": "medium", "message": "Human approval is required before this operation can run"} if {
	approval_required
	not approval_valid
}

violations := [v | some v in violations_set]

allow := count(violations) == 0

reason := "Allowed by Task Capsule and policy" if {
	allow
}

reason := concat("; ", [v.message | some v in violations]) if {
	not allow
}

decision := {
	"allow": allow,
	"requiresApproval": approval_required,
	"approvalSatisfied": approval_valid,
	"reason": reason,
	"category": input.tool.category,
	"violations": violations,
}
