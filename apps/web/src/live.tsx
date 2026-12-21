import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createClient } from '@supabase/supabase-js';
import { useAuth } from './auth';
import { getMeta } from './api';

export interface LiveEvent {
  type: string;
  at: string;
  data: any;
}

interface LiveContextValue {
  connected: boolean;
  version: number;
  lastEvent: LiveEvent | null;
}

const LiveContext = createContext<LiveContextValue>({ connected: false, version: 0, lastEvent: null });

/**
 * Opens one WebSocket per session and also subscribes to the organisation's
 * Supabase Realtime broadcast channel (when the API exposes the public URL and
 * anon key via /meta). Every event bumps `version` so pages refresh.
 * Only the public anon key is used here; the service-role key stays server-side.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const { auth } = useAuth();
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState(0);
  const [lastEvent, setLastEvent] = useState<LiveEvent | null>(null);
  const retryRef = useRef(0);

  useEffect(() => {
    if (!auth) {
      setConnected(false);
      return;
    }
    let ws: WebSocket | null = null;
    let wsConnected = false;
    let rtConnected = false;
    let closed = false;
    let timer: number | undefined;
    let channel: ReturnType<ReturnType<typeof createClient>['channel']> | null = null;
    let client: ReturnType<typeof createClient> | null = null;

    const refreshConnected = () => setConnected(wsConnected || rtConnected);

    const handleEvent = (msg: LiveEvent) => {
      if (!msg || msg.type === 'hello') return;
      setLastEvent(msg);
      setVersion((v) => v + 1);
    };

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${window.location.host}/ws`);
      ws.onopen = () => {
        retryRef.current = 0;
        wsConnected = true;
        refreshConnected();
      };
      ws.onmessage = (ev) => {
        try {
          handleEvent(JSON.parse(ev.data) as LiveEvent);
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = () => {
        wsConnected = false;
        refreshConnected();
        if (!closed) {
          retryRef.current = Math.min(retryRef.current + 1, 6);
          timer = window.setTimeout(connect, 800 * retryRef.current);
        }
      };
      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          /* ignore */
        }
      };
    };
    connect();

    // Supabase Realtime subscription (live dashboard updates).
    void getMeta()
      .then((meta) => {
        if (closed || !meta?.realtime?.url || !meta?.realtime?.anonKey) return;
        client = createClient(meta.realtime.url, meta.realtime.anonKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        });
        channel = client
          .channel(`org:${auth.org.id}`)
          .on('broadcast', { event: 'live' }, (payload) => {
            handleEvent(payload.payload as LiveEvent);
          })
          .subscribe((status) => {
            rtConnected = status === 'SUBSCRIBED';
            refreshConnected();
          });
      })
      .catch(() => undefined);

    return () => {
      closed = true;
      if (timer) window.clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      if (channel && client) {
        try {
          void client.removeChannel(channel);
        } catch {
          /* ignore */
        }
      }
    };
  }, [auth?.org.id, auth?.user.id]);

  const value = useMemo(() => ({ connected, version, lastEvent }), [connected, version, lastEvent]);
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

export function useLive(): LiveContextValue {
  return useContext(LiveContext);
}
