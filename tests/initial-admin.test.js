'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateBootstrapInput, createInitialAdmin } = require('../server/initial-admin');

test('accepts a valid first administrator identity and strong password', () => {
  assert.deepEqual(validateBootstrapInput('hassoun.owner', 'a-strong-password-2026'), { ok: true, username: 'hassoun.owner' });
});
test('rejects short, malformed, and oversized bootstrap credentials', () => {
  assert.equal(validateBootstrapInput('ab', 'a-strong-password-2026').error, 'invalid_username');
  assert.equal(validateBootstrapInput('owner', 'short').error, 'password_must_be_16_chars');
  assert.equal(validateBootstrapInput('owner', 'x'.repeat(201)).error, 'password_must_be_16_chars');
  assert.equal(validateBootstrapInput(' owner ', 'a-strong-password-2026').username, 'owner');
});

function fakePool(initialUsers = 0) {
  const state = { users: initialUsers, audits: [], statements: [] };
  return {
    state,
    async connect() {
      return {
        async query(sql, params) {
          state.statements.push(sql.trim().split(/\\s+/).slice(0, 3).join(' '));
          if (sql === 'SELECT count(*)::int AS n FROM hs_users') return { rows: [{ n: state.users }] };
          if (sql.includes('INSERT INTO hs_users')) {
            state.users++;
            return { rows: [{ id: 'admin-id', username: params[0] }] };
          }
          if (sql.includes('INSERT INTO hs_audit')) { state.audits.push(params); return { rows: [] }; }
          return { rows: [] };
        },
        release() { state.released = true; }
      };
    }
  };
}

test('creates the first administrator in one transaction and records an audit event', async () => {
  const pool = fakePool();
  const admin = await createInitialAdmin(pool, 'owner', 'this-is-a-long-secure-password');
  assert.deepEqual(admin, { id: 'admin-id', username: 'owner' });
  assert.equal(pool.state.users, 1);
  assert.equal(pool.state.audits.length, 1);
  assert.ok(pool.state.statements.includes('COMMIT'));
  assert.equal(pool.state.released, true);
});

test('refuses to bootstrap when any account already exists', async () => {
  const pool = fakePool(1);
  await assert.rejects(createInitialAdmin(pool, 'owner', 'this-is-a-long-secure-password'), e => e.code === 'ADMIN_ALREADY_EXISTS');
  assert.equal(pool.state.users, 1);
  assert.equal(pool.state.released, true);
});
