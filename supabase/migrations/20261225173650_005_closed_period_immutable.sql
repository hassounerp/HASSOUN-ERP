/*
# Closed accounting periods are immutable

1. Summary
- Once a period is closed it can never be modified or deleted; the database rejects it.

2. Functions and triggers
- `hs_prevent_closed_period_mutation`: blocks UPDATE and DELETE on closed periods.
*/

CREATE OR REPLACE FUNCTION hs_prevent_closed_period_mutation() RETURNS trigger AS $$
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
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS hs_accounting_periods_immutable ON hs_accounting_periods;
CREATE TRIGGER hs_accounting_periods_immutable
BEFORE UPDATE OR DELETE ON hs_accounting_periods
FOR EACH ROW EXECUTE FUNCTION hs_prevent_closed_period_mutation();
