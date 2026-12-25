/*
# Delegated user management

1. Summary
- Allows admins to delegate employee-account management to trusted users.

2. Modified Tables
- `hs_users`: adds `can_manage_users` flag and `created_by` reference to the creating user.
*/

ALTER TABLE hs_users
  ADD COLUMN IF NOT EXISTS can_manage_users boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES hs_users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS hs_users_created_by_idx ON hs_users(created_by);
