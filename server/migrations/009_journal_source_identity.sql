-- Stable source identity makes automatic posting idempotent: one journal per business document.
ALTER TABLE hs_journals
  ADD COLUMN IF NOT EXISTS source_module text,
  ADD COLUMN IF NOT EXISTS source_record_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname='hs_journals_source_identity_pair'
  ) THEN
    ALTER TABLE hs_journals
      ADD CONSTRAINT hs_journals_source_identity_pair
      CHECK (
        (source_module IS NULL AND source_record_id IS NULL)
        OR
        (source_module IS NOT NULL AND source_record_id IS NOT NULL
          AND source_module ~ '^[a-z][a-z0-9_]{1,39}$')
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS hs_journals_source_identity_uidx
  ON hs_journals(source_module,source_record_id)
  WHERE source_module IS NOT NULL AND source_record_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS hs_journals_source_module_date_idx
  ON hs_journals(source_module,journal_date DESC)
  WHERE source_module IS NOT NULL;
