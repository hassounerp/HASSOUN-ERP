'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { legacyUuid, buildLegacyBatches, verifyLegacyBatches } = require('../server/legacy-import');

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

test('legacy backup preparation batches only known record collections', () => {
  const prepared = buildLegacyBatches({
    clients: [{ name: 'A' }, { name: 'B' }],
    projects: [{ name: 'P' }],
    reports: [{ title: 'computed page' }],
    settings: { company: 'Hassoun' }
  }, 'snapshot-1', 2);
  assert.equal(prepared.total, 3);
  assert.equal(prepared.batches.length, 2);
  assert.equal(prepared.batches[0][0].legacyId, 'snapshot-1:clients:0');
  assert.equal(prepared.batches[0][1].legacyId, 'snapshot-1:clients:1');
  assert.equal(prepared.skippedCollections[0].collection, 'reports');
});
test('legacy backup preparation rejects malformed rows and unsafe snapshot IDs', () => {
  assert.throws(() => buildLegacyBatches({ clients: [null] }, 'snapshot-1'), TypeError);
  assert.throws(() => buildLegacyBatches({ clients: [] }, '../bad'), TypeError);
});

test('legacy batches stay below the HTTP body limit and split on bytes', () => {
  const prepared = buildLegacyBatches({
    clients: Array.from({ length: 8 }, (_, i) => ({ name: 'x'.repeat(5000) + i }))
  }, 'snapshot-bytes', 250, 12000);
  assert.ok(prepared.batches.length > 1);
  for (const batch of prepared.batches) {
    assert.ok(Buffer.byteLength(JSON.stringify({ records: batch }), 'utf8') <= 12000);
  }
});
test('legacy preparation rejects a single record larger than the API limit', () => {
  assert.throws(() => buildLegacyBatches({ clients: [{ note: 'x'.repeat(65 * 1024) }] }, 'snapshot-large'), RangeError);
});

test('prepared batches verify against their manifest', () => {
  const prepared = buildLegacyBatches({ clients: [{ name: 'A' }], projects: [] }, 'snapshot-verify', 250, 12000);
  const manifest = {
    snapshotId: prepared.snapshotId,
    totalRecords: prepared.total,
    batchCount: prepared.batches.length,
    countsByCollection: prepared.counts
  };
  assert.equal(verifyLegacyBatches(manifest, prepared.batches, 12000).ok, true);
});
test('batch verification rejects duplicates and manifest count drift', () => {
  const prepared = buildLegacyBatches({ clients: [{ name: 'A' }] }, 'snapshot-check');
  const manifest = { snapshotId: prepared.snapshotId, totalRecords: 1, batchCount: 1, countsByCollection: prepared.counts };
  assert.throws(() => verifyLegacyBatches(manifest, [[...prepared.batches[0], ...prepared.batches[0]]]), /duplicate_legacy_key/);
  assert.throws(() => verifyLegacyBatches({ ...manifest, totalRecords: 2 }, prepared.batches), /manifest_total_mismatch/);
});
