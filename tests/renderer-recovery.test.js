'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
const restoreLine = html.split('\n').find(line => line.startsWith('function restoreLocalState()'));
assert.ok(restoreLine, 'renderer recovery function must exist');

function runRecovery(currentValue, snapshot) {
  const values = new Map();
  if (currentValue !== undefined) values.set('alikhlas_web_db', currentValue);
  let reads = 0;
  const bridge = { loadSync: () => { reads++; return snapshot; } };
  const localStorage = {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value))
  };
  const sandbox = { window: { hsFS: bridge }, hsFS: bridge, localStorage, console: { error() {} } };
  vm.runInNewContext(restoreLine + '\nrestoreLocalState();', sandbox);
  return { values, reads };
}

test('corrupt localStorage is recovered from the last durable snapshot', () => {
  const snapshot = JSON.stringify({ db: JSON.stringify({ projects: [{ id: 'p1' }] }), users: '[]', audit: '[]' });
  const result = runRecovery('{broken-json', snapshot);
  assert.deepEqual(JSON.parse(result.values.get('alikhlas_web_db')), { projects: [{ id: 'p1' }] });
  assert.equal(result.values.get('hs_users'), '[]');
  assert.equal(result.reads, 1);
});

test('valid local data is never overwritten by an older snapshot', () => {
  const current = JSON.stringify({ projects: [{ id: 'new' }] });
  const result = runRecovery(current, JSON.stringify({ db: JSON.stringify({ projects: [{ id: 'old' }] }) }));
  assert.deepEqual(JSON.parse(result.values.get('alikhlas_web_db')), { projects: [{ id: 'new' }] });
  assert.equal(result.reads, 0);
});

test('malformed snapshot payload is not installed into localStorage', () => {
  const result = runRecovery('{broken-json', JSON.stringify({ db: '[]', users: '[]' }));
  assert.equal(result.values.get('alikhlas_web_db'), '{broken-json');
  assert.equal(result.reads, 1);
});
