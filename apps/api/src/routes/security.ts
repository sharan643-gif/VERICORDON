import { Router } from 'express';
import { toIso } from '@vericordon/db';
import type { AppContext } from '../context';
import { HttpError, asyncHandler, parseJsonObject, parsePagination, requireRole } from '../http';
import { analyzeEventWithGemini, type AnalystEvent } from '../services/gemini';

function mapEvent(e: any) {
  return {
    id: e.id,
    agentId: e.agent_id,
    agentName: e.agent_name,
    capsuleId: e.capsule_id,
    serverId: e.server_id,
    serverName: e.server_name,
    toolName: e.tool_name,
    findingId: e.finding_id,
    category: e.category,
    severity: e.severity,
    detectionSource: e.detection_source,
    title: e.title,
    description: e.description,
    evidence: typeof e.evidence === 'string' ? JSON.parse(e.evidence) : e.evidence,
    remediation: e.remediation,
    enforcementResult: e.enforcement_result,
    requestId: e.request_id,
    createdAt: toIso(e.created_at),
  };
}

const SIGNAL_ORDER = ['category', 'agent', 'tool'];

export function securityRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get(
    '/events',
    asyncHandler(async (req, res) => {
      const { limit, offset, page } = parsePagination(req.query);
      const where: string[] = ['e.org_id = $1'];
      const params: unknown[] = [req.auth!.orgId];
      for (const [q, col] of [
        ['severity', 'e.severity'],
        ['category', 'e.category'],
        ['enforcement', 'e.enforcement_result'],
      ] as const) {
        const v = typeof req.query[q] === 'string' ? (req.query[q] as string) : '';
        if (v) {
          params.push(v);
          where.push(`${col} = $${params.length}`);
        }
      }
      if (typeof req.query.agentId === 'string' && req.query.agentId) {
        params.push(req.query.agentId);
        where.push(`e.agent_id = $${params.length}`);
      }
      if (typeof req.query.search === 'string' && req.query.search.trim()) {
        params.push(`%${req.query.search.trim()}%`);
        where.push(`(e.title ILIKE $${params.length} OR e.tool_name ILIKE $${params.length} OR e.id ILIKE $${params.length})`);
      }
      const whereSql = where.join(' AND ');
      const total = await ctx.db.one<any>(`SELECT COUNT(*)::int AS c FROM security_events e WHERE ${whereSql}`, params);
      const rows = await ctx.db.query<any>(
        `SELECT e.*, a.name AS agent_name, s.name AS server_name
           FROM security_events e
           LEFT JOIN agents a ON a.id = e.agent_id
           LEFT JOIN mcp_servers s ON s.id = e.server_id
          WHERE ${whereSql} ORDER BY e.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset],
      );
      res.json({ events: rows.rows.map(mapEvent), total: Number(total.c), page, limit });
    }),
  );

  r.get(
    '/events/:id',
    asyncHandler(async (req, res) => {
      const e = await ctx.db.one<any>(
        `SELECT e.*, a.name AS agent_name, s.name AS server_name FROM security_events e
           LEFT JOIN agents a ON a.id = e.agent_id LEFT JOIN mcp_servers s ON s.id = e.server_id
          WHERE e.id = $1 AND e.org_id = $2`,
        [req.params.id, req.auth!.orgId],
      );
      if (!e) throw new HttpError(404, 'Security event not found', 'not_found');
      res.json({ event: mapEvent(e), aiAvailable: Boolean(ctx.config.geminiApiKey) });
    }),
  );

  r.post(
    '/events/:id/analyze',
    requireRole('member'),
    asyncHandler(async (req, res) => {
      const e = await ctx.db.one<any>(
        `SELECT e.*, a.name AS agent_name, s.name AS server_name FROM security_events e
           LEFT JOIN agents a ON a.id = e.agent_id LEFT JOIN mcp_servers s ON s.id = e.server_id
          WHERE e.id = $1 AND e.org_id = $2`,
        [req.params.id, req.auth!.orgId],
      );
      if (!e) throw new HttpError(404, 'Security event not found', 'not_found');
      const ev = mapEvent(e);
      const payload: AnalystEvent = {
        id: ev.id,
        category: ev.category,
        severity: ev.severity,
        findingId: ev.findingId,
        detectionSource: ev.detectionSource,
        title: ev.title,
        description: ev.description,
        toolName: ev.toolName,
        evidence: parseJsonObject(ev.evidence),
        remediation: ev.remediation,
        enforcementResult: ev.enforcementResult,
        createdAt: ev.createdAt ?? '',
      };
      try {
        const result = await analyzeEventWithGemini(ctx, payload);
        res.json({ ...result, note: 'AI analysis is advisory only. Enforcement decisions are deterministic.' });
      } catch (err: any) {
        throw new HttpError(503, err?.message ?? 'AI analyst unavailable', 'ai_unavailable');
      }
    }),
  );

  r.get(
    '/summary',
    asyncHandler(async (req, res) => {
      const orgId = req.auth!.orgId;
      const bySeverity = await ctx.db.query<any>(`SELECT severity, COUNT(*)::int AS c FROM security_events WHERE org_id = $1 GROUP BY severity`, [orgId]);
      const byCategory = await ctx.db.query<any>(`SELECT category, COUNT(*)::int AS c FROM security_events WHERE org_id = $1 GROUP BY category ORDER BY c DESC LIMIT 12`, [orgId]);
      const totals = await ctx.db.one<any>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE severity IN ('high','critical'))::int AS incidents,
                COUNT(*) FILTER (WHERE enforcement_result = 'blocked')::int AS blocked,
                COUNT(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS today
           FROM security_events WHERE org_id = $1`,
        [orgId],
      );
      res.json({
        total: Number(totals.total),
        incidents: Number(totals.incidents),
        blocked: Number(totals.blocked),
        last24h: Number(totals.today),
        bySeverity: Object.fromEntries(bySeverity.rows.map((r) => [r.severity, Number(r.c)])),
        byCategory: byCategory.rows.map((r) => ({ category: r.category, count: Number(r.c) })),
      });
    }),
  );

  r.get(
    '/threat-intel',
    asyncHandler(async (req, res) => {
      const orgId = req.auth!.orgId;
      const categories = await ctx.db.query<any>(
        `SELECT category, COUNT(*)::int AS count,
                COUNT(*) FILTER (WHERE enforcement_result = 'blocked')::int AS blocked,
                MAX(severity) AS max_severity, MAX(created_at) AS last_seen
           FROM security_events WHERE org_id = $1 GROUP BY category ORDER BY count DESC`,
        [orgId],
      );
      const topTools = await ctx.db.query<any>(
        `SELECT tool_name, COUNT(*)::int AS count,
                COUNT(*) FILTER (WHERE enforcement_result = 'blocked')::int AS blocked
           FROM security_events WHERE org_id = $1 AND tool_name IS NOT NULL GROUP BY tool_name ORDER BY count DESC LIMIT 10`,
        [orgId],
      );
      const topAgents = await ctx.db.query<any>(
        `SELECT e.agent_id, a.name AS agent_name, COUNT(*)::int AS count,
                COUNT(*) FILTER (WHERE e.severity IN ('high','critical'))::int AS incidents
           FROM security_events e LEFT JOIN agents a ON a.id = e.agent_id
          WHERE e.org_id = $1 AND e.agent_id IS NOT NULL GROUP BY e.agent_id, a.name ORDER BY count DESC LIMIT 10`,
        [orgId],
      );
      const bySeverity = await ctx.db.query<any>(`SELECT severity, COUNT(*)::int AS c FROM security_events WHERE org_id = $1 GROUP BY severity`, [orgId]);
      const trend = await ctx.db.query<any>(
        `SELECT to_char(created_at, 'YYYY-MM-DD') AS day, COUNT(*)::int AS count,
                COUNT(*) FILTER (WHERE severity IN ('high','critical'))::int AS incidents
           FROM security_events WHERE org_id = $1 AND created_at > now() - interval '14 days' GROUP BY day ORDER BY day`,
        [orgId],
      );
      const detectors = await ctx.db.query<any>(
        `SELECT detection_source, COUNT(*)::int AS count FROM security_events WHERE org_id = $1 GROUP BY detection_source ORDER BY count DESC`,
        [orgId],
      );
      const MITRE_STYLE: Record<string, { name: string; description: string }> = {
        secret_exposure: { name: 'Credential Material in Tool Input', description: 'Secrets or credential formats were passed as tool arguments.' },
        credential_access: { name: 'Credential Store Access', description: 'Attempts to read SSH keys, cloud credentials, .env files or similar stores.' },
        suspicious_path: { name: 'Sensitive System Path Access', description: 'Access to sensitive OS paths.' },
        path_traversal: { name: 'Path Traversal', description: 'Parent-directory sequences used to escape a permitted scope.' },
        dangerous_shell: { name: 'Destructive Shell Command', description: 'Shell payloads with destructive or remote-execution patterns.' },
        destructive_operation: { name: 'Destructive Tool Invocation', description: 'Delete, drop, truncate or force-push style operations.' },
        suspicious_network: { name: 'Unsafe Network Destination', description: 'URLs using dangerous schemes or non-approved protocols.' },
        ssrf: { name: 'Server-Side Request Forgery', description: 'Requests to loopback, private networks or cloud metadata endpoints.' },
        tool_description_manipulation: { name: 'Tool Poisoning', description: 'Tool descriptions containing instructions aimed at AI agents or hidden characters.' },
        tool_schema_change: { name: 'Tool Schema Tampering', description: 'Tool input schema changed after approval.' },
        prompt_injection: { name: 'Prompt Injection Indicator', description: 'Argument text that looks like an instruction to an LLM.' },
        unusual_execution_sequence: { name: 'Anomalous Tool Sequence', description: 'Repeated blocked calls or unusual execution patterns.' },
        policy_violation: { name: 'Policy Violation', description: 'Operation blocked by the authorization policy.' },
        approval: { name: 'Approval Gate', description: 'Sensitive operations that required a human decision.' },
        policy_engine: { name: 'Policy Engine Failure', description: 'Policy engine unavailable; requests denied fail-closed.' },
      };
      res.json({
        categories: categories.rows.map((c) => ({
          category: c.category,
          count: Number(c.count),
          blocked: Number(c.blocked),
          lastSeen: toIso(c.last_seen),
          technique: MITRE_STYLE[c.category] ?? { name: c.category, description: '' },
        })),
        topTools: topTools.rows.map((t) => ({ toolName: t.tool_name, count: Number(t.count), blocked: Number(t.blocked) })),
        topAgents: topAgents.rows.map((a) => ({ agentId: a.agent_id, agentName: a.agent_name ?? 'unknown', count: Number(a.count), incidents: Number(a.incidents) })),
        bySeverity: Object.fromEntries(bySeverity.rows.map((s) => [s.severity, Number(s.c)])),
        trend: trend.rows.map((t) => ({ day: t.day, count: Number(t.count), incidents: Number(t.incidents) })),
        detectors: detectors.rows.map((d) => ({ source: d.detection_source, count: Number(d.count) })),
      });
    }),
  );

  return r;
}
