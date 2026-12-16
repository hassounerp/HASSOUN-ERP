'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');

test('PostgreSQL enforces balanced posting and immutability', async () => {
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must be configured for the DB integration test');
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === 'disable' ? false : undefined });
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
    const draft = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,total) VALUES($1,'2026-03-06','Draft before close','25.00') RETURNING id",
      [period.rows[0].id]
    );
    await assert.rejects(
      client.query(
        'UPDATE hs_accounting_periods SET is_closed=true,closed_by=$2,closed_at=now() WHERE id=$1',
        [period.rows[0].id, closer.rows[0].id]
      ),
      error => error.code === '23514'
    );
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
