const SENSITIVE_KEY_RE = /(token|secret|password|passwd|api[_-]?key|authorization|cookie|credential|private[_-]?key|session)/i;

/** Redact sensitive looking fields from an arbitrary arguments object. */
export function redactArguments(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 6) return '[TRUNCATED]';
  if (typeof value === 'string') {
    let s = value;
    // Redact common credential patterns embedded in strings.
    s = s.replace(/\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|token)\s*[:=]\s*['"]?[^\s'"]{4,}/gi, '$1=[REDACTED]');
    s = s.replace(/([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)[^/\s@]+@/gi, '$1[REDACTED]@');
    s = s.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]');
    s = s.replace(/((?:sk|pk|api|key|token|secret)[-_]?[A-Za-z0-9]{12,})/g, '[REDACTED]');
    s = s.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]');
    s = s.replace(/(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, '[REDACTED_TOKEN]');
    s = s.replace(/AKIA[0-9A-Z]{16}/g, '[REDACTED_AWS_KEY]');
    return s.length > 600 ? s.slice(0, 600) + '…[truncated]' : s;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redactArguments(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (count++ >= 50) {
        out['…'] = '[TRUNCATED]';
        break;
      }
      out[k] = SENSITIVE_KEY_RE.test(k) ? (v === null || v === undefined ? v : '[REDACTED]') : redactArguments(v, depth + 1);
    }
    return out;
  }
  return String(value);
}
