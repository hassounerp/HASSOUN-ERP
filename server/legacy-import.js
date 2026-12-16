'use strict';

const crypto = require('node:crypto');

// Fixed namespace for this ERP's one-way legacy ID mapping (UUIDv5-style).
const NAMESPACE = Buffer.from('8c20d4f8a2b14e8a9f31d7a1c6b0e255', 'hex');

function legacyUuid(collection, legacyId) {
  if (typeof collection !== 'string' || !collection || typeof legacyId !== 'string' || !legacyId) {
    throw new TypeError('collection and legacyId are required');
  }
  const digest = crypto.createHash('sha1')
    .update(NAMESPACE)
    .update(Buffer.from(collection + '\0' + legacyId, 'utf8'))
    .digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return hex.slice(0,8) + '-' + hex.slice(8,12) + '-' + hex.slice(12,16) + '-' + hex.slice(16,20) + '-' + hex.slice(20);
}

function buildLegacyBatches(data, snapshotId, batchSize = 250, maxBatchBytes = 700 * 1024) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('backup data must be an object');
  if (typeof snapshotId !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(snapshotId)) throw new TypeError('snapshotId must be a stable safe identifier');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 250) throw new TypeError('batchSize must be between 1 and 250');
  if (!Number.isInteger(maxBatchBytes) || maxBatchBytes < 1024 || maxBatchBytes > 700 * 1024) throw new TypeError('maxBatchBytes must be between 1KB and 700KB');
  const { allowedCollection } = require('./policy');
  const records = [], skippedCollections = [], skippedKeys = [];
  const counts = {};
  for (const collection of Object.keys(data).sort()) {
    const rows = data[collection];
    if (!Array.isArray(rows)) {
      skippedKeys.push({ key: collection, reason: 'not_a_record_array' });
      continue;
    }
    if (!allowedCollection(collection)) {
      if (rows.length) skippedCollections.push({ collection, count: rows.length, reason: 'collection_not_allowed' });
      continue;
    }
    counts[collection] = rows.length;
    rows.forEach((record, index) => {
      if (!record || typeof record !== 'object' || Array.isArray(record)) {
        throw new TypeError('invalid record at ' + collection + '[' + index + ']');
      }
      const item = { collection, legacyId: snapshotId + ':' + collection + ':' + index, data: record };
      const bytes = Buffer.byteLength(JSON.stringify(item), 'utf8');
      if (bytes > 64 * 1024) throw new RangeError('record exceeds 64KB at ' + collection + '[' + index + ']');
      records.push({ item, bytes });
    });
  }
  const batches = [];
  let current = [], currentBytes = 20;
  for (const entry of records) {
    if (current.length && (current.length >= batchSize || currentBytes + entry.bytes + 2 > maxBatchBytes)) {
      batches.push(current);
      current = [];
      currentBytes = 20;
    }
    if (currentBytes + entry.bytes + 2 > maxBatchBytes) throw new RangeError('record cannot fit in an import batch');
    current.push(entry.item);
    currentBytes += entry.bytes + 2;
  }
  if (current.length) batches.push(current);
  return { batches, counts, skippedCollections, skippedKeys, total: records.length, snapshotId, maxBatchBytes };
}
function verifyLegacyBatches(manifest, batches, maxBatchBytes = 700 * 1024) {
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(batches)) throw new TypeError('manifest and batches are required');
  if (typeof manifest.snapshotId !== 'string' || !Number.isInteger(manifest.totalRecords) || !Number.isInteger(manifest.batchCount)) throw new TypeError('invalid import manifest');
  if (batches.length !== manifest.batchCount) throw new Error('batch_count_mismatch');
  const { allowedCollection } = require('./policy');
  const seen = new Set(), counts = {};
  const expected = manifest.countsByCollection || {};
  for (const [key, value] of Object.entries(expected)) {
    if (!Number.isInteger(value) || value < 0) throw new Error('invalid_manifest_collection_count');
    if (value === 0) counts[key] = 0;
  }
  let total = 0;
  for (const batch of batches) {
    if (!Array.isArray(batch) || batch.length < 1 || batch.length > 250) throw new Error('invalid_batch_records');
    if (Buffer.byteLength(JSON.stringify({ records: batch }), 'utf8') > maxBatchBytes) throw new Error('batch_exceeds_size_limit');
    for (const item of batch) {
      if (!item || !allowedCollection(item.collection) || typeof item.legacyId !== 'string' ||
          !item.legacyId.startsWith(manifest.snapshotId + ':' + item.collection + ':') ||
          !item.data || typeof item.data !== 'object' || Array.isArray(item.data)) throw new Error('invalid_import_record');
      if (Buffer.byteLength(JSON.stringify(item.data), 'utf8') > 64 * 1024) throw new Error('record_exceeds_size_limit');
      const key = item.collection + '\\0' + item.legacyId;
      if (seen.has(key)) throw new Error('duplicate_legacy_key');
      seen.add(key);
      counts[item.collection] = (counts[item.collection] || 0) + 1;
      total++;
    }
  }
  if (total !== manifest.totalRecords) throw new Error('manifest_total_mismatch');
  if (JSON.stringify(Object.fromEntries(Object.entries(counts).sort())) !== JSON.stringify(Object.fromEntries(Object.entries(expected).sort()))) {
    throw new Error('manifest_collection_counts_mismatch');
  }
  return { ok: true, totalRecords: total, batchCount: batches.length, countsByCollection: counts };
}

module.exports = { legacyUuid, buildLegacyBatches, verifyLegacyBatches };
