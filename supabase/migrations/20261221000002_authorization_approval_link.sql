-- Link an allowed gateway authorization to the one-time approval that authorized it,
-- so the completed allow receipt can be recorded on the consumed approval.
ALTER TABLE gateway_authorizations ADD COLUMN IF NOT EXISTS approval_id text;
CREATE INDEX IF NOT EXISTS idx_gateway_auth_approval ON gateway_authorizations(approval_id) WHERE approval_id IS NOT NULL;
