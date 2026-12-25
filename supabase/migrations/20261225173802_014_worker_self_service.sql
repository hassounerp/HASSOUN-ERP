/*
# Worker self-service

1. Summary
- Adds craftsman (worker) accounts with phone self-service limited to the worker's own data, and a photo store kept outside the record sync so backups stay small.

2. Modified Tables
- `hs_users`: role check now allows 'worker'; adds `craftsman_id` with a unique index (one worker account per craftsman).

3. New Tables
- `hs_site_photos`: site photos with sender, optional recipient, project, caption, allowed image mime types, and binary payload.
*/

ALTER TABLE hs_users DROP CONSTRAINT IF EXISTS hs_users_role_check;
ALTER TABLE hs_users ADD CONSTRAINT hs_users_role_check
  CHECK (role IN ('admin','accountant','storekeeper','hr','viewer','worker'));
ALTER TABLE hs_users ADD COLUMN IF NOT EXISTS craftsman_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS hs_users_craftsman_uq ON hs_users(craftsman_id) WHERE craftsman_id IS NOT NULL;

-- Photos are kept outside hs_records so record sync and JSON backups stay small.
CREATE TABLE IF NOT EXISTS hs_site_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES hs_users(id) ON DELETE CASCADE,
  recipient_id uuid REFERENCES hs_users(id) ON DELETE SET NULL,
  project text NOT NULL DEFAULT '',
  caption text NOT NULL DEFAULT '',
  mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  image bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hs_site_photos_created_idx ON hs_site_photos(created_at DESC);
CREATE INDEX IF NOT EXISTS hs_site_photos_sender_idx ON hs_site_photos(sender_id, created_at DESC);
