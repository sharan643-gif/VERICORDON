import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------
type Tone = 'green' | 'cyan' | 'warn' | 'red' | 'purple' | 'gray';

export function Badge({ tone = 'gray', children, plain = false }: { tone?: Tone; children: ReactNode; plain?: boolean }) {
  return <span className={`badge ${tone}${plain ? ' plain' : ''}`}>{children}</span>;
}

const STATUS_TONES: Record<string, [Tone, string]> = {
  active: ['green', 'Active'],
  revoked: ['red', 'Revoked'],
  expired: ['gray', 'Expired'],
  exhausted: ['warn', 'Exhausted'],
  pending: ['warn', 'Pending'],
  approved: ['green', 'Approved'],
  rejected: ['red', 'Rejected'],
  consumed: ['cyan', 'Consumed'],
  confirmed: ['green', 'Confirmed'],
  anchored: ['green', 'Anchored'],
  submitted: ['cyan', 'Submitted'],
  failed: ['red', 'Failed'],
  connected: ['green', 'Connected'],
  healthy: ['green', 'Healthy'],
  unhealthy: ['red', 'Unhealthy'],
  unconfigured: ['gray', 'Unconfigured'],
  configured: ['cyan', 'Configured'],
  draft: ['cyan', 'Draft'],
  published: ['green', 'Published'],
  archived: ['gray', 'Archived'],
  allowed: ['green', 'Allowed'],
  blocked: ['red', 'Blocked'],
  logged: ['gray', 'Logged'],
  approval_required: ['warn', 'Approval required'],
  allow: ['green', 'Allowed'],
  deny: ['red', 'Denied'],
  local: ['cyan', 'Local chain'],
  testnet: ['purple', 'Public testnet'],
  unavailable: ['gray', 'Unavailable'],
};

export function StatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <Badge tone="gray">Unknown</Badge>;
  const [tone, label] = STATUS_TONES[status] ?? ['gray', status.replace(/_/g, ' ')];
  return <Badge tone={tone}>{label}</Badge>;
}

export function SeverityBadge({ severity }: { severity: string }) {
  const tone: Tone = severity === 'critical' || severity === 'high' ? 'red' : severity === 'medium' ? 'warn' : severity === 'low' ? 'cyan' : 'gray';
  return <Badge tone={tone}>{severity}</Badge>;
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------
export function Button({
  children,
  variant = 'default',
  size,
  loading = false,
  icon,
  className = '',
  ...rest
}: {
  children?: ReactNode;
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  size?: 'sm' | 'lg';
  loading?: boolean;
  icon?: string;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const cls = ['btn', variant !== 'default' ? `btn-${variant}` : '', size ? `btn-${size}` : '', className].filter(Boolean).join(' ');
  return (
    <button className={cls} {...rest} disabled={rest.disabled || loading}>
      {loading ? <span className="spinner" /> : icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Form field
// ---------------------------------------------------------------------------
export function Field({ label, help, children, required }: { label: ReactNode; help?: ReactNode; children: ReactNode; required?: boolean }) {
  return (
    <div className="field">
      <label>{label}{required ? <span style={{ color: 'var(--danger)' }}> *</span> : null}</label>
      {children}
      {help ? <span className="help">{help}</span> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------
export function CopyButton({ value, label = 'Copy', size = 'sm', className = '' }: { value: string; label?: string; size?: 'sm' | 'default'; className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <Button size={size === 'sm' ? 'sm' : undefined} variant="ghost" icon={copied ? 'check' : 'copy'} onClick={copy} className={className} type="button">
      {copied ? 'Copied' : label}
    </Button>
  );
}

export function Hash({ value, chars = 10, full = false }: { value: string | null | undefined; chars?: number; full?: boolean }) {
  if (!value) return <span className="faint">-</span>;
  const shown = full || value.length <= chars * 2 ? value : `${value.slice(0, chars)}…${value.slice(-4)}`;
  return (
    <span className="row" style={{ gap: 4 }}>
      <code className="hash">{shown}</code>
      <CopyButton value={value} label="" size="sm" />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Empty / loading / alert
// ---------------------------------------------------------------------------
export function EmptyState({ icon = 'info', title, text, action }: { icon?: string; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon name={icon} size={20} /></span>
      <h3>{title}</h3>
      {text ? <p>{text}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function Spinner({ large = false }: { large?: boolean }) {
  return <span className={`spinner${large ? ' lg' : ''}`} />;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div className="loading-block"><Spinner /> {label}</div>;
}

export function Alert({ tone = 'info', children }: { tone?: 'info' | 'error' | 'warn' | 'ok'; children: ReactNode }) {
  const icon = tone === 'error' || tone === 'warn' ? 'alert' : tone === 'ok' ? 'checkSquare' : 'info';
  return (
    <div className={`alert ${tone === 'info' ? '' : tone}`}>
      <Icon name={icon} />
      <div className="grow">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tabs / pagination
// ---------------------------------------------------------------------------
export function Tabs({ tabs, active, onChange }: { tabs: { id: string; label: string; count?: number }[]; active: string; onChange: (id: string) => void }) {
  return (
    <div className="tabs">
      {tabs.map((t) => (
        <button key={t.id} className={`tab${active === t.id ? ' active' : ''}`} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count !== undefined ? <span className="faint" style={{ marginLeft: 6 }}>{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, limit, total, onPage }: { page: number; limit: number; total: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (total === 0) return null;
  return (
    <div className="pagination">
      <span>Showing {Math.min(total, (page - 1) * limit + 1)}–{Math.min(total, page * limit)} of {total}</span>
      <div className="row">
        <Button size="sm" variant="ghost" icon="chevronLeft" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</Button>
        <span>Page {page} / {pages}</span>
        <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
interface ToastItem {
  id: number;
  title: string;
  message?: string;
  tone?: 'ok' | 'error' | 'warn';
}
const ToastContext = createContext<{ push: (t: Omit<ToastItem, 'id'>) => void }>({ push: () => undefined });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(1);
  const push = useCallback((t: Omit<ToastItem, 'id'>) => {
    const id = seq.current++;
    setItems((prev) => [...prev.slice(-3), { ...t, id }]);
    setTimeout(() => setItems((prev) => prev.filter((x) => x.id !== id)), 5200);
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast${t.tone === 'error' ? ' error' : t.tone === 'warn' ? ' warn' : ''}`}>
            <strong>{t.title}</strong>
            {t.message ? <span>{t.message}</span> : null}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtShort(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '-';
  const diff = Date.now() - t;
  const abs = Math.abs(diff);
  const future = diff < 0;
  let text: string;
  if (abs < 60_000) text = `${Math.max(1, Math.round(abs / 1000))}s`;
  else if (abs < 3_600_000) text = `${Math.round(abs / 60_000)}m`;
  else if (abs < 86_400_000) text = `${Math.round(abs / 3_600_000)}h`;
  else text = `${Math.round(abs / 86_400_000)}d`;
  return future ? `in ${text}` : `${text} ago`;
}

export function useCountdown(iso: string | null | undefined): string {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, []);
  if (!iso) return '-';
  const diff = new Date(iso).getTime() - Date.now();
  if (diff <= 0) return 'expired';
  const s = Math.floor(diff / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}h ${m % 60}m`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

export function parseMaybeJson<T = any>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

export function pretty(value: unknown): string {
  try {
    return JSON.stringify(typeof value === 'string' ? JSON.parse(value) : value, null, 2);
  } catch {
    return String(value);
  }
}

export function PageHead({ title, sub, actions, crumb }: { title: string; sub?: ReactNode; actions?: ReactNode; crumb?: ReactNode }) {
  return (
    <>
      {crumb ? <div className="breadcrumb">{crumb}</div> : null}
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          {sub ? <p className="sub">{sub}</p> : null}
        </div>
        {actions ? <div className="page-actions">{actions}</div> : null}
      </div>
    </>
  );
}

export function ErrorAlert({ error }: { error: unknown }) {
  if (!error) return null;
  const text = error instanceof Error ? error.message : String(error);
  return <Alert tone="error">{text}</Alert>;
}
