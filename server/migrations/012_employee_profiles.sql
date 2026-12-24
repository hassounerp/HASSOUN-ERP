-- Employee identity data linked to each login account.
ALTER TABLE hs_users
  ADD COLUMN IF NOT EXISTS employee_profile jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE hs_users
  ADD CONSTRAINT hs_users_employee_profile_object
  CHECK (jsonb_typeof(employee_profile) = 'object');
