'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { COLLECTIONS } = require('../server/policy');
const { SHOP_COLLECTIONS } = require('../server/shop');

function migrationHelper() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  const setMatch = html.match(/const LEGACY_COLLECTIONS=new Set\((\[[^;]+\])\);/);
  assert.ok(setMatch, 'renderer migration allowlist must exist');
  const bytesMatch = html.match(/function legacyUtf8Bytes\(value\)\{[^\n]+\}/);
  assert.ok(bytesMatch, 'renderer UTF-8 byte counter must exist');
  const functionMatch = html.match(/function buildLegacyImportBatches\(data,snapshotId\)\{([\s\S]*?)\n\}\n(?:document\.addEventListener|function legacyMigrationStatus)/);
  assert.ok(functionMatch, 'renderer migration batch builder must exist');
  const source = 'const LEGACY_COLLECTIONS = new Set(' + setMatch[1] + ');\n' + bytesMatch[0] + '\n' +
    'function buildLegacyImportBatches(data,snapshotId){' + functionMatch[1] + '}\n' +
    'globalThis.buildLegacyImportBatches = buildLegacyImportBatches;';
  const context = { TextEncoder };
  vm.runInNewContext(source, context);
  return { build: context.buildLegacyImportBatches, allowlist: vm.runInNewContext(setMatch[1]) };
}

test('renderer migration allowlist exactly matches server policy', () => {
  const { allowlist } = migrationHelper();
  // Shop documents are created only by the server's own routes, never imported.
  assert.deepEqual([...allowlist].sort(), [...COLLECTIONS].filter(c => !SHOP_COLLECTIONS.includes(c)).sort());
});

test('legacy snapshot batches preserve deterministic source indexes and split at 250 records', () => {
  const { build } = migrationHelper();
  const rows = Array.from({ length: 251 }, (_, id) => ({ id }));
  const result = build({ clients: rows }, 'snapshot-2026-01');
  assert.equal(result.total, 251);
  assert.equal(result.batches.length, 2);
  assert.equal(result.batches[0].length, 250);
  assert.equal(result.batches[1].length, 1);
  assert.equal(result.batches[0][0].legacyId, 'snapshot-2026-01:clients:0');
  assert.equal(result.batches[1][0].legacyId, 'snapshot-2026-01:clients:250');
});

test('legacy snapshot batches skip unknown collections and non-array metadata', () => {
  const { build } = migrationHelper();
  const result = build({ clients: [{ id: 1 }], privateStuff: [{ secret: true }], settings: { theme: 'dark' } }, 'snapshot-1');
  assert.equal(result.total, 1);
  assert.deepEqual(Array.from(result.skippedCollections, x => x.collection), ['privateStuff']);
  assert.deepEqual(Array.from(result.skippedKeys), ['settings']);
});

test('legacy snapshot batch builder rejects malformed snapshots and oversized records', () => {
  const { build } = migrationHelper();
  assert.throws(() => build([], 'snapshot-1'), /بيانات النسخة/);
  assert.throws(() => build({ clients: [{ value: 'x'.repeat(65536) }] }, 'snapshot-1'), /64KB/);
  assert.throws(() => build({ clients: [] }, 'bad snapshot id'), /معرّفها غير صالح/);
});

test('legacy snapshot batch payloads remain under the server 700KB request limit', () => {
  const { build } = migrationHelper();
  const rows = Array.from({ length: 20 }, (_, id) => ({ id, value: 'معلومة'.repeat(5000) }));
  const result = build({ clients: rows }, 'snapshot-size');
  for (const batch of result.batches) {
    assert.ok(Buffer.byteLength(JSON.stringify({ records: batch }), 'utf8') <= 700 * 1024);
    assert.ok(batch.length <= 250);
  }
});

test('central authenticated sessions use the server-backed record sync layer', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /v11\.2\.3: prevent unsynchronized writes from central-login sessions/);
  assert.match(html, /centralSyncClient\.create\(current\.id,record\)/);
  assert.match(html, /centralSyncClient\.update\(current\.id,old\._syncId,record\)/);
  assert.match(html, /centralSyncClient\.remove\(id,row\._syncId\)/);
});


test('central sessions never display device-local records as company records', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  assert.match(html, /const db=\(\)=>\{if\(typeof AUTH_MODE!=='undefined'&&AUTH_MODE==='server'\)return centralSnapshot\|\|\{\};/);
});
