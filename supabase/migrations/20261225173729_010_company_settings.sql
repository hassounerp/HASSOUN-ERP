/*
# Company settings

1. Summary
- Adds one shared company identity/settings row used by both the Windows app and the same-origin PWA.

2. New Tables
- `hs_company_settings`: single row (`singleton_id = 1`) holding a JSON settings blob, seeded empty.
*/

CREATE TABLE IF NOT EXISTS hs_company_settings (
  singleton_id smallint PRIMARY KEY DEFAULT 1 CHECK (singleton_id = 1),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid REFERENCES hs_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO hs_company_settings(singleton_id, settings)
VALUES (1, '{}'::jsonb)
ON CONFLICT (singleton_id) DO NOTHING;
