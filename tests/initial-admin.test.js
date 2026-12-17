'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateBootstrapInput } = require('../server/initial-admin');

test('accepts a valid first administrator identity and strong password', () => {
  assert.deepEqual(validateBootstrapInput('hassoun.owner', 'a-strong-password-2026'), { ok: true, username: 'hassoun.owner' });
});
test('rejects short, malformed, and oversized bootstrap credentials', () => {
  assert.equal(validateBootstrapInput('ab', 'a-strong-password-2026').error, 'invalid_username');
  assert.equal(validateBootstrapInput('owner', 'short').error, 'password_must_be_16_chars');
  assert.equal(validateBootstrapInput('owner', 'x'.repeat(201)).error, 'password_must_be_16_chars');
  assert.equal(validateBootstrapInput(' owner ', 'a-strong-password-2026').username, 'owner');
});
