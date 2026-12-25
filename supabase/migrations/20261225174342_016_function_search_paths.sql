/*
# Pin function search_path

1. Summary
- Sets an explicit, immutable search_path on all ERP trigger functions so no role can redirect unqualified object names to a hostile schema. This resolves the WARN-level advisor findings from the security linter.

2. Modified functions
- `hs_reject_posted_journal_mutation`, `hs_assert_journal_balanced`, `hs_prevent_closed_period_mutation`, `hs_guard_journal_period_open`, `hs_guard_period_close_has_no_drafts`, `hs_records_assign_commit_ordered_change_seq`, `hs_guard_account_hierarchy`: each recreated with `SET search_path = public`.

3. Important notes
- Trigger definitions are unaffected: PostgreSQL re-resolves triggers to the functions by name, so the existing triggers keep working.
*/

CREATE OR REPLACE FUNCTION hs_reject_posted_journal_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  target_id uuid;
  parent_status text;
BEGIN
  IF TG_TABLE_NAME = 'hs_journals' THEN
    IF TG_OP = 'DELETE' THEN
      IF OLD.status = 'posted' THEN RAISE EXCEPTION 'posted_journal_is_immutable' USING ERRCODE = '55000'; END IF;
      RETURN OLD;
    END IF;
    IF OLD.status <> 'draft' OR NEW.status <> 'posted'
       OR NEW.id IS DISTINCT FROM OLD.id
       OR NEW.journal_no IS DISTINCT FROM OLD.journal_no
       OR NEW.period_id IS DISTINCT FROM OLD.period_id
       OR NEW.journal_date IS DISTINCT FROM OLD.journal_date
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.reference IS DISTINCT FROM OLD.reference
       OR NEW.reversal_of IS DISTINCT FROM OLD.reversal_of
       OR NEW.total IS DISTINCT FROM OLD.total
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'posted_journal_is_immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;

  target_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.journal_id ELSE NEW.journal_id END;
  SELECT status INTO parent_status FROM hs_journals WHERE id=target_id FOR UPDATE;
  IF parent_status IS NULL OR parent_status = 'posted' THEN
    RAISE EXCEPTION 'posted_journal_is_immutable' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hs_assert_journal_balanced() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  target_id uuid;
  line_count integer;
  debit_total numeric(18,2);
  credit_total numeric(18,2);
  journal_status text;
  journal_total numeric(18,2);
  journal_date_value date;
  period_start date;
  period_end date;
  period_closed boolean;
  inactive_lines integer;
BEGIN
  IF TG_TABLE_NAME = 'hs_journals' THEN
    target_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  ELSE
    target_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.journal_id ELSE NEW.journal_id END;
  END IF;

  -- Drafts are intentionally incomplete and must be allowed to persist.
  IF journal_status IS NULL OR journal_status <> 'posted' THEN
    RETURN NULL;
  END IF;

  SELECT j.status,j.total,j.journal_date,p.start_date,p.end_date,p.is_closed
    INTO journal_status,journal_total,journal_date_value,period_start,period_end,period_closed
    FROM hs_journals j JOIN hs_accounting_periods p ON p.id=j.period_id WHERE j.id=target_id;

  SELECT count(*), COALESCE(sum(debit),0), COALESCE(sum(credit),0), count(*) FILTER (WHERE NOT a.is_active)
    INTO line_count,debit_total,credit_total,inactive_lines
    FROM hs_journal_lines l JOIN hs_accounts a ON a.code=l.account_code WHERE l.journal_id=target_id;

  IF period_closed OR journal_date_value < period_start OR journal_date_value > period_end
     OR line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total OR journal_total <> debit_total OR inactive_lines > 0 THEN
    RAISE EXCEPTION 'journal_not_balanced' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION hs_prevent_closed_period_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_closed THEN
      RAISE EXCEPTION 'closed_accounting_period_is_immutable' USING ERRCODE = '55000';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.is_closed THEN
    RAISE EXCEPTION 'closed_accounting_period_is_immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hs_guard_journal_period_open() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  target_period uuid;
  period_closed boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target_period := OLD.period_id;
  ELSE
    target_period := NEW.period_id;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.period_id IS DISTINCT FROM OLD.period_id THEN
    RAISE EXCEPTION 'journal_period_immutable' USING ERRCODE = '55000';
  END IF;

  SELECT is_closed INTO period_closed
    FROM hs_accounting_periods WHERE id=target_period FOR SHARE;
  IF period_closed IS TRUE THEN
    RAISE EXCEPTION 'accounting_period_closed' USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hs_guard_period_close_has_no_drafts() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT OLD.is_closed AND NEW.is_closed AND EXISTS (
    SELECT 1 FROM hs_journals WHERE period_id=OLD.id AND status='draft'
  ) THEN
    RAISE EXCEPTION 'period_has_draft_journals' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hs_records_assign_commit_ordered_change_seq()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(14808721, 1);
  IF current_setting('hassoun.restore_change_seq', true) IS DISTINCT FROM 'on' THEN
    NEW.change_seq := nextval('hs_record_change_seq');
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION hs_guard_account_hierarchy() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  parent_type text;
  parent_active boolean;
  has_cycle boolean;
  has_active_children boolean;
  has_children boolean;
BEGIN
  IF NEW.parent_code IS NOT NULL THEN
    SELECT account_type,is_active INTO parent_type,parent_active
      FROM hs_accounts WHERE code=NEW.parent_code;
    IF NOT FOUND OR parent_active IS NOT TRUE THEN
      RAISE EXCEPTION 'parent_account_not_found_or_inactive'
        USING ERRCODE='23514', CONSTRAINT='hs_accounts_parent_active_type';
    END IF;
    IF parent_type IS DISTINCT FROM NEW.account_type THEN
      RAISE EXCEPTION 'parent_account_type_mismatch'
        USING ERRCODE='23514', CONSTRAINT='hs_accounts_parent_active_type';
    END IF;

    WITH RECURSIVE ancestors(code,parent_code) AS (
      SELECT code,parent_code FROM hs_accounts WHERE code=NEW.parent_code
      UNION
      SELECT a.code,a.parent_code
        FROM hs_accounts a JOIN ancestors x ON a.code=x.parent_code
    )
    SELECT EXISTS(SELECT 1 FROM ancestors WHERE code=NEW.code) INTO has_cycle;
    IF has_cycle THEN
      RAISE EXCEPTION 'account_hierarchy_cycle'
        USING ERRCODE='23514', CONSTRAINT='hs_accounts_hierarchy_acyclic';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.account_type IS DISTINCT FROM NEW.account_type THEN
    SELECT EXISTS(SELECT 1 FROM hs_accounts WHERE parent_code=OLD.code) INTO has_children;
    IF has_children THEN
      RAISE EXCEPTION 'account_type_has_children'
        USING ERRCODE='23514', CONSTRAINT='hs_accounts_parent_active_type';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.is_active AND NOT NEW.is_active THEN
    SELECT EXISTS(SELECT 1 FROM hs_accounts WHERE parent_code=OLD.code AND is_active=true)
      INTO has_active_children;
    IF has_active_children THEN
      RAISE EXCEPTION 'account_has_active_children'
        USING ERRCODE='23514', CONSTRAINT='hs_accounts_no_deactivate_parent';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
