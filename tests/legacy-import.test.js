'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { legacyUuid } = require('../server/legacy-import');

test('legacy IDs are deterministic UUIDs for the same collection and source key', () => {
  const a = legacyUuid('clients', 'snapshot-2026-12:clients:0');
  assert.equal(a, legacyUuid('clients', 'snapshot-2026-12:clients:0'));
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
test('legacy IDs are isolated by collection and source key', () => {
  assert.notEqual(legacyUuid('clients', '0'), legacyUuid('projects', '0'));
  assert.notEqual(legacyUuid('clients', '0'), legacyUuid('clients', '1'));
});
test('legacy ID generator rejects missing identity fields', () => {
  assert.throws(() => legacyUuid('', '1'), TypeError);
  assert.throws(() => legacyUuid('clients', ''), TypeError);
});
