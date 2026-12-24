'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');

test('PostgreSQL enforces balanced posting and immutability', async () => {
  assert.ok(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL must point to a disposable test database; production DATABASE_URL is never used by DB integration tests');
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL, ssl: process.env.PGSSL === 'disable' ? false : undefined });
  await client.connect();
  try {
    const closer = await client.query(
      "INSERT INTO hs_users(username,password_salt,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id",
      [`db-test-${Date.now()}-${Math.random().toString(16).slice(2)}`, Buffer.from('test-salt'), Buffer.from('test-hash')]
    );
    await client.query('TRUNCATE hs_journal_lines, hs_journals, hs_accounting_periods RESTART IDENTITY CASCADE');
    const period = await client.query(
      "INSERT INTO hs_accounting_periods(name,start_date,end_date) VALUES('Integration FY','2026-01-01','2026-12-31') RETURNING id"
    );

    // Database-level protection: overlapping periods are rejected even outside the API.
    await assert.rejects(
      client.query("INSERT INTO hs_accounting_periods(name,start_date,end_date) VALUES('Overlapping FY','2026-06-01','2027-05-31')"),
      error => error.code === '23P01'
    );
    const nextPeriod = await client.query(
      "INSERT INTO hs_accounting_periods(name,start_date,end_date) VALUES('Next FY','2027-01-01','2027-12-31') RETURNING id"
    );
    assert.ok(nextPeriod.rows[0].id);

    // Account hierarchy invariants are enforced even for direct SQL writes.
    await client.query("INSERT INTO hs_accounts(code,name,account_type) VALUES('9810','Hierarchy asset parent','asset')");
    await client.query("INSERT INTO hs_accounts(code,name,account_type,parent_code) VALUES('9811','Hierarchy asset child','asset','9810')");
    await assert.rejects(
      client.query("INSERT INTO hs_accounts(code,name,account_type,parent_code) VALUES('9812','Wrong type child','liability','9810')"),
      error => error.code === '23514' && error.constraint === 'hs_accounts_parent_active_type'
    );
    await client.query("INSERT INTO hs_accounts(code,name,account_type,is_active) VALUES('9813','Inactive hierarchy parent','asset',false)");
    await assert.rejects(
      client.query("INSERT INTO hs_accounts(code,name,account_type,parent_code) VALUES('9814','Child of inactive parent','asset','9813')"),
      error => error.code === '23514' && error.constraint === 'hs_accounts_parent_active_type'
    );
    await assert.rejects(
      client.query("UPDATE hs_accounts SET parent_code='9811' WHERE code='9810'"),
      error => error.code === '23514' && error.constraint === 'hs_accounts_hierarchy_acyclic'
    );
    await assert.rejects(
      client.query("UPDATE hs_accounts SET is_active=false WHERE code='9810'"),
      error => error.code === '23514' && error.constraint === 'hs_accounts_no_deactivate_parent'
    );
    await assert.rejects(
      client.query("UPDATE hs_accounts SET account_type='liability' WHERE code='9810'"),
      error => error.code === '23514' && error.constraint === 'hs_accounts_parent_active_type'
    );

    // A business source may create at most one journal, even when retried concurrently/by a client.
    const sourceId = '11111111-1111-4111-8111-111111111111';
    await assert.rejects(
      client.query(
        "INSERT INTO hs_journals(period_id,journal_date,description,total,source_module) VALUES($1,'2026-03-01','Incomplete source identity','10.00','client_payments')",
        [period.rows[0].id]
      ),
      error => error.code === '23514'
    );
    await client.query('BEGIN');
    await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,total,source_module,source_record_id) VALUES($1,'2026-03-01','Source idempotency test','10.00','client_payments',$2)",
      [period.rows[0].id, sourceId]
    );
    await assert.rejects(
      client.query(
        "INSERT INTO hs_journals(period_id,journal_date,description,total,source_module,source_record_id) VALUES($1,'2026-03-01','Duplicate source test','10.00','client_payments',$2)",
        [period.rows[0].id, sourceId]
      ),
      error => error.code === '23505'
    );
    await client.query('ROLLBACK');

    await client.query('BEGIN');
    const journal = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,total) VALUES($1,'2026-03-01','Integration balanced journal','100.00') RETURNING id",
      [period.rows[0].id]
    );
    await client.query("INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit) VALUES($1,1,'1000',100,0)", [journal.rows[0].id]);
    await client.query("INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit) VALUES($1,2,'4000',0,100)", [journal.rows[0].id]);
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1", [journal.rows[0].id]);
    await client.query('COMMIT');

    await client.query('BEGIN');
    const reversal = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,reversal_of,total) VALUES($1,'2026-03-04','Reversal test',$2,'100.00') RETURNING id",
      [period.rows[0].id,journal.rows[0].id]
    );
    await client.query("INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit) VALUES($1,1,'1000',0,100)", [reversal.rows[0].id]);
    await client.query("INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit) VALUES($1,2,'4000',100,0)", [reversal.rows[0].id]);
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1", [reversal.rows[0].id]);
    await client.query('COMMIT');
    await assert.rejects(
      client.query("INSERT INTO hs_journals(period_id,journal_date,description,reversal_of,total) VALUES($1,'2026-03-05','Duplicate reversal',$2,'100.00')", [period.rows[0].id,journal.rows[0].id]),
      error => error.code === '23505'
    );

    await assert.rejects(
      client.query("UPDATE hs_journals SET description='changed' WHERE id=$1", [journal.rows[0].id]),
      error => error.code === '55000'
    );
    await assert.rejects(
      client.query("INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit) VALUES($1,3,'1000',1,0)", [journal.rows[0].id]),
      error => error.code === '55000'
    );

    await client.query('BEGIN');
    const unbalanced = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,total) VALUES($1,'2026-03-02','Unbalanced journal','50.00') RETURNING id",
      [period.rows[0].id]
    );
    await client.query("INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit) VALUES($1,1,'1000',50,0)", [unbalanced.rows[0].id]);
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1", [unbalanced.rows[0].id]);
    await assert.rejects(client.query('COMMIT'), error => error.code === '23514');
    await client.query('ROLLBACK');

    await client.query('BEGIN');
    const wrongTotal = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,total) VALUES($1,'2026-03-03','Wrong journal total','99.00') RETURNING id",
      [period.rows[0].id]
    );
    await client.query("INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit) VALUES($1,1,'1000',100,0)", [wrongTotal.rows[0].id]);
    await client.query("INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit) VALUES($1,2,'4000',0,100)", [wrongTotal.rows[0].id]);
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1", [wrongTotal.rows[0].id]);
    await assert.rejects(client.query('COMMIT'), error => error.code === '23514');
    await client.query('ROLLBACK');

    await client.query('BEGIN');
    const outsidePeriod = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,total) VALUES($1,'2027-01-01','Outside period journal','100.00') RETURNING id",
      [period.rows[0].id]
    );
    await client.query("INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit) VALUES($1,1,'1000',100,0)", [outsidePeriod.rows[0].id]);
    await client.query("INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit) VALUES($1,2,'4000',0,100)", [outsidePeriod.rows[0].id]);
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1", [outsidePeriod.rows[0].id]);
    await assert.rejects(client.query('COMMIT'), error => error.code === '23514');
    await client.query('ROLLBACK');

    const count = await client.query("SELECT count(*)::int AS count FROM hs_journals WHERE status='posted'");
    assert.equal(count.rows[0].count, 2);

    // Draft journals may exist, but the database must refuse to close their period.
    await client.query("INSERT INTO hs_accounts(code,name,account_type) VALUES('9900','Draft-only test account','asset')");
    const draft = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,total) VALUES($1,'2026-03-06','Draft before close','25.00') RETURNING id",
      [period.rows[0].id]
    );
    await client.query(
      "INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit) VALUES($1,1,'9900',25,0)",
      [draft.rows[0].id]
    );
    const draftBalance = await client.query(`
      SELECT a.code,
        COALESCE(SUM(l.debit-l.credit) FILTER (WHERE j.id IS NOT NULL),0)::numeric(18,2)::text AS debit_net
      FROM hs_accounts a
      LEFT JOIN hs_journal_lines l ON l.account_code=a.code
      LEFT JOIN hs_journals j ON j.id=l.journal_id AND j.status='posted' AND j.journal_date<=$1
      WHERE a.code='9900'
      GROUP BY a.code
    `, ['2026-12-31']);
    assert.equal(draftBalance.rowCount, 1, 'account with draft-only activity must remain visible');
    assert.equal(draftBalance.rows[0].debit_net, '0.00', 'draft activity must not affect posted balance');
    await assert.rejects(
      client.query(
        'UPDATE hs_accounting_periods SET is_closed=true,closed_by=$2,closed_at=now() WHERE id=$1',
        [period.rows[0].id, closer.rows[0].id]
      ),
      error => error.code === '23514'
    );
    await client.query('DELETE FROM hs_journal_lines WHERE journal_id=$1', [draft.rows[0].id]);
    await client.query('DELETE FROM hs_journals WHERE id=$1', [draft.rows[0].id]);

    // Closing is a one-way transition enforced by PostgreSQL, not merely by the API.
    await client.query(
      'UPDATE hs_accounting_periods SET is_closed=true,closed_by=$2,closed_at=now() WHERE id=$1',
      [period.rows[0].id, closer.rows[0].id]
    );
    await assert.rejects(
      client.query('UPDATE hs_accounting_periods SET is_closed=false,closed_by=NULL,closed_at=NULL WHERE id=$1', [period.rows[0].id]),
      error => error.code === '55000'
    );
    await assert.rejects(
      client.query("UPDATE hs_accounting_periods SET name='Reopened period' WHERE id=$1", [period.rows[0].id]),
      error => error.code === '55000'
    );
    await assert.rejects(
      client.query('DELETE FROM hs_accounting_periods WHERE id=$1', [period.rows[0].id]),
      error => error.code === '55000'
    );
  } finally {
    await client.end();
  }
});
