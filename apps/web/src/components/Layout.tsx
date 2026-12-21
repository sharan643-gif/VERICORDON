import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { useLive } from '../live';
import { useTheme } from '../theme';
import { api } from '../api';
import { BrandMark, Icon } from './Icon';
import { useToast } from './ui';

interface NavDef {
  to: string;
  label: string;
  icon: string;
  badge?: number;
  end?: boolean;
}

const TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/agents': 'Agents',
  '/mcp': 'MCP integrations',
  '/capsules': 'Task Capsules',
  '/policies': 'Policies',
  '/approvals': 'Approval center',
  '/security': 'Security events',
  '/threat-intel': 'Threat intelligence',
  '/audit': 'Audit ledger',
  '/verify': 'Verify receipt',
  '/blockchain': 'Blockchain verification',
  '/team': 'Team management',
  '/api-keys': 'API keys',
  '/settings': 'Organisation settings',
  '/docs': 'Documentation',
};

export function AppLayout() {
  const { auth, logout } = useAuth();
  const { connected, version, lastEvent } = useLive();
  const { theme, toggle } = useTheme();
  const { push } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [pending, setPending] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const lastEventRef = useRef<string | null>(null);

  // Pending approvals badge: load once and refresh on live events.
  useEffect(() => {
    let cancelled = false;
    api('/approvals?status=pending&limit=1')
      .then((r) => {
        if (!cancelled) setPending(Number(r.pendingCount ?? 0));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [version]);

  // Close mobile sidebar on navigation.
  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  // Live toasts for important events.
  useEffect(() => {
    if (!lastEvent) return;
    const key = `${lastEvent.type}:${lastEvent.at}:${JSON.stringify(lastEvent.data)}`;
    if (lastEventRef.current === key) return;
    lastEventRef.current = key;
    if (lastEvent.type === 'approval.created') {
      push({ title: 'Approval required', message: `${lastEvent.data.toolName} from agent ${lastEvent.data.agentName ?? lastEvent.data.agentId}`, tone: 'warn' });
    } else if (lastEvent.type === 'security.event' && ['high', 'critical'].includes(lastEvent.data.severity)) {
      push({ title: `Security event (${lastEvent.data.severity})`, message: lastEvent.data.title, tone: 'error' });
    } else if (lastEvent.type === 'security.event' && lastEvent.data.category === 'approval') {
      push({ title: 'Approval requested', message: lastEvent.data.title, tone: 'warn' });
    }
  }, [lastEvent, push]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const groups: { label: string; items: NavDef[] }[] = [
    { label: 'Overview', items: [{ to: '/dashboard', label: 'Dashboard', icon: 'dashboard' }] },
    {
      label: 'Protect',
      items: [
        { to: '/agents', label: 'Agents', icon: 'bot' },
        { to: '/mcp', label: 'MCP integrations', icon: 'plug' },
        { to: '/capsules', label: 'Task Capsules', icon: 'key' },
        { to: '/policies', label: 'Policies', icon: 'shield' },
        { to: '/approvals', label: 'Approvals', icon: 'checkSquare', badge: pending },
      ],
    },
    {
      label: 'Monitor',
      items: [
        { to: '/security', label: 'Security events', icon: 'alert' },
        { to: '/threat-intel', label: 'Threat intel', icon: 'radar' },
        { to: '/audit', label: 'Audit ledger', icon: 'receipt' },
        { to: '/verify', label: 'Verify receipt', icon: 'checkSquare' },
        { to: '/blockchain', label: 'Blockchain', icon: 'link' },
      ],
    },
    {
      label: 'Organisation',
      items: [
        { to: '/team', label: 'Team', icon: 'users' },
        { to: '/api-keys', label: 'API keys', icon: 'lock' },
        { to: '/settings', label: 'Settings', icon: 'settings' },
        { to: '/docs', label: 'Documentation', icon: 'book' },
      ],
    },
  ];

  const titleKey = '/' + (location.pathname.split('/')[1] ?? '');
  const pageTitle = TITLES[titleKey] ?? 'VeriCordon';
  const initials = (auth?.user.name ?? 'U').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className="app-shell">
      {sidebarOpen ? <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} /> : null}
      <aside className={`sidebar${sidebarOpen ? ' open' : ''}`}>
        <div className="brand">
          <BrandMark />
          <div>
            <div className="brand-name">Veri<span>Cordon</span></div>
            <div className="brand-sub">Agent security</div>
          </div>
        </div>
        <div className="sidebar-org">
          Organisation
          <strong title={auth?.org.name}>{auth?.org.name}</strong>
        </div>
        <nav className="nav">
          {groups.map((g) => (
            <div className="nav-group" key={g.label}>
              <div className="nav-label">{g.label}</div>
              {g.items.map((it) => (
                <NavLink key={it.to} to={it.to} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`} end={it.to === '/capsules' ? false : undefined}>
                  <Icon name={it.icon} />
                  <span className="grow truncate">{it.label}</span>
                  {it.badge && it.badge > 0 ? <span className="nav-badge">{it.badge}</span> : null}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <Icon name="shield" size={14} />
          <span>Local-first · fail-closed</span>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-toggle" onClick={() => setSidebarOpen((v) => !v)} aria-label="Toggle navigation"><Icon name="menu" /></button>
          <span className="topbar-title">{pageTitle}</span>
          <div className="topbar-spacer" />
          <span className="live-pill" title={connected ? 'Receiving live security events' : 'Live stream reconnecting'}>
            <span className={`live-dot${connected ? ' on' : ''}`} />
            {connected ? 'Live' : 'Offline'}
          </span>
          <button className="icon-btn" onClick={toggle} aria-label="Toggle theme" title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
          <div className="user-chip">
            <span className="avatar">{initials}</span>
            <span className="truncate" style={{ maxWidth: 120 }}>{auth?.user.name}</span>
            <button className="icon-btn" onClick={handleLogout} title="Log out" aria-label="Log out"><Icon name="logout" /></button>
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
