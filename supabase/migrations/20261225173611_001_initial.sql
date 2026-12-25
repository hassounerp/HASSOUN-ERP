/*
# Initial schema: users, sessions, records, audit

1. Summary
- Applies the HASSOUN ERP initial database schema. The ERP server (Express API) authenticates its own users and connects over a direct PostgreSQL connection, so authorization is enforced server-side, not via Data API policies.

2. New Tables
- `hs_users`: login accounts with username, salted password hash, role, JSON permissions, active flag.
- `hs_sessions`: hashed session tokens linked to users with expiry.
- `hs_records`: versioned JSON document store keyed by collection + record id, with commit-ordered change sequence.
- `hs_audit`: audit log of user actions.

3. Security
- Access is exclusively through the ERP API server, which authenticates every request; no Data API policies are added.
*/

CREATE SEQUENCE IF NOT EXISTS hs_record_change_seq;

CREATE TABLE IF NOT EXISTS hs_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL,
  username_norm text GENERATED ALWAYS AS (lower(trim(username))) STORED,
  password_salt bytea NOT NULL,
  password_hash bytea NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','accountant','storekeeper','hr','viewer')),
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(permissions) = 'object'),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hs_users_username_norm_uq ON hs_users(username_norm);

CREATE TABLE IF NOT EXISTS hs_sessions (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES hs_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hs_sessions_user_idx ON hs_sessions(user_id);
CREATE INDEX IF NOT EXISTS hs_sessions_expiry_idx ON hs_sessions(expires_at);

CREATE TABLE IF NOT EXISTS hs_records (
  collection text NOT NULL,
  record_id uuid NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  change_seq bigint NOT NULL DEFAULT nextval('hs_record_change_seq'),
  created_by uuid REFERENCES hs_users(id),
  updated_by uuid REFERENCES hs_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  PRIMARY KEY (collection, record_id)
);
CREATE INDEX IF NOT EXISTS hs_records_updated_idx ON hs_records(collection, change_seq);

CREATE TABLE IF NOT EXISTS hs_audit (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES hs_users(id),
  action text NOT NULL,
  collection text,
  record_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hs_audit_created_idx ON hs_audit(created_at DESC);
