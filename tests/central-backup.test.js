'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createCentralBackup, verifyCentralBackup, FORMAT, VERSION } = require('../server/backup');

test('central backup exports all business tables without user or session tables and verifies integrity', async () => {
  const calls = [];
  const client = { async query(sql) { calls.push(sql); return { rowCount: 1, rows: [{ sample: sql.includes('hs_records') ? 'record' : 'row' }] }; } };
  const backup = await createCentralBackup(client, new Date('2026-12-17T10:00:00.000Z'));
  assert.equal(backup.format, FORMAT);
  assert.equal(backup.version, VERSION);
  assert.equal(backup.createdAt, '2026-12-17T10:00:00.000Z');
  assert.deepEqual(Object.keys(backup.tables), ['records','accounts','accountingPeriods','journals','journalLines','legacyRecordMap','audit']);
  assert.equal(calls.length, 7);
  assert(calls.every(sql => !/hs_users|hs_sessions/.test(sql)));
  assert.equal(verifyCentralBackup(backup), true);
  const changed = structuredClone(backup);
  changed.tables.records[0].sample = 'tampered';
  assert.equal(verifyCentralBackup(changed), false);
});

test('central backup refuses oversized tables', async () => {
  const client = { async query() { return { rowCount: 100001, rows: [] }; } };
  await assert.rejects(createCentralBackup(client), error => error.code === 'BACKUP_LIMIT');
});

test('central backup rejects malformed envelopes', () => {
  assert.equal(verifyCentralBackup(null), false);
  assert.equal(verifyCentralBackup({ format: FORMAT, version: VERSION }), false);
});
