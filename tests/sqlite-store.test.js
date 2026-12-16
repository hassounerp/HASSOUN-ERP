#!/usr/bin/env node
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { createStore, nodeSqliteAdapter, sqlJsAdapter } = require('../sqlstore');

async function adapters() {
  const list = [];
  try { list.push(['node:sqlite', nodeSqliteAdapter()]); } catch (_) {}
  try { list.push(['sql.js', await sqlJsAdapter()]); } catch (_) {}
  return list;
}
const P = n => JSON.stringify({ db: JSON.stringify({ v: n }), users: '[]' });

async function run(name, adapter) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsq-'));
  const s = createStore(dir, adapter, { keep: 3 });
  s.open();
  assert.strictEqual(s.count(), 0); assert.strictEqual(s.load(), null);
  assert.strictEqual(s.save('not json'), false, name + ': invalid JSON rejected');
  assert.strictEqual(s.save(P(1)), true); assert.strictEqual(s.load(), P(1));
  assert.strictEqual(s.save(P(1)), true); assert.strictEqual(s.count(), 1, name + ': identical snapshot deduplicated');
  [2, 3, 4, 5].forEach(n => s.save(P(n)));
  assert.strictEqual(s.count(), 3, name + ': pruned to keep=3'); assert.strictEqual(s.load(), P(5));
  // tamper newest row -> load falls back to the previous valid snapshot
  s._db().run('UPDATE snapshots SET payload=? WHERE id=(SELECT MAX(id) FROM snapshots)', [P(999)]); s._db().flush();
  assert.strictEqual(s.load(), P(4), name + ': tampered row skipped, previous valid returned');
  assert.strictEqual(s.status().latestValid, true);
  s.close();
  // persistence across reopen
  const s2 = createStore(dir, adapter, { keep: 3 }); s2.open();
  assert.strictEqual(s2.load(), P(4), name + ': data persists after reopen'); assert.strictEqual(s2.status().integrity, 'ok');
  s2.close(); fs.rmSync(dir, { recursive: true });
  // migration is idempotent and never overwrites
  const d3 = fs.mkdtempSync(path.join(os.tmpdir(), 'hsq-')); const m = createStore(d3, adapter); m.open();
  assert.strictEqual(m.migrateFromJson(P(7)), 'migrated'); assert.strictEqual(m.migrateFromJson(P(8)), 'skipped-existing');
  assert.strictEqual(m.load(), P(7)); m.close(); fs.rmSync(d3, { recursive: true });
  console.log('  [' + name + '] OK');
}

(async () => {
  const list = await adapters();
  if (!list.length) { console.log('SQLite tests SKIPPED: no engine available (run `npm install` to get sql.js, or use Node 22+).'); return; }
  for (const [n, a] of list) await run(n, a);
  console.log('SQLite store tests passed on: ' + list.map(x => x[0]).join(', '));
})().catch(e => { console.error(e); process.exit(1); });
