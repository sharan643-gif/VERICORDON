-- Row Level Security for strict organisation-level tenant isolation, plus
-- Supabase Realtime publication for dashboard tables.
--
-- All application API requests use the Supabase service_role / direct Postgres
-- connection, which bypasses RLS while the API still filters every query by the
-- authenticated org_id. Any browser/client access with the anon key or a
-- Supabase Auth JWT is restricted by the policies below to the caller's
-- organisations only.

-- ---------------------------------------------------------------------------
-- Compatibility shims so the same migrations also run in the embedded test DB.
-- On a real Supabase project these roles, the auth schema and auth.uid() exist.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;

  IF to_regclass('auth.users') IS NULL THEN
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
      LANGUAGE sql STABLE
      AS $fn$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $fn$;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Organisation membership helpers (security definer so policies do not recurse
-- through the RLS-protected memberships table).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vc_is_org_member(p_org_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.org_id = p_org_id
      AND m.user_id = (SELECT auth.uid())::text
  );
$$;

CREATE OR REPLACE FUNCTION public.vc_has_org_role(p_org_id text, p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.org_id = p_org_id
      AND m.user_id = (SELECT auth.uid())::text
      AND m.role = ANY (p_roles)
  );
$$;

CREATE OR REPLACE FUNCTION public.vc_org_ids()
RETURNS SETOF text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT m.org_id FROM public.memberships m
  WHERE m.user_id = (SELECT auth.uid())::text;
$$;

CREATE OR REPLACE FUNCTION public.vc_shares_org_with(p_user_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships mine
    JOIN public.memberships theirs ON theirs.org_id = mine.org_id
    WHERE mine.user_id = (SELECT auth.uid())::text
      AND theirs.user_id = p_user_id
  );
$$;

REVOKE ALL ON FUNCTION public.vc_is_org_member(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vc_has_org_role(text, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vc_org_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.vc_shares_org_with(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vc_is_org_member(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vc_has_org_role(text, text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vc_org_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vc_shares_org_with(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enable RLS on every table (service_role bypasses it).
-- ---------------------------------------------------------------------------
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_servers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_tools ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_capsules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.capsule_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.execution_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blockchain_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chain_deployments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gateway_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gateway_authorizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gateway_keys ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Organisations and users.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS organizations_select_member ON public.organizations;
CREATE POLICY organizations_select_member ON public.organizations
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(id));

DROP POLICY IF EXISTS organizations_update_admin ON public.organizations;
CREATE POLICY organizations_update_admin ON public.organizations
  FOR UPDATE TO authenticated
  USING (public.vc_has_org_role(id, ARRAY['owner','admin']))
  WITH CHECK (public.vc_has_org_role(id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS users_select_self_or_org ON public.users;
CREATE POLICY users_select_self_or_org ON public.users
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid())::text OR public.vc_shares_org_with(id));

DROP POLICY IF EXISTS users_update_self ON public.users;
CREATE POLICY users_update_self ON public.users
  FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid())::text)
  WITH CHECK (id = (SELECT auth.uid())::text);

-- ---------------------------------------------------------------------------
-- Tenant tables: SELECT for any member, write for member+ (or admin where noted).
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS memberships_select_org ON public.memberships;
CREATE POLICY memberships_select_org ON public.memberships
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS memberships_write_admin ON public.memberships;
CREATE POLICY memberships_write_admin ON public.memberships
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS agents_select_org ON public.agents;
CREATE POLICY agents_select_org ON public.agents
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS agents_write_org ON public.agents;
CREATE POLICY agents_write_org ON public.agents
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']));

DROP POLICY IF EXISTS agent_credentials_admin ON public.agent_credentials;
CREATE POLICY agent_credentials_admin ON public.agent_credentials
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS mcp_servers_select_org ON public.mcp_servers;
CREATE POLICY mcp_servers_select_org ON public.mcp_servers
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS mcp_servers_write_org ON public.mcp_servers;
CREATE POLICY mcp_servers_write_org ON public.mcp_servers
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']));

DROP POLICY IF EXISTS mcp_tools_select_org ON public.mcp_tools;
CREATE POLICY mcp_tools_select_org ON public.mcp_tools
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS mcp_tools_write_org ON public.mcp_tools;
CREATE POLICY mcp_tools_write_org ON public.mcp_tools
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']));

DROP POLICY IF EXISTS policies_select_org ON public.policies;
CREATE POLICY policies_select_org ON public.policies
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS policies_write_admin ON public.policies;
CREATE POLICY policies_write_admin ON public.policies
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS policy_versions_select_org ON public.policy_versions;
CREATE POLICY policy_versions_select_org ON public.policy_versions
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS policy_versions_write_admin ON public.policy_versions;
CREATE POLICY policy_versions_write_admin ON public.policy_versions
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS task_capsules_select_org ON public.task_capsules;
CREATE POLICY task_capsules_select_org ON public.task_capsules
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS task_capsules_write_org ON public.task_capsules;
CREATE POLICY task_capsules_write_org ON public.task_capsules
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']));

DROP POLICY IF EXISTS capsule_permissions_select_org ON public.capsule_permissions;
CREATE POLICY capsule_permissions_select_org ON public.capsule_permissions
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS capsule_permissions_write_org ON public.capsule_permissions;
CREATE POLICY capsule_permissions_write_org ON public.capsule_permissions
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']));

DROP POLICY IF EXISTS approvals_select_org ON public.approvals;
CREATE POLICY approvals_select_org ON public.approvals
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS approvals_write_org ON public.approvals;
CREATE POLICY approvals_write_org ON public.approvals
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']));

DROP POLICY IF EXISTS security_events_select_org ON public.security_events;
CREATE POLICY security_events_select_org ON public.security_events
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS security_events_insert_org ON public.security_events;
CREATE POLICY security_events_insert_org ON public.security_events
  FOR INSERT TO authenticated
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']));

DROP POLICY IF EXISTS execution_receipts_select_org ON public.execution_receipts;
CREATE POLICY execution_receipts_select_org ON public.execution_receipts
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS execution_receipts_insert_org ON public.execution_receipts;
CREATE POLICY execution_receipts_insert_org ON public.execution_receipts
  FOR INSERT TO authenticated
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']));

DROP POLICY IF EXISTS receipt_batches_select_org ON public.receipt_batches;
CREATE POLICY receipt_batches_select_org ON public.receipt_batches
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS receipt_batches_write_admin ON public.receipt_batches;
CREATE POLICY receipt_batches_write_admin ON public.receipt_batches
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS blockchain_transactions_select_org ON public.blockchain_transactions;
CREATE POLICY blockchain_transactions_select_org ON public.blockchain_transactions
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS blockchain_transactions_insert_org ON public.blockchain_transactions;
CREATE POLICY blockchain_transactions_insert_org ON public.blockchain_transactions
  FOR INSERT TO authenticated
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']));

DROP POLICY IF EXISTS api_keys_admin ON public.api_keys;
CREATE POLICY api_keys_admin ON public.api_keys
  FOR ALL TO authenticated
  USING (public.vc_has_org_role(org_id, ARRAY['owner','admin']))
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin']));

DROP POLICY IF EXISTS audit_logs_select_org ON public.audit_logs;
CREATE POLICY audit_logs_select_org ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));
DROP POLICY IF EXISTS audit_logs_insert_org ON public.audit_logs;
CREATE POLICY audit_logs_insert_org ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.vc_has_org_role(org_id, ARRAY['owner','admin','member']));

DROP POLICY IF EXISTS gateway_authorizations_select_org ON public.gateway_authorizations;
CREATE POLICY gateway_authorizations_select_org ON public.gateway_authorizations
  FOR SELECT TO authenticated
  USING (public.vc_is_org_member(org_id));

-- Service-only tables (RLS enabled with no permissive policies for anon/authenticated):
-- sessions, gateway_nonces, gateway_keys, chain_deployments.

-- ---------------------------------------------------------------------------
-- Sync Supabase Auth users into public.users (only when auth schema exists).
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.vc_handle_new_auth_user()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $body$
      BEGIN
        INSERT INTO public.users (id, email, name, auth_provider, email_verified)
        VALUES (
          NEW.id::text,
          lower(NEW.email),
          coalesce(NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1)),
          'supabase',
          NEW.email_confirmed_at IS NOT NULL
        )
        ON CONFLICT (id) DO NOTHING;
        RETURN NEW;
      END;
      $body$;
    $fn$;

    EXECUTE 'DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users';
    EXECUTE 'CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.vc_handle_new_auth_user()';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Supabase Realtime publication for live dashboard tables.
-- ---------------------------------------------------------------------------
ALTER TABLE public.execution_receipts REPLICA IDENTITY FULL;
ALTER TABLE public.security_events REPLICA IDENTITY FULL;
ALTER TABLE public.approvals REPLICA IDENTITY FULL;
ALTER TABLE public.task_capsules REPLICA IDENTITY FULL;
ALTER TABLE public.agents REPLICA IDENTITY FULL;
ALTER TABLE public.audit_logs REPLICA IDENTITY FULL;
ALTER TABLE public.blockchain_transactions REPLICA IDENTITY FULL;
ALTER TABLE public.receipt_batches REPLICA IDENTITY FULL;

DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'execution_receipts',
    'security_events',
    'approvals',
    'task_capsules',
    'agents',
    'audit_logs',
    'blockchain_transactions',
    'receipt_batches'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY tables LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      EXCEPTION
        WHEN duplicate_object THEN NULL;
        WHEN others THEN NULL;
      END;
    END LOOP;
  END IF;
END
$$;
