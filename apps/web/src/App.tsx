import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth';
import { LiveProvider } from './live';
import { ThemeProvider } from './theme';
import { ToastProvider, Loading } from './components/ui';
import { AppLayout } from './components/Layout';
import Landing from './pages/Landing';
import { Login, Register } from './pages/AuthPages';
import Dashboard from './pages/Dashboard';
import { Agents, AgentDetail } from './pages/Agents';
import { McpServers, McpServerDetail } from './pages/Mcp';
import { Capsules, CapsuleNew, CapsuleDetail } from './pages/Capsules';
import { Policies, PolicyDetail } from './pages/Policies';
import { Approvals } from './pages/Approvals';
import { SecurityEvents, ThreatIntel } from './pages/Security';
import { AuditLedger, VerifyReceipt } from './pages/Receipts';
import { BlockchainPage } from './pages/Blockchain';
import { TeamPage, ApiKeysPage, SettingsPage, DocsPage } from './pages/Admin';

function Protected() {
  const { auth, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading label="Checking session…" />;
  if (!auth) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <LiveProvider>
            <ToastProvider>
              <Routes>
                <Route path="/" element={<Landing />} />
                <Route path="/login" element={<Login />} />
                <Route path="/register" element={<Register />} />
                <Route element={<Protected />}>
                  <Route element={<AppLayout />}>
                    <Route path="/dashboard" element={<Dashboard />} />
                    <Route path="/agents" element={<Agents />} />
                    <Route path="/agents/:id" element={<AgentDetail />} />
                    <Route path="/mcp" element={<McpServers />} />
                    <Route path="/mcp/:id" element={<McpServerDetail />} />
                    <Route path="/capsules" element={<Capsules />} />
                    <Route path="/capsules/new" element={<CapsuleNew />} />
                    <Route path="/capsules/:id" element={<CapsuleDetail />} />
                    <Route path="/policies" element={<Policies />} />
                    <Route path="/policies/:id" element={<PolicyDetail />} />
                    <Route path="/approvals" element={<Approvals />} />
                    <Route path="/security" element={<SecurityEvents />} />
                    <Route path="/threat-intel" element={<ThreatIntel />} />
                    <Route path="/audit" element={<AuditLedger />} />
                    <Route path="/verify" element={<VerifyReceipt />} />
                    <Route path="/blockchain" element={<BlockchainPage />} />
                    <Route path="/team" element={<TeamPage />} />
                    <Route path="/api-keys" element={<ApiKeysPage />} />
                    <Route path="/settings" element={<SettingsPage />} />
                    <Route path="/docs" element={<DocsPage />} />
                  </Route>
                </Route>
                <Route path="*" element={<NotFound />} />
              </Routes>
            </ToastProvider>
          </LiveProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

function NotFound() {
  return (
    <div className="auth-wrap">
      <div className="auth-card card card-pad" style={{ textAlign: 'center' }}>
        <h1>404</h1>
        <p className="muted mt-2">This page does not exist.</p>
        <a className="btn btn-primary mt-3" href="/dashboard">Go to dashboard</a>
      </div>
    </div>
  );
}
