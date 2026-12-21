-- VeriCordon initial PostgreSQL schema.
-- Runs on Supabase PostgreSQL (>= 14) and the test-only embedded fallback.

CREATE TABLE IF NOT EXISTS organizations (
  id text PRIMARY KEY,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  signing_public_key text NOT NULL,
  signing_private_key_enc text NOT NULL,
  signing_key_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memberships (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','admin','member','viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  csrf_token text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agents (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_seen_at timestamptz,
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS agent_credentials (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id text NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  label text NOT NULL DEFAULT 'default',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_used_at timestamptz
);

CREATE TABLE IF NOT EXISTS mcp_servers (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  transport text NOT NULL CHECK (transport IN ('stdio','http')),
  command text,
  args jsonb NOT NULL DEFAULT '[]'::jsonb,
  env_enc text,
  env_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  cwd text,
  url text,
  headers_enc text,
  header_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  container_image text,
  status text NOT NULL DEFAULT 'unconfigured',
  health_status text,
  last_health_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS mcp_tools (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  server_id text NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  input_schema jsonb NOT NULL DEFAULT '{}'::jsonb,
  schema_hash text NOT NULL DEFAULT '',
  approved_schema_hash text,
  version integer NOT NULL DEFAULT 1,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (server_id, name)
);

CREATE TABLE IF NOT EXISTS policies (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'general',
  current_version_id text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS policy_versions (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  policy_id text NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  version integer NOT NULL,
  rego text NOT NULL,
  hash text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  note text NOT NULL DEFAULT '',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  UNIQUE (policy_id, version)
);

CREATE TABLE IF NOT EXISTS task_capsules (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id text NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  issued_by text,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  token text NOT NULL,
  payload jsonb NOT NULL,
  payload_hash text NOT NULL,
  policy_version_id text,
  policy_hash text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired','exhausted')),
  max_executions integer NOT NULL CHECK (max_executions > 0),
  used_executions integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by text,
  signature text NOT NULL,
  issuer_key_id text NOT NULL,
  signing_public_key text NOT NULL,
  blockchain_status text NOT NULL DEFAULT 'pending',
  chain_tx_hash text,
  chain_ref text
);

CREATE TABLE IF NOT EXISTS capsule_permissions (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  capsule_id text NOT NULL REFERENCES task_capsules(id) ON DELETE CASCADE,
  server_id text NOT NULL,
  tool_name text NOT NULL,
  resource_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  arg_constraints jsonb NOT NULL DEFAULT '[]'::jsonb,
  requires_approval boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS approvals (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  capsule_id text NOT NULL REFERENCES task_capsules(id) ON DELETE CASCADE,
  agent_id text NOT NULL,
  server_id text NOT NULL,
  tool_name text NOT NULL,
  arguments jsonb NOT NULL DEFAULT '{}'::jsonb,
  arguments_redacted jsonb NOT NULL DEFAULT '{}'::jsonb,
  operation_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','consumed')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by text,
  decision_note text NOT NULL DEFAULT '',
  approval_token_hash text UNIQUE,
  approval_signature text,
  approval_key_id text,
  consumed_at timestamptz,
  consumed_receipt_id text,
  request_id text
);

CREATE TABLE IF NOT EXISTS security_events (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id text,
  capsule_id text,
  server_id text,
  tool_name text,
  finding_id text NOT NULL,
  category text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info','low','medium','high','critical')),
  detection_source text NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  remediation text NOT NULL DEFAULT '',
  enforcement_result text NOT NULL DEFAULT 'logged',
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS execution_receipts (
  seq bigserial PRIMARY KEY,
  receipt_id text NOT NULL UNIQUE,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id text NOT NULL,
  capsule_id text NOT NULL,
  server_id text NOT NULL,
  tool_name text NOT NULL,
  operation_category text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('allow','deny','approval_required')),
  reason text NOT NULL DEFAULT '',
  policy_hash text NOT NULL DEFAULT '',
  timestamp timestamptz NOT NULL,
  nonce text NOT NULL,
  prev_hash text NOT NULL,
  result_hash text NOT NULL DEFAULT '',
  arguments_hash text NOT NULL DEFAULT '',
  gateway_key_id text NOT NULL,
  signature text NOT NULL,
  body jsonb NOT NULL,
  batch_id text,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS receipt_batches (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  merkle_root text NOT NULL,
  from_seq bigint NOT NULL,
  to_seq bigint NOT NULL,
  leaf_count integer NOT NULL,
  leaves jsonb NOT NULL,
  receipt_ids jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','anchored','failed')),
  tx_hash text,
  block_number bigint,
  chain_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  anchored_at timestamptz
);

CREATE TABLE IF NOT EXISTS blockchain_transactions (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('capsule_register','capsule_revoke','receipt_anchor')),
  ref_id text NOT NULL,
  tx_hash text,
  chain_id integer,
  contract_address text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','submitted','confirmed','failed')),
  block_number bigint,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz
);

CREATE TABLE IF NOT EXISTS chain_deployments (
  chain_id integer PRIMARY KEY,
  name text NOT NULL,
  rpc_url text NOT NULL,
  registry_address text NOT NULL,
  revocation_address text NOT NULL,
  anchor_address text NOT NULL,
  deployed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_keys (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  scopes jsonb NOT NULL DEFAULT '["read"]'::jsonb,
  created_by text,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_type text NOT NULL,
  actor_id text,
  action text NOT NULL,
  target_type text,
  target_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gateway_nonces (
  agent_id text NOT NULL,
  request_id text NOT NULL,
  org_id text NOT NULL,
  capsule_id text NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id, request_id)
);

CREATE TABLE IF NOT EXISTS gateway_authorizations (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id text NOT NULL,
  capsule_id text NOT NULL,
  server_id text NOT NULL,
  tool_name text NOT NULL,
  operation_category text NOT NULL,
  policy_hash text NOT NULL DEFAULT '',
  reason text NOT NULL DEFAULT '',
  arguments_hash text NOT NULL DEFAULT '',
  nonce text NOT NULL,
  request_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','expired')),
  receipt_id text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gateway_auth_org ON gateway_authorizations(org_id, status);

CREATE TABLE IF NOT EXISTS gateway_keys (
  key_id text PRIMARY KEY,
  public_key text NOT NULL,
  private_key_enc text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agents_org ON agents(org_id);
CREATE INDEX IF NOT EXISTS idx_agent_credentials_hash ON agent_credentials(token_hash);
CREATE INDEX IF NOT EXISTS idx_mcp_servers_org ON mcp_servers(org_id);
CREATE INDEX IF NOT EXISTS idx_mcp_tools_server ON mcp_tools(server_id);
CREATE INDEX IF NOT EXISTS idx_capsules_org ON task_capsules(org_id, status);
CREATE INDEX IF NOT EXISTS idx_capsules_agent ON task_capsules(agent_id);
CREATE INDEX IF NOT EXISTS idx_capsule_permissions_capsule ON capsule_permissions(capsule_id);
CREATE INDEX IF NOT EXISTS idx_approvals_org_status ON approvals(org_id, status);
CREATE INDEX IF NOT EXISTS idx_events_org_created ON security_events(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_org_seq ON execution_receipts(org_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_receipts_capsule ON execution_receipts(capsule_id);
CREATE INDEX IF NOT EXISTS idx_receipts_batch ON execution_receipts(batch_id);
CREATE INDEX IF NOT EXISTS idx_audit_org_created ON audit_logs(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chain_tx_org ON blockchain_transactions(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_batches_org ON receipt_batches(org_id, created_at DESC);
