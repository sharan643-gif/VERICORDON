import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';

interface Client {
  orgId: string;
  ws: WebSocket;
}

export interface LiveEvent {
  type:
    | 'receipt.created'
    | 'security.event'
    | 'approval.created'
    | 'approval.decided'
    | 'capsule.updated'
    | 'agent.updated'
    | 'blockchain.updated'
    | 'audit.logged';
  at: string;
  data: unknown;
}

/** In-process WebSocket hub. Clients subscribe with ?orgId=...&token=... (token checked on upgrade). */
export class EventHub {
  private clients = new Set<Client>();
  private wss: WebSocketServer | null = null;
  private realtimePublisher: ((orgId: string, event: LiveEvent) => Promise<void>) | null = null;

  /** Forward every broadcast to Supabase Realtime (when configured). */
  setRealtimePublisher(publisher: ((orgId: string, event: LiveEvent) => Promise<void>) | null): void {
    this.realtimePublisher = publisher;
  }

  attach(
    server: Server,
    authenticate: (req: { url?: string; headers: Record<string, string | string[] | undefined> }) => Promise<{ orgId: string } | null> | { orgId: string } | null,
  ): void {
    this.wss = new WebSocketServer({ noServer: true });
    this.wss.on('connection', () => undefined);
    server.on('upgrade', (req, socket, head) => {
      void (async () => {
        try {
          const url = new URL(req.url ?? '/', 'http://localhost');
          if (url.pathname !== '/ws') {
            socket.destroy();
            return;
          }
          const auth = await authenticate({ url: req.url, headers: req.headers as any });
          if (!auth) {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            socket.destroy();
            return;
          }
          this.wss!.handleUpgrade(req, socket, head, (ws) => {
            const client: Client = { orgId: auth.orgId, ws };
            this.clients.add(client);
            ws.send(JSON.stringify({ type: 'hello', at: new Date().toISOString(), data: { orgId: auth.orgId } }));
            ws.on('close', () => this.clients.delete(client));
            ws.on('error', () => this.clients.delete(client));
          });
        } catch {
          socket.destroy();
        }
      })();
    });
  }

  attachSimple(server: Server, authenticate: (req: { url?: string; headers: Record<string, string | string[] | undefined> }) => { orgId: string } | null): void {
    this.attach(server, authenticate);
  }

  broadcast(orgId: string, event: LiveEvent): void {
    const payload = JSON.stringify(event);
    for (const c of this.clients) {
      if (c.orgId === orgId && c.ws.readyState === WebSocket.OPEN) {
        try {
          c.ws.send(payload);
        } catch {
          /* ignore */
        }
      }
    }
    if (this.realtimePublisher) {
      void this.realtimePublisher(orgId, event).catch((e) => {
        console.warn('[realtime] broadcast failed:', (e as Error).message);
      });
    }
  }

  close(): void {
    for (const c of this.clients) c.ws.close();
    this.clients.clear();
    this.wss?.close();
  }
}
