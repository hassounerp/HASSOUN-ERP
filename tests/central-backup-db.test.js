'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Client } = require('pg');
const { FORMAT, VERSION, restoreCentralBackup } = require('../server/backup');

test('central restore preserves current admin and restores posted journals into a fresh database', async () => {
  assert.ok(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL must point to a disposable test database; production DATABASE_URL is never used by DB integration tests');
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL, ssl: process.env.PGSSL === 'disable' ? false : undefined });
  await client.connect();
  let transaction = false;
  try {
    await client.query('BEGIN');
    transaction = true;
    const admin = await client.query(
      "INSERT INTO hs_users(username,password_salt,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id",
      ['restore-test-' + crypto.randomUUID(), Buffer.from('test-salt'), Buffer.from('test-hash')]
    );
    const adminId = admin.rows[0].id;
    const backup = {
      format: FORMAT,
      version: VERSION,
      createdAt: '2026-12-17T10:00:00.000Z',
      tables: {
        records: [{
          collection: 'clients', record_id: '11111111-1111-4111-8111-111111111111',
          payload: { name: 'Restored client' }, version: 3, change_seq: '42',
          created_by: null, updated_by: null, created_at: '2026-01-02T00:00:00.000Z',
          updated_at: '2026-01-03T00:00:00.000Z', deleted_at: null
        }],
        accounts: [
          { code: '1000', name: 'Cash', account_type: 'asset', parent_code: null, is_active: true, created_by: null, created_at: '2026-01-01T00:00:00.000Z' },
          { code: '4000', name: 'Revenue', account_type: 'revenue', parent_code: null, is_active: true, created_by: null, created_at: '2026-01-01T00:00:00.000Z' }
        ],
        accountingPeriods: [{
          id: '22222222-2222-4222-8222-222222222222', name: 'FY 2026',
          start_date: '2026-01-01', end_date: '2026-12-31', is_closed: true,
          closed_by: '33333333-3333-4333-8333-333333333333', closed_at: '2026-12-17T00:00:00.000Z',
          created_by: null, created_at: '2026-01-01T00:00:00.000Z'
        }],
        journals: [{
          id: '44444444-4444-4444-8444-444444444444', journal_no: '99',
          period_id: '22222222-2222-4222-8222-222222222222', journal_date: '2026-03-01',
          description: 'Opening journal', reference: '', reversal_of: null, status: 'posted',
          total: '100.00', created_by: null, created_at: '2026-03-01T00:00:00.000Z',
          source_module: null, source_record_id: null
        }],
        journalLines: [
          { id: '88', journal_id: '44444444-4444-4444-8444-444444444444', line_no: 1, account_code: '1000', debit: '100.00', credit: '0.00', memo: '' },
          { id: '89', journal_id: '44444444-4444-4444-8444-444444444444', line_no: 2, account_code: '4000', debit: '0.00', credit: '100.00', memo: '' }
        ],
        legacyRecordMap: [],
        companySettings: [{ settings: { company: 'HASSOUN' }, updated_at: '2026-01-01T00:00:00.000Z' }],
        audit: [{
          id: '1', user_id: '33333333-3333-4333-8333-333333333333',
          action: 'old_action', collection: null, record_id: null, details: { source: 'fixture' },
          created_at: '2026-03-01T00:00:00.000Z'
        }]
      }
    };
    backup.integrity = {
      algorithm: 'sha256',
      digest: crypto.createHash('sha256').update(JSON.stringify(backup)).digest('hex')
    };

    const restored = await restoreCentralBackup(client, backup, adminId);
    assert.deepEqual(restored, {
      records: 1, accounts: 2, periods: 1, journals: 1, journalLines: 2, legacyMaps: 0, auditEntries: 1, companySettings: 1
    });
    const savedAdmin = await client.query("SELECT role FROM hs_users WHERE id=$1", [adminId]);
    assert.equal(savedAdmin.rows[0].role, 'admin');
    const journal = await client.query(
      "SELECT j.status,p.is_closed,count(l.id)::int AS lines FROM hs_journals j JOIN hs_accounting_periods p ON p.id=j.period_id JOIN hs_journal_lines l ON l.journal_id=j.id WHERE j.id=$1 GROUP BY j.id,p.id",
      ['44444444-4444-4444-8444-444444444444']
    );
    assert.equal(journal.rows[0].status, 'posted');
    assert.equal(journal.rows[0].is_closed, true);
    assert.equal(journal.rows[0].lines, 2);
    const record = await client.query("SELECT payload,created_by,updated_by,change_seq FROM hs_records WHERE collection='clients' AND record_id=$1", ['11111111-1111-4111-8111-111111111111']);
    assert.equal(record.rows[0].payload.name, 'Restored client');
    assert.equal(record.rows[0].created_by, adminId);
    assert.equal(record.rows[0].updated_by, adminId);
    assert.equal(BigInt(record.rows[0].change_seq), 42n);
    const ordinaryWrite = await client.query(
      "INSERT INTO hs_records(collection,record_id,payload,version,change_seq,created_by,updated_by) VALUES('clients',$1,'{}'::jsonb,1,7,$2,$2) RETURNING change_seq",
      ['55555555-5555-4555-8555-555555555555', adminId]
    );
    assert.ok(BigInt(ordinaryWrite.rows[0].change_seq) > 42n, 'ordinary writes must resume trigger-assigned cursors after restore');
    const audit = await client.query("SELECT user_id FROM hs_audit WHERE action='old_action'");
    assert.equal(audit.rows[0].user_id, adminId);
    await assert.rejects(restoreCentralBackup(client, backup, adminId), /restore_requires_empty_database/);
  } finally {
    if (transaction) await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
});
