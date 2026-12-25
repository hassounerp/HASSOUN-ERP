/*
# Account hierarchy integrity

1. Summary
- Enforces a coherent chart-of-accounts hierarchy at the database boundary: parents must be active and share the child's type; cycles and deactivating parents with active children are rejected.

2. Functions and triggers
- `hs_guard_account_hierarchy`: validates parent link, type match, acyclicity, and child-aware type/deactivation rules on `hs_accounts`.
*/

CREATE OR REPLACE FUNCTION hs_guard_account_hierarchy() RETURNS trigger AS $$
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
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS hs_accounts_hierarchy_guard ON hs_accounts;
CREATE TRIGGER hs_accounts_hierarchy_guard
BEFORE INSERT OR UPDATE OF parent_code,account_type,is_active ON hs_accounts
FOR EACH ROW EXECUTE FUNCTION hs_guard_account_hierarchy();
