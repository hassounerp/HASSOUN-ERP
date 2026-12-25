/*
# Non-overlapping accounting periods

1. Summary
- Adds a database exclusion constraint so two accounting periods can never overlap, even if a write bypasses the API.

2. Modified Tables
- `hs_accounting_periods`: adds exclusion constraint `hs_accounting_periods_no_overlap` on the date range.
*/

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
