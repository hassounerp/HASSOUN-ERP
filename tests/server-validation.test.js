'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validPermissions, isUuid, parseLimit } = require('../server/validation');

test('permission overrides accept only known collections and boolean flags', () => {
  assert.equal(validPermissions({ clients: { r: true, w: true, d: true } }), true);
  assert.equal(validPermissions({ projects: { r: true, w: false } }), true);
  assert.equal(validPermissions({ clients: { w: true } }), false);
  assert.equal(validPermissions({ clients: { r: true, d: true } }), false);
  assert.equal(validPermissions({ clients: { r: 'yes' } }), false);
  assert.equal(validPermissions({ unknown: { r: true } }), false);
  assert.equal(validPermissions({ clients: { r: true, admin: true } }), false);
  assert.equal(validPermissions([]), false);
});

test('UUID validation rejects malformed route identifiers', () => {
  assert.equal(isUuid('8d8a6e52-5e52-4f11-8a51-ef2b12a0d6c1'), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(isUuid(null), false);
});

test('pagination limit is bounded and integer-only', () => {
  assert.equal(parseLimit('25'), 25);
  assert.equal(parseLimit('9999'), 500);
  assert.equal(parseLimit('1.5'), 200);
  assert.equal(parseLimit('-2'), 200);
  assert.equal(parseLimit('nope'), 200);
});
