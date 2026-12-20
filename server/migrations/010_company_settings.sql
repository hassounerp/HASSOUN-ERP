-- One shared company identity/settings row for Windows and the same-origin PWA.
CREATE TABLE IF NOT EXISTS hs_company_settings (
  singleton_id smallint PRIMARY KEY DEFAULT 1 CHECK (singleton_id = 1),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid REFERENCES hs_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO hs_company_settings(singleton_id, settings)
VALUES (1, '{}'::jsonb)
ON CONFLICT (singleton_id) DO NOTHING;
