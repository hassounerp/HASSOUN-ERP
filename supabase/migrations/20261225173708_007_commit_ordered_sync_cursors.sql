/*
# Commit-ordered sync cursors

1. Summary
- Makes the record change sequence commit-ordered so device sync cursors never skip a row: a later transaction cannot commit before an earlier one that reserved a lower change number.

2. Modified Tables
- `hs_records`: drops the sequence default; a trigger assigns `change_seq` under a transaction-scoped advisory lock.
*/

ALTER TABLE hs_records ALTER COLUMN change_seq DROP DEFAULT;

CREATE OR REPLACE FUNCTION hs_records_assign_commit_ordered_change_seq()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Transaction-scoped lock: held until COMMIT/ROLLBACK, across all writers.
  PERFORM pg_advisory_xact_lock(14808721, 1);
  NEW.change_seq := nextval('hs_record_change_seq');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS hs_records_commit_ordered_change_seq ON hs_records;
CREATE TRIGGER hs_records_commit_ordered_change_seq
BEFORE INSERT OR UPDATE ON hs_records
FOR EACH ROW
EXECUTE FUNCTION hs_records_assign_commit_ordered_change_seq();
