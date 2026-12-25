/*
# Employee profiles

1. Summary
- Adds employee identity data (JSON) to each login account.

2. Modified Tables
- `hs_users`: adds `employee_profile` jsonb column (object only) with a named check constraint.
*/

ALTER TABLE hs_users
  ADD COLUMN IF NOT EXISTS employee_profile jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'hs_users_employee_profile_object'
      AND conrelid = 'hs_users'::regclass
  ) THEN
    ALTER TABLE hs_users
      ADD CONSTRAINT hs_users_employee_profile_object
      CHECK (jsonb_typeof(employee_profile) = 'object');
  END IF;
END
$migration$;
