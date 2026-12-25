/*
# Double-entry accounting: accounts, periods, journals

1. Summary
- Adds the double-entry accounting core: chart of accounts (seeded for a construction business), accounting periods, journals and journal lines, with database-level guards so posted journals are immutable and balanced.

2. New Tables
- `hs_accounts`: chart of accounts with type, parent link, active flag.
- `hs_accounting_periods`: named date ranges that can be closed.
- `hs_journals`: journal headers with status (draft/posted), total, optional reversal link.
- `hs_journal_lines`: debit/credit lines per journal, one side non-zero.

3. Functions and triggers
- `hs_reject_posted_journal_mutation`: posted journals and their lines cannot be changed.
- `hs_assert_journal_balanced`: posted journals must have >= 2 lines, debit = credit = header total, active accounts, date within an open period.

4. Data
- Seeds a starter Arabic chart of accounts (cash, bank, receivables, inventory, assets, suppliers, taxes, capital, retained earnings, project revenues, direct costs, wages, materials, admin expenses).
*/

CREATE TABLE IF NOT EXISTS hs_accounts (
  code text PRIMARY KEY CHECK (code ~ '^[0-9A-Za-z._-]{2,30}$'),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 160),
  account_type text NOT NULL CHECK (account_type IN ('asset','liability','equity','revenue','expense')),
  parent_code text REFERENCES hs_accounts(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES hs_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_code IS NULL OR parent_code <> code)
);

CREATE TABLE IF NOT EXISTS hs_accounting_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 100),
  start_date date NOT NULL,
  end_date date NOT NULL,
  is_closed boolean NOT NULL DEFAULT false,
  closed_by uuid REFERENCES hs_users(id),
  closed_at timestamptz,
  created_by uuid REFERENCES hs_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (start_date <= end_date),
  CHECK ((is_closed AND closed_by IS NOT NULL AND closed_at IS NOT NULL) OR (NOT is_closed AND closed_by IS NULL AND closed_at IS NULL))
);
CREATE INDEX IF NOT EXISTS hs_accounting_periods_dates_idx ON hs_accounting_periods(start_date,end_date);

CREATE TABLE IF NOT EXISTS hs_journals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_no bigserial UNIQUE NOT NULL,
  period_id uuid NOT NULL REFERENCES hs_accounting_periods(id) ON DELETE RESTRICT,
  journal_date date NOT NULL,
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 2 AND 500),
  reference text NOT NULL DEFAULT '',
  reversal_of uuid UNIQUE REFERENCES hs_journals(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted')),
  total numeric(18,2) NOT NULL CHECK (total > 0),
  created_by uuid REFERENCES hs_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reversal_of IS NULL OR reversal_of <> id)
);
CREATE INDEX IF NOT EXISTS hs_journals_date_idx ON hs_journals(journal_date DESC,journal_no DESC);
CREATE INDEX IF NOT EXISTS hs_journals_period_idx ON hs_journals(period_id,journal_no);

CREATE TABLE IF NOT EXISTS hs_journal_lines (
  id bigserial PRIMARY KEY,
  journal_id uuid NOT NULL REFERENCES hs_journals(id) ON DELETE RESTRICT,
  line_no integer NOT NULL CHECK (line_no > 0),
  account_code text NOT NULL REFERENCES hs_accounts(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
  debit numeric(18,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit numeric(18,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  memo text NOT NULL DEFAULT '' CHECK (length(memo) <= 250),
  UNIQUE(journal_id,line_no),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE INDEX IF NOT EXISTS hs_journal_lines_account_idx ON hs_journal_lines(account_code,journal_id);

CREATE OR REPLACE FUNCTION hs_reject_posted_journal_mutation() RETURNS trigger AS $$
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
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS hs_journals_immutable ON hs_journals;
CREATE TRIGGER hs_journals_immutable
BEFORE UPDATE OR DELETE ON hs_journals
FOR EACH ROW EXECUTE FUNCTION hs_reject_posted_journal_mutation();

DROP TRIGGER IF EXISTS hs_journal_lines_immutable ON hs_journal_lines;
CREATE TRIGGER hs_journal_lines_immutable
BEFORE INSERT OR UPDATE OR DELETE ON hs_journal_lines
FOR EACH ROW EXECUTE FUNCTION hs_reject_posted_journal_mutation();

-- Starter chart for a construction and contracting business. Customize names/codes before first live posting.
INSERT INTO hs_accounts(code,name,account_type) VALUES
('1000','الصندوق - نقدية','asset'),
('1010','البنوك','asset'),
('1100','العملاء وأرصدة العقود','asset'),
('1200','مخزون المواد','asset'),
('1300','الأصول والمعدات','asset'),
('2000','الموردون','liability'),
('2100','ضرائب ومستحقات','liability'),
('3000','رأس المال','equity'),
('3100','الأرباح المحتجزة','equity'),
('4000','إيرادات تنفيذ المشروعات','revenue'),
('4100','إيرادات أخرى','revenue'),
('5000','تكاليف مباشرة للمشروعات','expense'),
('5100','أجور العمالة','expense'),
('5200','تكلفة المواد','expense'),
('6000','مصروفات إدارية وعمومية','expense')
ON CONFLICT(code) DO NOTHING;

-- Enforce balanced journals in PostgreSQL itself, even if a future code path bypasses the API.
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
  SELECT count(*), COALESCE(sum(debit),0), COALESCE(sum(credit),0), count(*) FILTER (WHERE NOT a.is_active)
    INTO line_count,debit_total,credit_total,inactive_lines
    FROM hs_journal_lines l JOIN hs_accounts a ON a.code=l.account_code WHERE l.journal_id=target_id;
  IF journal_status <> 'posted' OR period_closed OR journal_date_value < period_start OR journal_date_value > period_end
     OR line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total OR journal_total <> debit_total OR inactive_lines > 0 THEN
    RAISE EXCEPTION 'journal_not_balanced' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS hs_journal_lines_balance_check ON hs_journal_lines;
CREATE CONSTRAINT TRIGGER hs_journal_lines_balance_check
AFTER INSERT OR UPDATE OR DELETE ON hs_journal_lines
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION hs_assert_journal_balanced();

DROP TRIGGER IF EXISTS hs_journals_balance_check ON hs_journals;
CREATE CONSTRAINT TRIGGER hs_journals_balance_check
AFTER INSERT ON hs_journals
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION hs_assert_journal_balanced();
