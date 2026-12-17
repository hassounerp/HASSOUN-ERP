'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const server = fs.readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');

test('central backup is restricted to authenticated administrators', () => {
  assert.ok(server.includes("app.get('/api/v1/backup/full', currentSession"));
  assert.ok(server.includes("if (req.user.role !== 'admin') return fail(res, 403, 'forbidden')"));
});

test('central backup uses a consistent read-only database snapshot', () => {
  assert.ok(server.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));
  assert.ok(server.includes("format: 'hassoun-central-business-backup'"));
  assert.ok(server.includes('formatVersion: 1'));
  assert.ok(server.includes('databaseSnapshot: true'));
});

test('central backup includes business, accounting, audit, settings and migration data', () => {
  for (const field of ['records: records.rows', 'accounts: accounts.rows', 'accountingPeriods: periods.rows',
    'journals: journals.rows', 'journalLines: lines.rows', 'audit: audit.rows',
    'companySettings: settings.rows[0] || null', 'appliedMigrations: migrations.rows']) {
    assert.ok(server.includes(field), 'missing backup field: ' + field);
  }
});

test('central backup excludes credentials and enforces a bounded export size', () => {
  assert.ok(server.includes("['password hashes and salts', 'active login sessions']"));
  assert.ok(server.includes('Buffer.byteLength(body, \'utf8\') > 4 * 1024 * 1024'));
  assert.ok(server.includes("'backup_too_large_use_database_provider_backup'"));
  assert.ok(server.includes("res.set('Cache-Control', 'no-store, private')"));
});

test('admin backup UI downloads the central snapshot when server mode is active', () => {
  assert.ok(html.includes("'/api/v1/backup/full'"));
});
