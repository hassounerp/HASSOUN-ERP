-- Prevent overlapping financial periods even when writes bypass the HTTP API.
-- PostgreSQL's native daterange GiST operator class requires no extension.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'hs_accounting_periods_no_overlap'
      AND conrelid = 'hs_accounting_periods'::regclass
  ) THEN
    ALTER TABLE hs_accounting_periods
      ADD CONSTRAINT hs_accounting_periods_no_overlap
      EXCLUDE USING gist (daterange(start_date, end_date, '[]') WITH &&);
  END IF;
END;
$$;
