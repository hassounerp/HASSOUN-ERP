'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createCentralBackup, verifyCentralBackup, FORMAT, VERSION, MAX_ROWS_PER_TABLE } = require('../server/backup');

test('central backup exports all business tables without user or session tables and verifies integrity', async () => {
  const calls = [];
  const client = { async query(sql) { calls.push(sql); return { rowCount: 0, rows: [] }; } };
  const backup = await createCentralBackup(client, new Date('2026-12-17T10:00:00.000Z'));
  assert.equal(backup.format, FORMAT);
  assert.equal(backup.version, VERSION);
  assert.equal(backup.createdAt, '2026-12-17T10:00:00.000Z');
  assert.deepEqual(Object.keys(backup.tables), ['records','accounts','accountingPeriods','journals','journalLines','legacyRecordMap','audit','companySettings']);
  assert.equal(calls.length, 8);
  assert(calls.every(sql => !/hs_users|hs_sessions|hs_site_photos/.test(sql)));
  assert.equal(verifyCentralBackup(backup), true);
  const changed = structuredClone(backup);
  changed.tables.records.push({ unexpected: 'tampered' });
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

test('central restore rejects backup tables exceeding the row-count limit', () => {
  const tables = Object.fromEntries(['records','accounts','accountingPeriods','journals','journalLines','legacyRecordMap','audit','companySettings'].map(name => [name, []]));
  tables.records = Array.from({ length: MAX_ROWS_PER_TABLE + 1 }, () => ({}));
  const backup = { format: FORMAT, version: VERSION, createdAt: '2026-12-17T10:00:00.000Z', tables };
  const crypto = require('node:crypto');
  backup.integrity = { algorithm: 'sha256', digest: crypto.createHash('sha256').update(JSON.stringify(backup)).digest('hex') };
  assert.equal(verifyCentralBackup(backup), false);
});

test('central backup size ceiling fits within the Netlify buffered payload limit', () => {
  const { MAX_BACKUP_BYTES } = require('../server/backup');
  assert.ok(MAX_BACKUP_BYTES <= 4 * 1024 * 1024);
});
