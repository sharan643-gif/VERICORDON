import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { API_VERSION } from '@vericordon/shared';
import { DEFAULT_REGO_POLICY, POLICY_TEST_INPUT, testPolicy, type PolicyInput } from '@vericordon/policy-engine';
import type { AppContext } from './context';
import { REPO_ROOT } from './config';
import { HttpError, createAuthMiddleware, asyncHandler } from './http';
import { authRoutes } from './routes/auth';
import { orgRoutes } from './routes/org';
import { agentRoutes } from './routes/agents';
import { mcpRoutes } from './routes/mcp';
import { capsuleRoutes } from './routes/capsules';
import { policyRoutes } from './routes/policies';
import { approvalRoutes } from './routes/approvals';
import { securityRoutes } from './routes/security';
import { receiptRoutes } from './routes/receipts';
import { blockchainRoutes } from './routes/blockchain';
import { apiKeyRoutes } from './routes/apikeys';
import { dashboardRoutes } from './routes/dashboard';
import { auditRoutes } from './routes/audit';
import { internalRoutes } from './routes/internal';
import { getGatewayPublicKey } from './context';

export function createApp(ctx: AppContext): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);

  // Security headers.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    const connectSrc = ["'self'", 'ws:', 'wss:'];
    if (ctx.config.supabaseUrl) {
      try {
        const origin = new URL(ctx.config.supabaseUrl).origin;
        connectSrc.push(origin, origin.replace(/^http/, 'ws'));
      } catch {
        /* ignore malformed URL */
      }
    }
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src ${connectSrc.join(' ')}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
    );
    next();
  });

  // Strict CORS: only the configured web origin (plus localhost dev origin).
  const origins = new Set<string>([ctx.config.webOrigin]);
  if (ctx.config.nodeEnv !== 'production') {
    origins.add('http://localhost:5173');
    origins.add('http://127.0.0.1:5173');
  }
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || origins.has(origin)) return cb(null, true);
        cb(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['content-type', 'authorization', 'x-csrf-token', 'x-internal-token'],
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: ctx.config.maxRequestBytes }));

  // Lightweight request log (no bodies, no secrets).
  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      if (req.path.startsWith('/health')) return;
      const ms = Date.now() - started;
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      console.log(`[api] ${level} ${req.method} ${req.path} ${res.statusCode} ${ms}ms`);
    });
    next();
  });

  // Health endpoint (unauthenticated, no sensitive detail).
  app.get(
    '/health',
    asyncHandler(async (_req: Request, res: Response) => {
      let dbOk = false;
      try {
        await ctx.db.query('SELECT 1');
        dbOk = true;
      } catch {
        dbOk = false;
      }
      const chain = await ctx.chain.status();
      const testInput = JSON.parse(JSON.stringify(POLICY_TEST_INPUT)) as PolicyInput;
      testInput.context.nowNs = Date.now() * 1_000_000;
      const opaTest = await testPolicy({ rego: DEFAULT_REGO_POLICY, input: testInput, opaBin: ctx.config.opaBin, opaUrl: ctx.config.opaUrl ?? undefined });
      res.status(dbOk ? 200 : 503).json({
        status: dbOk ? 'ok' : 'degraded',
        service: 'vericordon-api',
        version: '0.1.0',
        database: { ok: dbOk, dialect: ctx.db.dialect, supabase: ctx.db.isSupabase, realtime: Boolean(ctx.db.isSupabase) },
        policyEngine: { configured: Boolean(ctx.config.opaUrl || ctx.config.opaBin), available: opaTest.ok, ...(opaTest.ok ? {} : { error: opaTest.error }) },
        blockchain: { available: chain.available, mode: chain.mode, chainId: chain.chainId },
        aiAnalyst: { configured: Boolean(ctx.config.geminiApiKey) },
        time: new Date().toISOString(),
      });
    }),
  );

  app.get('/api/v1/meta', (_req, res) => {
    res.json({
      product: 'VeriCordon',
      apiVersion: API_VERSION,
      gatewayUrl: process.env.GATEWAY_PUBLIC_URL ?? 'http://localhost:4010',
      gatewayKey: ctx.gatewayKey?.keyId ?? null,
      // Only the public Supabase URL and anon key are sent to the browser. The service-role key never leaves the server.
      realtime:
        ctx.db.isSupabase && ctx.config.supabaseUrl && ctx.config.supabaseAnonKey
          ? { url: ctx.config.supabaseUrl, anonKey: ctx.config.supabaseAnonKey }
          : null,
      features: { aiAnalyst: Boolean(ctx.config.geminiApiKey), supabaseAuth: ctx.db.isSupabase, realtime: ctx.db.isSupabase },
    });
  });

  // Internal gateway endpoints (service token auth, not user auth).
  app.use('/internal', internalRoutes(ctx));

  // Public auth routes.
  app.use(`/api/${API_VERSION}/auth`, authRoutes(ctx));

  // Authenticated API routes.
  const api = express.Router();
  api.use(createAuthMiddleware(ctx));
  api.use(`/org`, orgRoutes(ctx));
  api.use(`/agents`, agentRoutes(ctx));
  api.use(`/mcp-servers`, mcpRoutes(ctx));
  api.use(`/capsules`, capsuleRoutes(ctx));
  api.use(`/policies`, policyRoutes(ctx));
  api.use(`/approvals`, approvalRoutes(ctx));
  api.use(`/security`, securityRoutes(ctx));
  api.use(`/receipts`, receiptRoutes(ctx));
  api.use(`/blockchain`, blockchainRoutes(ctx));
  api.use(`/api-keys`, apiKeyRoutes(ctx));
  api.use(`/dashboard`, dashboardRoutes(ctx));
  api.use(`/audit-logs`, auditRoutes(ctx));

  // Opaque key lookup for the verification page / CLI convenience.
  api.get(
    '/gateway-keys/:keyId',
    asyncHandler(async (req, res) => {
      const key = await getGatewayPublicKey(ctx, String(req.params.keyId));
      if (!key) throw new HttpError(404, 'Gateway key not found', 'not_found');
      res.json({ keyId: req.params.keyId, publicKey: key, algorithm: 'ed25519' });
    }),
  );

  app.use(`/api/${API_VERSION}`, api);

  // Serve the built web app when available (production single-origin mode).
  const webDist = resolve(REPO_ROOT, 'apps/web/dist');
  if (existsSync(resolve(webDist, 'index.html'))) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/(api\/|internal(\/|$)|health(\/|$)|ws(\/|$))).*/, (_req, res) => {
      res.sendFile(resolve(webDist, 'index.html'));
    });
  }

  // 404.
  app.use((req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: `Route not found: ${req.method} ${req.path}` } });
  });

  // Error handler.
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'payload_too_large', message: 'Request body is too large' } });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: { code: 'invalid_json', message: 'Request body is not valid JSON' } });
      return;
    }
    console.error('[api] unhandled error', err?.message ?? err);
    res.status(500).json({ error: { code: 'internal_error', message: 'An unexpected error occurred' } });
  });

  return app;
}
