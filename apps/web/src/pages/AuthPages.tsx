import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { BrandMark } from '../components/Icon';
import { Alert, Button, Field } from '../components/ui';

export function Login() {
  const { auth, loading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!loading && auth) return <Navigate to="/dashboard" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email, password);
      const from = (location.state as any)?.from;
      navigate(typeof from === 'string' && from.startsWith('/') ? from : '/dashboard', { replace: true });
    } catch (err: any) {
      setError(err?.message ?? 'Login failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="auth-head">
          <div className="brand">
            <BrandMark size={30} />
            <div style={{ textAlign: 'left' }}>
              <div className="brand-name">Veri<span style={{ color: 'var(--accent)' }}>Cordon</span></div>
              <div className="brand-sub">Agent security infrastructure</div>
            </div>
          </div>
          <h1>Sign in</h1>
          <p className="muted small mt-1">Every AI action deserves permission. Every permission deserves proof.</p>
        </div>
        <div className="card card-pad">
          <form className="stack" onSubmit={submit}>
            {error ? <Alert tone="error">{error}</Alert> : null}
            <Field label="Email" required>
              <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" required autoFocus />
            </Field>
            <Field label="Password" required>
              <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••••" required />
            </Field>
            <Button variant="primary" type="submit" loading={busy} className="btn-block">Sign in</Button>
          </form>
        </div>
        <div className="auth-foot">
          New to VeriCordon? <Link to="/register">Create an account</Link>
        </div>
      </div>
    </div>
  );
}

export function Register() {
  const { auth, loading, register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '', orgName: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!loading && auth) return <Navigate to="/dashboard" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (form.password.length < 10) {
      setError('Password must contain at least 10 characters.');
      return;
    }
    setBusy(true);
    try {
      await register(form);
      navigate('/dashboard?welcome=1', { replace: true });
    } catch (err: any) {
      setError(err?.message ?? 'Registration failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="auth-head">
          <div className="brand">
            <BrandMark size={30} />
            <div style={{ textAlign: 'left' }}>
              <div className="brand-name">Veri<span style={{ color: 'var(--accent)' }}>Cordon</span></div>
              <div className="brand-sub">Agent security infrastructure</div>
            </div>
          </div>
          <h1>Create your organisation</h1>
          <p className="muted small mt-1">Start with the fail-closed baseline policy. No external API keys required.</p>
        </div>
        <div className="card card-pad">
          <form className="stack" onSubmit={submit}>
            {error ? <Alert tone="error">{error}</Alert> : null}
            <Field label="Your name" required>
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ada Lovelace" required autoFocus />
            </Field>
            <Field label="Work email" required>
              <input className="input" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="ada@company.com" required />
            </Field>
            <Field label="Organisation name" required>
              <input className="input" value={form.orgName} onChange={(e) => setForm({ ...form, orgName: e.target.value })} placeholder="Acme Labs" required />
            </Field>
            <Field label="Password" help="At least 10 characters." required>
              <input className="input" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="••••••••••" required minLength={10} />
            </Field>
            <Button variant="primary" type="submit" loading={busy} className="btn-block">Create account</Button>
          </form>
        </div>
        <div className="auth-foot">
          Already have an account? <Link to="/login">Sign in</Link>
        </div>
      </div>
    </div>
  );
}
