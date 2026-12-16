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
  status text NOT NULL DEFAULT 'posted' CHECK (status = 'posted'),
  total numeric(18,2) NOT NULL CHECK (total > 0),
  created_by uuid REFERENCES hs_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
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
BEGIN
  RAISE EXCEPTION 'posted_journal_is_immutable' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS hs_journals_immutable ON hs_journals;
CREATE TRIGGER hs_journals_immutable
BEFORE UPDATE OR DELETE ON hs_journals
FOR EACH ROW EXECUTE FUNCTION hs_reject_posted_journal_mutation();

DROP TRIGGER IF EXISTS hs_journal_lines_immutable ON hs_journal_lines;
CREATE TRIGGER hs_journal_lines_immutable
BEFORE UPDATE OR DELETE ON hs_journal_lines
FOR EACH ROW EXECUTE FUNCTION hs_reject_posted_journal_mutation();
