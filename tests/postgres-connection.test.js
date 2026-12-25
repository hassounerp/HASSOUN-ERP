'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeDatabaseUrl } = require('../server/postgres-connection');

test('normalizes legacy PostgreSQL SSL aliases to explicit certificate and hostname verification', () => {
  for (const mode of ['prefer', 'require', 'verify-ca']) {
    const result = new URL(normalizeDatabaseUrl(`postgresql://user:pass@db.example.com/erp?sslmode=${mode}&application_name=hassoun`));
    assert.equal(result.searchParams.get('sslmode'), 'verify-full');
    assert.equal(result.searchParams.get('application_name'), 'hassoun');
  }
});

test('preserves explicit SSL verification modes and unrelated connection options', () => {
  const input = 'postgres://user:pass@db.example.com/erp?sslmode=verify-full&channel_binding=require';
  assert.equal(normalizeDatabaseUrl(input), new URL(input).toString());
  assert.equal(new URL(normalizeDatabaseUrl('postgres://u:p@db/erp?sslmode=disable')).searchParams.get('sslmode'), 'disable');
});

test('rejects missing, malformed, and non-PostgreSQL database URLs', () => {
  assert.throws(() => normalizeDatabaseUrl(''), /DATABASE_URL is required/);
  assert.throws(() => normalizeDatabaseUrl('not a url'), /valid PostgreSQL URL/);
  assert.throws(() => normalizeDatabaseUrl('https://example.com/db'), /postgres or postgresql protocol/);
});
