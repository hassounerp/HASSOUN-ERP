-- Central delegated employee-account management.
ALTER TABLE hs_users
  ADD COLUMN IF NOT EXISTS can_manage_users boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES hs_users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS hs_users_created_by_idx ON hs_users(created_by);
