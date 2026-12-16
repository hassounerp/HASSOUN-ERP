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

function buildLegacyBatches(data, snapshotId, batchSize = 250) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('backup data must be an object');
  if (typeof snapshotId !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(snapshotId)) throw new TypeError('snapshotId must be a stable safe identifier');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 250) throw new TypeError('batchSize must be between 1 and 250');
  const { allowedCollection } = require('./policy');
  const records = [], skippedCollections = [];
  const counts = {};
  for (const collection of Object.keys(data).sort()) {
    const rows = data[collection];
    if (!allowedCollection(collection) || !Array.isArray(rows)) {
      if (Array.isArray(rows) && rows.length) skippedCollections.push({ collection, count: rows.length });
      continue;
    }
    counts[collection] = rows.length;
    rows.forEach((record, index) => {
      if (!record || typeof record !== 'object' || Array.isArray(record)) {
        throw new TypeError('invalid record at ' + collection + '[' + index + ']');
      }
      records.push({ collection, legacyId: snapshotId + ':' + collection + ':' + index, data: record });
    });
  }
  const batches = [];
  for (let i = 0; i < records.length; i += batchSize) batches.push(records.slice(i, i + batchSize));
  return { batches, counts, skippedCollections, total: records.length, snapshotId };
}

module.exports = { legacyUuid, buildLegacyBatches };
