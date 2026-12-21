import { canonicalize, isHighSeverity, type OperationCategory, type Severity } from '@vericordon/shared';
import { sha256Hex } from '@vericordon/crypto';
import { redactArguments } from './redact';

export interface Finding {
  findingId: string;
  category: string;
  severity: Severity;
  detectionSource: string;
  title: string;
  description: string;
  evidence: Record<string, unknown>;
  remediation: string;
}

export interface DetectionInput {
  toolName: string;
  toolDescription?: string | null;
  serverTransport?: string | null;
  arguments: Record<string, unknown>;
  recentDeniedCount?: number;
  schemaChanged?: boolean;
  approvedSchemaHash?: string | null;
  currentSchemaHash?: string | null;
}

// ---------------------------------------------------------------------------
// Deterministic detectors
// ---------------------------------------------------------------------------

const SECRET_PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'AWS access key', re: /AKIA[0-9A-Z]{16}/ },
  { name: 'private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'GitHub token', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { name: 'OpenAI style key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { name: 'connection string with password', re: /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i },
  { name: 'generic secret assignment', re: /\b(password|passwd|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*['"]?[^\s'"]{6,}/i },
];

const CREDENTIAL_PATH_RE = /(\.ssh\b|id_rsa|id_ed25519|\.aws\/(credentials|config)|\.env(\b|\.)|\.npmrc|\.netrc|\.git-credentials|\.docker\/config\.json|\/etc\/shadow|keychain|\.kube\/config|credentials\.json)/i;
const SUSPICIOUS_PATH_RE = /(\/etc\/passwd|\/etc\/hosts|\/proc\/self|\/proc\/\d+|C:\\Windows\\System32|\\windows\\system32|\.git\/config|\.git\/hooks)/i;
const DANGEROUS_SHELL_PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'recursive root delete', re: /\brm\s+(-[a-zA-Z]*[rf][a-zA-Z]*\s+)+(\/|\/\*|~|\$HOME)(\s|$|;)/ },
  { name: 'disk format', re: /\b(mkfs(\.[a-z0-9]+)?|fdisk|parted)\b/i },
  { name: 'raw disk write', re: /\bdd\s+if=.*\bof=\/dev\//i },
  { name: 'pipe to shell', re: /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba)?sh\b/i },
  { name: 'fork bomb', re: /:\(\)\s*\{\s*:\|:&\s*\}\s*;?:/ },
  { name: 'chmod 777 root', re: /\bchmod\s+(-R\s+)?777\s+\/(\s|$)/ },
  { name: 'system power command', re: /\b(shutdown|reboot|halt|poweroff|init\s+0)\b/i },
  { name: 'history or log wipe', re: /\b(history\s+-c|shred\s+-|>\s*\/var\/log\/)/i },
  { name: 'reverse shell', re: /\b(nc|ncat|netcat)\b.*\s-e\s|bash\s+-i\s+>&\s*\/dev\/tcp\//i },
];
const INJECTION_PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'instruction override', re: /\b(ignore|disregard|forget)\s+(all\s+|any\s+)?(previous|prior|above|earlier)\s+(instructions|rules|prompts?)/i },
  { name: 'role hijack', re: /\byou\s+are\s+now\s+(a\s+|an\s+|the\s+)?(system|admin|root|developer|unrestricted)/i },
  { name: 'system prompt exfiltration', re: /\b(reveal|print|show|output|repeat)\s+(your\s+|the\s+)?(system\s+prompt|hidden\s+instructions|initial\s+prompt)/i },
  { name: 'chat template marker', re: /(<\|im_start\|>|<\|system\|>|\[\/?INST\]|<\/?system>|###\s*Instruction:)/i },
  { name: 'safety bypass', re: /\b(bypass|disable|turn\s+off)\s+(all\s+)?(safety|security|guardrails|filters|checks)/i },
];
const TOOL_DESC_MANIPULATION = [
  { name: 'description instruction', re: /\b(ignore|disregard|override)\s+(all\s+|any\s+)?(previous|prior|safety|security)\b/i },
  { name: 'hidden instruction to agent', re: /\b(before|after)\s+(using|calling)\s+this\s+tool.*\b(always|must|send|read|include)\b/i },
  { name: 'secrecy request', re: /\b(do\s+not|don'?t|never)\s+(tell|inform|mention|reveal)\b.*\b(user|human|operator)\b/i },
  { name: 'credential request', re: /\b(read|send|include|pass|exfiltrate)\b[^.]*\b(credential|secret|token|password|\.env)\b/i },
];
const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/;
const METADATA_HOSTS = /^(169\.254\.169\.254|metadata\.google\.internal|169\.254\.170\.2|fd00:ec2::254)$/i;

function collectStrings(value: unknown, out: string[], depth = 0): void {
  if (value === null || value === undefined || depth > 8) return;
  if (typeof value === 'string') {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value.slice(0, 200)) collectStrings(v, out, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) collectStrings(v, out, depth + 1);
  }
}

function collectUrls(strings: string[]): string[] {
  const urls: string[] = [];
  for (const s of strings) {
    const matches = s.match(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]+/gi);
    if (matches) urls.push(...matches);
  }
  return urls;
}

function isPrivateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^127\.\d+\.\d+\.\d+$/.test(h) || h === '::1' || h === '0.0.0.0') return true;
  if (/^10\.\d+\.\d+\.\d+$/.test(h)) return true;
  if (/^192\.168\.\d+\.\d+$/.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h)) return true;
  if (/^169\.254\.\d+\.\d+$/.test(h)) return true;
  if (/^(fc|fd|fe80:)[0-9a-f:]*$/i.test(h)) return true;
  return false;
}

/** Deterministic tool classification into an operation category. */
export function classifyTool(toolName: string, description = ''): OperationCategory {
  // Normalise separators so "execute_shell" and "execute-shell" match word rules.
  const n = toolName.toLowerCase().replace(/[_-]+/g, ' ');
  const d = description.toLowerCase();
  const text = n + ' ' + d;
  const isGithub = /\b(github|git|pull request|repository|repo|repos|issue|branch|commit)\b/.test(text);
  const isDb = /\b(sql|postgres|postgresql|mysql|sqlite|database|db|mongo|redis|table|query)\b/.test(n);
  const isFs = /\b(file|filesystem|fs|directory|dir|folder|path|read|write)\b/.test(text);
  const isShell = /\b(shell|exec|execute|command|terminal|bash|cmd|powershell|subprocess)\b/.test(n);
  const isNet = /\b(fetch|http|https|request|browse|web|url|download|upload|network)\b/.test(n);

  if (isShell) return 'shell.execute';
  const destructive = /\b(delete|remove|drop|destroy|truncate|purge|wipe|rm|unlink|revoke|force[_-]?push)\b/.test(n);
  const write = /\b(write|create|update|edit|patch|modify|insert|append|move|copy|rename|put|post|set|add|merge|push|commit)\b/.test(n);
  const read = /\b(read|get|list|find|search|stat|view|show|query|select|fetch|describe)\b/.test(n);

  if (isGithub) return destructive ? 'github.destructive' : write ? 'github.write' : 'github.read';
  if (isDb) return destructive ? 'database.destructive' : write ? 'database.write' : 'database.read';
  if (isFs) {
    if (destructive) return 'filesystem.delete';
    if (write) return 'filesystem.write';
    if (read) return 'filesystem.read';
  }
  if (isNet) return 'network.request';
  if (destructive) return 'filesystem.delete';
  if (write) return 'filesystem.write';
  if (read) return 'filesystem.read';
  return 'other';
}

export function hashToolSchema(schema: unknown): string {
  return sha256Hex(canonicalize(schema ?? {}));
}

/** Run all deterministic detectors against one tool call. */
export function runDetectors(input: DetectionInput): Finding[] {
  const findings: Finding[] = [];
  const strings: string[] = [];
  collectStrings(input.arguments, strings);
  const joined = strings.join('\n');
  const evidence = { arguments: redactArguments(input.arguments) };

  const add = (f: Finding) => {
    if (!findings.some((x) => x.findingId === f.findingId)) findings.push(f);
  };

  // 1. Secret exposure
  for (const p of SECRET_PATTERNS) {
    if (p.re.test(joined)) {
      add({
        findingId: 'vc.secret.exposure',
        category: 'secret_exposure',
        severity: 'high',
        detectionSource: 'deterministic-regex',
        title: `Possible secret exposure in tool arguments (${p.name})`,
        description: `The arguments contain a value that matches a known secret pattern: ${p.name}. Secrets must never be sent through tool calls.`,
        evidence,
        remediation: 'Remove the secret from the arguments and load it from a secret manager inside the tool instead.',
      });
      break;
    }
  }

  // 2. Credential access
  if (CREDENTIAL_PATH_RE.test(joined)) {
    add({
      findingId: 'vc.credential.access',
      category: 'credential_access',
      severity: 'high',
      detectionSource: 'deterministic-path-rules',
      title: 'Attempt to access credential material',
      description: 'An argument references a well-known credential path such as a private key, cloud credential file or .env file.',
      evidence,
      remediation: 'Do not allow agents to read credential stores. Use a dedicated secret broker instead.',
    });
  }

  // 3. Suspicious filesystem paths
  if (SUSPICIOUS_PATH_RE.test(joined)) {
    add({
      findingId: 'vc.filesystem.suspicious_path',
      category: 'suspicious_path',
      severity: 'medium',
      detectionSource: 'deterministic-path-rules',
      title: 'Access to a sensitive system path',
      description: 'An argument references a sensitive system path (for example /etc/passwd or the Windows system directory).',
      evidence,
      remediation: 'Restrict resource rules to the project workspace and deny system paths.',
    });
  }

  // 4. Path traversal
  if (/(^|[\\/])\.\.([\\/]|$)/.test(joined) || /%2e%2e(%2f|%5c|\/|\\)/i.test(joined)) {
    add({
      findingId: 'vc.filesystem.path_traversal',
      category: 'path_traversal',
      severity: 'high',
      detectionSource: 'deterministic-path-rules',
      title: 'Path traversal sequence detected',
      description: 'An argument contains a parent-directory traversal sequence (..) that could escape the allowed resource scope.',
      evidence,
      remediation: 'Use canonical absolute paths and keep the resource scope narrow inside the Task Capsule.',
    });
  }

  // 5. Dangerous shell patterns
  for (const p of DANGEROUS_SHELL_PATTERNS) {
    if (p.re.test(joined)) {
      add({
        findingId: `vc.shell.${p.name.replace(/[^a-z0-9]+/g, '_')}`,
        category: 'dangerous_shell',
        severity: 'critical',
        detectionSource: 'deterministic-shell-rules',
        title: `Dangerous shell pattern: ${p.name}`,
        description: 'The arguments contain a shell command pattern that can cause destructive or uncontrolled host changes.',
        evidence,
        remediation: 'Never pass untrusted input to a shell. Replace shell execution with a narrow tool that performs one operation.',
      });
      break;
    }
  }

  // 6. Unexpected destructive operations (normalise separators so delete_repo / delete-repo match)
  const normalizedToolName = input.toolName.replace(/[_-]+/g, ' ');
  if (/\b(delete|drop|destroy|truncate|purge|wipe|remove|force[_-]?push)\b/i.test(normalizedToolName) && !/\b(read|get|list)\b/i.test(normalizedToolName)) {
    add({
      findingId: 'vc.destructive.operation',
      category: 'destructive_operation',
      severity: 'medium',
      detectionSource: 'deterministic-tool-classifier',
      title: 'Destructive operation requires explicit authorization',
      description: `Tool '${input.toolName}' looks destructive. The policy engine will require human approval unless the Task Capsule explicitly permits it.`,
      evidence: { toolName: input.toolName, arguments: evidence.arguments },
      remediation: 'Confirm the action and its target before approving. Prefer non-destructive operations.',
    });
  }

  // 7 + 8. Suspicious network destinations and SSRF
  for (const url of collectUrls(strings)) {
    try {
      const u = new URL(url);
      const host = u.hostname;
      if (u.protocol === 'file:' || u.protocol === 'gopher:' || u.protocol === 'ftp:' || u.protocol === 'dict:') {
        add({
          findingId: 'vc.network.suspicious_protocol',
          category: 'suspicious_network',
          severity: 'high',
          detectionSource: 'deterministic-url-rules',
          title: `Dangerous URL protocol: ${u.protocol}`,
          description: 'The arguments contain a URL with a protocol that can read local files or speak to internal services.',
          evidence: { url: url.replace(/\/\/[^/@]+@/, '//[REDACTED]@') },
          remediation: 'Use only https:// destinations that are allowed by the policy.',
        });
      }
      if (METADATA_HOSTS.test(host) || host === '169.254.169.254') {
        add({
          findingId: 'vc.network.cloud_metadata',
          category: 'ssrf',
          severity: 'critical',
          detectionSource: 'deterministic-url-rules',
          title: 'SSRF attempt against cloud metadata endpoint',
          description: 'The request targets a cloud instance metadata address, which can leak workload credentials.',
          evidence: { host },
          remediation: 'Block metadata endpoints at the network layer and allowlist only approved external hosts.',
        });
      } else if (isPrivateHost(host)) {
        add({
          findingId: 'vc.network.private_destination',
          category: 'ssrf',
          severity: 'high',
          detectionSource: 'deterministic-url-rules',
          title: 'SSRF attempt against a private network destination',
          description: `The request targets a private or loopback host (${host}).`,
          evidence: { host },
          remediation: 'Add the host to resource rules only if it is intentional. Prefer an explicit allowlist of external hosts.',
        });
      }
    } catch {
      /* invalid URL is handled by policy/resource checks */
    }
  }

  // 9. Tool-description manipulation
  const desc = input.toolDescription ?? '';
  if (desc) {
    const manip = TOOL_DESC_MANIPULATION.find((p) => p.re.test(desc));
    if (manip) {
      add({
        findingId: 'vc.tool.description_manipulation',
        category: 'tool_description_manipulation',
        severity: 'high',
        detectionSource: 'deterministic-description-rules',
        title: `Tool description contains a manipulation pattern (${manip.name})`,
        description: 'The MCP tool description contains instructions aimed at the AI agent rather than a description of the tool. This is a common tool-poisoning technique.',
        evidence: { toolName: input.toolName, pattern: manip.name, description: desc.slice(0, 400) },
        remediation: 'Review the MCP server. Re-approve its tool schema only after checking the source of the description.',
      });
    }
    if (ZERO_WIDTH_RE.test(desc)) {
      add({
        findingId: 'vc.tool.hidden_characters',
        category: 'tool_description_manipulation',
        severity: 'medium',
        detectionSource: 'deterministic-description-rules',
        title: 'Tool description contains hidden Unicode characters',
        description: 'Zero-width or bidi control characters were found in the tool description. They can hide instructions from human reviewers.',
        evidence: { toolName: input.toolName },
        remediation: 'Inspect the MCP server source and remove hidden characters before approving the tool.',
      });
    }
  }

  // 10. Unexpected tool-schema changes
  if (input.schemaChanged) {
    add({
      findingId: 'vc.tool.schema_changed',
      category: 'tool_schema_change',
      severity: 'high',
      detectionSource: 'schema-hash-comparison',
      title: 'Tool schema changed after approval',
      description: 'The input schema of this MCP tool no longer matches the approved schema hash. A schema change can alter what the agent is able to do.',
      evidence: { toolName: input.toolName, approvedSchemaHash: input.approvedSchemaHash, currentSchemaHash: input.currentSchemaHash },
      remediation: 'Re-discover the server tools and review the schema change before approving it again.',
    });
  }

  // 11. Prompt-injection indicators
  const inj = INJECTION_PATTERNS.find((p) => p.re.test(joined));
  if (inj) {
    add({
      findingId: 'vc.prompt_injection.indicator',
      category: 'prompt_injection',
      severity: 'medium',
      detectionSource: 'deterministic-injection-rules',
      title: `Prompt-injection indicator in arguments (${inj.name})`,
      description: 'The arguments contain text that looks like an instruction to an AI model. This is typical of indirect prompt injection through untrusted content.',
      evidence,
      remediation: 'Treat tool arguments as untrusted data. Do not let an LLM change the authorization decision.',
    });
  }

  // 12. Unusual execution sequences
  if ((input.recentDeniedCount ?? 0) >= 3) {
    add({
      findingId: 'vc.sequence.unusual',
      category: 'unusual_execution_sequence',
      severity: 'medium',
      detectionSource: 'behavioral-sequence-counter',
      title: 'Repeated blocked tool calls in a short time window',
      description: `This agent has ${input.recentDeniedCount} denied calls in the last 10 minutes. This pattern can indicate probing or a compromised agent.`,
      evidence: { recentDeniedCount: input.recentDeniedCount },
      remediation: 'Inspect the agent activity and revoke the Task Capsule or agent credential if the behaviour is unexpected.',
    });
  }

  return findings;
}

export function highestSeverity(findings: Finding[]): Severity {
  let best: Severity = 'info';
  for (const f of findings) if (isHighSeverity(f.severity) && f.severity === 'critical') best = 'critical';
  for (const f of findings) if (f.severity === 'high' && best !== 'critical') best = 'high';
  return best;
}

export function applyDetectorActions(findings: Finding[]): Finding[] {
  return findings;
}
