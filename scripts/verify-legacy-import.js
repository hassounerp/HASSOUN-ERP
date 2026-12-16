'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { verifyLegacyBatches } = require('../server/legacy-import');

function main() {
  const directory = process.argv[2];
  if (!directory) {
    console.error('Usage: node scripts/verify-legacy-import.js <prepared-import-directory>');
    process.exitCode = 2;
    return;
  }
  const root = path.resolve(directory);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const files = fs.readdirSync(root).filter(name => /^batch-\d{3}\.json$/.test(name)).sort();
  if (files.length !== manifest.batchCount) throw new Error('batch_file_count_mismatch');
  const batches = files.map(file => {
    const parsed = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
    if (!parsed || !Array.isArray(parsed.records)) throw new Error('invalid_batch_file: ' + file);
    return parsed.records;
  });
  const result = verifyLegacyBatches(manifest, batches, manifest.maxBatchBytes || 700 * 1024);
  console.log(JSON.stringify({ ...result, snapshotId: manifest.snapshotId, skippedCollections: manifest.skippedCollections || [], skippedKeys: manifest.skippedKeys || [], excludedTopLevelSections: manifest.excludedTopLevelSections || [] }, null, 2));
}
try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
