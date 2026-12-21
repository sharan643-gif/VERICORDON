# Security policy

VeriCordon is security-critical software. We welcome reports about vulnerabilities and
fail-open behaviour.

## Reporting a vulnerability

- Do not open a public issue with exploit details.
- Contact the maintainers privately with steps to reproduce, affected component, impact and
  any suggested fix.
- Please allow time to investigate and release a fix before public disclosure.

## Supported versions

Only the current main branch is supported with security fixes.

## Scope and expectations

In scope: gateway authorization bypass, capsule signature/expiry/revocation/budget bypass,
approval replay or operation substitution, tenant isolation breaks, receipt forgery or
tampering undetected by the verifier, secret leakage in logs/API responses, path traversal
or SSRF bypasses, policy engine fail-open conditions, authentication/CSRF flaws.

Known boundaries are documented and not vulnerabilities by themselves:

- STDIO proxying does not OS-sandbox a local process.
- The application has not been formally certified or independently audited.
- Demo development keys and default Compose secrets are for local use only.
- Rate limits are in-process and reset on restart.

See [docs/SECURITY.md](docs/SECURITY.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) for
implemented controls and residual risks.
