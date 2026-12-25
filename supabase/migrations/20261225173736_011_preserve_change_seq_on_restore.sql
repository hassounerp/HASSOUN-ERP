/*
# Preserve change_seq during restore

1. Summary
- During the guarded central-restore transaction, explicit `change_seq` values are kept so a restored backup keeps its original ordering; all ordinary writes still get commit-ordered values.

2. Modified functions
- `hs_records_assign_commit_ordered_change_seq`: skips sequence assignment when the `hassoun.restore_change_seq` setting is on.
*/

CREATE OR REPLACE FUNCTION hs_records_assign_commit_ordered_change_seq()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(14808721, 1);
  IF current_setting('hassoun.restore_change_seq', true) IS DISTINCT FROM 'on' THEN
    NEW.change_seq := nextval('hs_record_change_seq');
  END IF;
  RETURN NEW;
END;
$$;
