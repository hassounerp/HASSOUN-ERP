-- Permit explicit change_seq values only inside the guarded central restore transaction.
-- All ordinary inserts/updates continue to receive commit-ordered sequence values.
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
