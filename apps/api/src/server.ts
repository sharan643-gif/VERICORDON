import { createServer } from 'node:http';
import { createDb } from '@vericordon/db';
import { loadConfig } from './config';
import { createContext } from './context';
import { createApp } from './app';
import { resolveSession } from './http';

async function main() {
  const config = loadConfig();
  const db = await createDb({
    supabaseUrl: config.supabaseUrl ?? undefined,
    supabaseAnonKey: config.supabaseAnonKey ?? undefined,
    supabaseServiceRoleKey: config.supabaseServiceRoleKey ?? undefined,
    databaseUrl: config.databaseUrl,
  });
  const ctx = await createContext(config, db);
  const app = createApp(ctx);
  const server = createServer(app);

  ctx.hub.attach(server, async (req) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      let token = url.searchParams.get('token');
      if (!token) {
        // Browser WebSocket handshakes carry the HTTP-only session cookie.
        const cookieHeader = String(req.headers.cookie ?? '');
        const match = new RegExp(`(?:^|;\\s*)${config.sessionCookieName}=([^;]+)`).exec(cookieHeader);
        if (match) token = decodeURIComponent(match[1]);
      }
      if (!token) return null;
      const session = await resolveSession(ctx, token);
      if (!session) return null;
      return { orgId: session.orgId };
    } catch {
      return null;
    }
  });

  server.listen(config.port, config.host, async () => {
    const chain = await ctx.chain.status();
    console.log('');
    console.log('  VeriCordon API');
    console.log(`  Listening on   http://${config.host}:${config.port}`);
    console.log(`  Web origin     ${config.webOrigin}`);
    console.log(`  Database       ${db.dialect}${db.supabaseUrl ? ` (${db.supabaseUrl})` : ' (test fallback)'}`);
    console.log(`  Policy engine  ${config.opaUrl ? `OPA server ${config.opaUrl}` : `OPA binary ${config.opaBin}`}`);
    console.log(`  Blockchain     ${chain.available ? `${chain.mode} chain ${chain.chainId} (block ${chain.blockNumber})` : `${chain.mode} (unavailable)`}`);
    console.log(`  AI analyst     ${config.geminiApiKey ? 'Gemini configured' : 'not configured (optional)'}`);
    console.log(`  Gateway key    ${ctx.gatewayKey?.keyId ?? 'none'}`);
    console.log('');
  });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`\n[api] ${signal} received, shutting down`);
    ctx.hub.close();
    server.close(() => undefined);
    setTimeout(async () => {
      try {
        await db.close();
      } catch {
        /* ignore */
      }
      process.exit(0);
    }, 200).unref();
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((e) => {
  console.error('[api] fatal startup error:', e?.stack ?? e);
  process.exit(1);
});
