import { Router } from 'express';
import { toIso } from '@vericordon/db';
import type { AppContext } from '../context';
import { asyncHandler } from '../http';

function lastNDays(n: number): string[] {
  const days: string[] = [];
  for (let i = n - 1; i >= 0; i--) days.push(new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10));
  return days;
}

export function dashboardRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get(
    '/summary',
    asyncHandler(async (req, res) => {
      const orgId = req.auth!.orgId;
      const counts = await ctx.db.one<any>(
        `SELECT
           (SELECT COUNT(*)::int FROM agents WHERE org_id = $1) AS agents_total,
           (SELECT COUNT(*)::int FROM agents WHERE org_id = $1 AND status = 'active') AS agents_active,
           (SELECT COUNT(*)::int FROM mcp_servers WHERE org_id = $1) AS servers_total,
           (SELECT COUNT(*)::int FROM mcp_servers WHERE org_id = $1 AND health_status = 'healthy') AS servers_healthy,
           (SELECT COUNT(*)::int FROM mcp_tools WHERE org_id = $1) AS tools_total,
           (SELECT COUNT(*)::int FROM task_capsules WHERE org_id = $1 AND status = 'active' AND expires_at > now()) AS capsules_active,
           (SELECT COUNT(*)::int FROM task_capsules WHERE org_id = $1) AS capsules_total,
           (SELECT COUNT(*)::int FROM approvals WHERE org_id = $1 AND status = 'pending' AND expires_at > now()) AS approvals_pending,
           (SELECT COUNT(*)::int FROM execution_receipts WHERE org_id = $1 AND decision = 'deny') AS receipts_blocked,
           (SELECT COUNT(*)::int FROM execution_receipts WHERE org_id = $1 AND decision = 'allow') AS receipts_allowed,
           (SELECT COUNT(*)::int FROM execution_receipts WHERE org_id = $1) AS receipts_total,
           (SELECT COUNT(*)::int FROM execution_receipts WHERE org_id = $1 AND created_at > now() - interval '24 hours') AS receipts_24h,
           (SELECT COUNT(*)::int FROM security_events WHERE org_id = $1 AND category = 'policy_violation') AS policy_violations,
           (SELECT COUNT(*)::int FROM security_events WHERE org_id = $1 AND severity IN ('high','critical')) AS incidents,
           (SELECT COUNT(*)::int FROM security_events WHERE org_id = $1) AS events_total,
           (SELECT COUNT(*)::int FROM security_events WHERE org_id = $1 AND created_at > now() - interval '24 hours') AS events_24h,
           (SELECT COUNT(*)::int FROM execution_receipts r JOIN receipt_batches b ON b.id = r.batch_id WHERE r.org_id = $1 AND b.status = 'anchored') AS receipts_anchored,
           (SELECT COUNT(*)::int FROM execution_receipts WHERE org_id = $1 AND decision = 'allow' AND batch_id IS NULL) AS receipts_unbatched,
           (SELECT COUNT(*)::int FROM receipt_batches WHERE org_id = $1 AND status = 'anchored') AS batches_anchored,
           (SELECT COUNT(*)::int FROM receipt_batches WHERE org_id = $1 AND status = 'failed') AS batches_failed,
           (SELECT COUNT(*)::int FROM receipt_batches WHERE org_id = $1 AND status = 'pending') AS batches_pending
        `,
        [orgId],
      );

      const recent = await ctx.db.query<any>(
        `SELECT r.receipt_id, r.tool_name, r.decision, r.reason, r.timestamp, r.capsule_id, r.batch_id, a.name AS agent_name, s.name AS server_name
           FROM execution_receipts r LEFT JOIN agents a ON a.id = r.agent_id LEFT JOIN mcp_servers s ON s.id = r.server_id
          WHERE r.org_id = $1 ORDER BY r.seq DESC LIMIT 12`,
        [orgId],
      );

      const days = lastNDays(7);
      const seriesRows = await ctx.db.query<any>(
        `SELECT to_char(created_at, 'YYYY-MM-DD') AS day, decision, COUNT(*)::int AS c
           FROM execution_receipts WHERE org_id = $1 AND created_at > now() - interval '8 days' GROUP BY day, decision`,
        [orgId],
      );
      const seriesMap = new Map<string, { allowed: number; denied: number; approval: number }>();
      for (const d of days) seriesMap.set(d, { allowed: 0, denied: 0, approval: 0 });
      for (const row of seriesRows.rows) {
        const bucket = seriesMap.get(row.day);
        if (!bucket) continue;
        if (row.decision === 'allow') bucket.allowed += Number(row.c);
        else if (row.decision === 'deny') bucket.denied += Number(row.c);
        else bucket.approval += Number(row.c);
      }
      const decisionSeries = days.map((day) => ({ day, ...seriesMap.get(day)! }));

      const eventSeriesRows = await ctx.db.query<any>(
        `SELECT to_char(created_at, 'YYYY-MM-DD') AS day, COUNT(*)::int AS c, COUNT(*) FILTER (WHERE severity IN ('high','critical'))::int AS incidents
           FROM security_events WHERE org_id = $1 AND created_at > now() - interval '8 days' GROUP BY day`,
        [orgId],
      );
      const eventMap = new Map(eventSeriesRows.rows.map((r) => [r.day, { count: Number(r.c), incidents: Number(r.incidents) }]));
      const eventSeries = days.map((day) => ({ day, ...(eventMap.get(day) ?? { count: 0, incidents: 0 }) }));

      const recentEvents = await ctx.db.query<any>(
        `SELECT id, severity, category, title, tool_name, enforcement_result, created_at FROM security_events WHERE org_id = $1 ORDER BY created_at DESC LIMIT 6`,
        [orgId],
      );

      const chainStatus = await ctx.chain.status();
      const chainTx = await ctx.db.one<any>(`SELECT COUNT(*)::int AS c FROM blockchain_transactions WHERE org_id = $1 AND status = 'confirmed'`, [orgId]);

      const hasAnchored = Number(counts.receipts_anchored) > 0;
      res.json({
        generatedAt: new Date().toISOString(),
        metrics: {
          registeredAgents: Number(counts.agents_total),
          activeAgents: Number(counts.agents_active),
          mcpServers: Number(counts.servers_total),
          healthyServers: Number(counts.servers_healthy),
          discoveredTools: Number(counts.tools_total),
          activeCapsules: Number(counts.capsules_active),
          totalCapsules: Number(counts.capsules_total),
          blockedOperations: Number(counts.receipts_blocked),
          allowedOperations: Number(counts.receipts_allowed),
          totalExecutions: Number(counts.receipts_total),
          executions24h: Number(counts.receipts_24h),
          pendingApprovals: Number(counts.approvals_pending),
          securityIncidents: Number(counts.incidents),
          securityEvents: Number(counts.events_total),
          events24h: Number(counts.events_24h),
          policyViolations: Number(counts.policy_violations),
          receiptsAnchored: Number(counts.receipts_anchored),
          receiptsUnbatched: Number(counts.receipts_unbatched),
          batchesAnchored: Number(counts.batches_anchored),
          transactionsConfirmed: Number(chainTx.c),
        },
        recentActivity: recent.rows.map((x) => ({
          receiptId: x.receipt_id,
          toolName: x.tool_name,
          decision: x.decision,
          reason: x.reason,
          timestamp: toIso(x.timestamp),
          capsuleId: x.capsule_id,
          agentName: x.agent_name,
          serverName: x.server_name,
          anchored: Boolean(x.batch_id),
        })),
        decisionSeries,
        eventSeries,
        recentEvents: recentEvents.rows.map((e) => ({
          id: e.id,
          severity: e.severity,
          category: e.category,
          title: e.title,
          toolName: e.tool_name,
          enforcementResult: e.enforcement_result,
          createdAt: toIso(e.created_at),
        })),
        blockchain: {
          available: chainStatus.available,
          mode: chainStatus.mode,
          chainId: chainStatus.chainId,
          blockNumber: chainStatus.blockNumber,
          receiptsAnchored: Number(counts.receipts_anchored),
          batchesAnchored: Number(counts.batches_anchored),
          batchesPending: Number(counts.batches_pending),
          batchesFailed: Number(counts.batches_failed),
        },
        onboarding: {
          hasAgent: Number(counts.agents_total) > 0,
          hasServer: Number(counts.servers_total) > 0,
          hasTools: Number(counts.tools_total) > 0,
          hasCapsule: Number(counts.capsules_total) > 0,
          hasExecution: Number(counts.receipts_total) > 0,
          hasApproval: Number(counts.approvals_pending) > 0 || Number(counts.receipts_total) > 0,
          hasAnchoredReceipt: hasAnchored,
        },
      });
    }),
  );

  r.get(
    '/activity',
    asyncHandler(async (req, res) => {
      const rows = await ctx.db.query<any>(
        `SELECT r.receipt_id, r.decision, r.tool_name, r.timestamp, a.name AS agent_name
           FROM execution_receipts r LEFT JOIN agents a ON a.id = r.agent_id
          WHERE r.org_id = $1 ORDER BY r.seq DESC LIMIT 20`,
        [req.auth!.orgId],
      );
      res.json({
        activity: rows.rows.map((x) => ({
          receiptId: x.receipt_id,
          decision: x.decision,
          toolName: x.tool_name,
          agentName: x.agent_name,
          timestamp: toIso(x.timestamp),
        })),
      });
    }),
  );

  return r;
}
