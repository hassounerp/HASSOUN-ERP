/*
# Draft journal period guards

1. Summary
- Draft journals are valid saved work; only posted journals must balance. Adds guards so journal writes serialize against period closure, drafts cannot be created in a closing period, and a period with draft journals cannot be closed.

2. Functions and triggers
- Replaces `hs_assert_journal_balanced` to skip drafts.
- `hs_guard_journal_period_open`: journal period is immutable and must be open; locks the period row for a consistent lock order.
- `hs_guard_period_close_has_no_drafts`: blocks closing a period that still has draft journals.
*/

CREATE OR REPLACE FUNCTION hs_assert_journal_balanced() RETURNS trigger AS $$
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

  SELECT j.status,j.total,j.journal_date,p.start_date,p.end_date,p.is_closed
    INTO journal_status,journal_total,journal_date_value,period_start,period_end,period_closed
    FROM hs_journals j JOIN hs_accounting_periods p ON p.id=j.period_id WHERE j.id=target_id;

  -- Drafts are intentionally incomplete and must be allowed to persist.
  IF journal_status IS NULL OR journal_status <> 'posted' THEN
    RETURN NULL;
  END IF;

  SELECT count(*), COALESCE(sum(debit),0), COALESCE(sum(credit),0), count(*) FILTER (WHERE NOT a.is_active)
    INTO line_count,debit_total,credit_total,inactive_lines
    FROM hs_journal_lines l JOIN hs_accounts a ON a.code=l.account_code WHERE l.journal_id=target_id;

  IF period_closed OR journal_date_value < period_start OR journal_date_value > period_end
     OR line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total OR journal_total <> debit_total OR inactive_lines > 0 THEN
    RAISE EXCEPTION 'journal_not_balanced' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION hs_guard_journal_period_open() RETURNS trigger AS $$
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

  -- FOR SHARE conflicts with the row lock taken when closing the period.
  -- This gives period closure and journal writes a consistent lock order.
  SELECT is_closed INTO period_closed
    FROM hs_accounting_periods WHERE id=target_period FOR SHARE;
  IF period_closed IS TRUE THEN
    RAISE EXCEPTION 'accounting_period_closed' USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS hs_journals_period_open_guard ON hs_journals;
CREATE TRIGGER hs_journals_period_open_guard
BEFORE INSERT OR UPDATE OR DELETE ON hs_journals
FOR EACH ROW EXECUTE FUNCTION hs_guard_journal_period_open();

CREATE OR REPLACE FUNCTION hs_guard_period_close_has_no_drafts() RETURNS trigger AS $$
BEGIN
  IF NOT OLD.is_closed AND NEW.is_closed AND EXISTS (
    SELECT 1 FROM hs_journals WHERE period_id=OLD.id AND status='draft'
  ) THEN
    RAISE EXCEPTION 'period_has_draft_journals' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS hs_accounting_periods_close_guard ON hs_accounting_periods;
CREATE TRIGGER hs_accounting_periods_close_guard
BEFORE UPDATE OF is_closed ON hs_accounting_periods
FOR EACH ROW EXECUTE FUNCTION hs_guard_period_close_has_no_drafts();
