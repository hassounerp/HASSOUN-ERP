/*
# Lock down all ERP tables from direct web access

1. Summary
- The HASSOUN ERP never talks to the database from a browser; every request goes through its own authenticated API server, which uses a privileged connection that bypasses row-level security.
- Enabling row-level security on every ERP table with NO public policies makes them invisible to the public web key (anon) and to signed-in web sessions (authenticated). Without this, anyone with the public web key could read user password hashes and all company data directly.
- This is deny-by-default: no SELECT, INSERT, UPDATE, or DELETE is possible through the Data API. Legitimate access continues through the ERP server unchanged.

2. Modified Tables
- `hs_users`, `hs_sessions`, `hs_records`, `hs_audit`, `hs_legacy_record_map`, `hs_accounts`, `hs_accounting_periods`, `hs_journals`, `hs_journal_lines`, `hs_company_settings`, `hs_site_photos`: row-level security enabled, no policies.

3. Important notes
- If a future feature needs direct Data API access to one of these tables, add explicit policies in that change's migration; do not remove this lockdown.
*/

ALTER TABLE hs_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE hs_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE hs_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE hs_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE hs_legacy_record_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE hs_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE hs_accounting_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE hs_journals ENABLE ROW LEVEL SECURITY;
ALTER TABLE hs_journal_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE hs_company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE hs_site_photos ENABLE ROW LEVEL SECURITY;
