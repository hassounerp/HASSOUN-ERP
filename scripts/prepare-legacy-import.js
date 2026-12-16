'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { buildLegacyBatches } = require('../server/legacy-import');

function main() {
  const source = process.argv[2];
  if (!source) {
    console.error('Usage: node scripts/prepare-legacy-import.js <backup.json> [snapshot-id] [output-dir]');
    process.exitCode = 2;
    return;
  }
  const backupPath = path.resolve(source);
  const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  const data = backup && backup.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected an HASSOUN ERP JSON backup containing a data object');
  const snapshotId = process.argv[3] || String(backup.created || '').replace(/[^A-Za-z0-9_.:-]/g, '-');
  if (!snapshotId) throw new Error('Backup has no created timestamp; pass an explicit stable snapshot-id');
  const safeFolderId = snapshotId.replace(/[^A-Za-z0-9_.-]/g, '-');
  const outputDir = path.resolve(process.argv[4] || path.join(path.dirname(backupPath), 'hassoun-import-' + safeFolderId));
  fs.mkdirSync(outputDir, { recursive: true });
  const result = buildLegacyBatches(data, snapshotId);
  result.batches.forEach((records, index) => {
    const file = path.join(outputDir, 'batch-' + String(index + 1).padStart(3, '0') + '.json');
    fs.writeFileSync(file, JSON.stringify({ records }), { flag: 'wx' });
  });
  const summary = {
    snapshotId: result.snapshotId,
    totalRecords: result.total,
    batchCount: result.batches.length,
    countsByCollection: result.counts,
    skippedCollections: result.skippedCollections,
    skippedKeys: result.skippedKeys,
    maxBatchBytes: result.maxBatchBytes,
    excludedTopLevelSections: ['users', 'audit'].filter(key => Object.prototype.hasOwnProperty.call(backup, key)),
    warning: 'Preparation only: inspect this report and retain the original backup. No network request or database write was made.'
  };
  fs.writeFileSync(path.join(outputDir, 'manifest.json'), JSON.stringify(summary, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ outputDir, ...summary }, null, 2));
}
try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
