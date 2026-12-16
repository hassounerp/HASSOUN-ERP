'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const handlers = new Map();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hassoun-store-test-'));
const electron = {
  app: {
    requestSingleInstanceLock: () => true,
    quit: () => {},
    getPath: () => temp,
    whenReady: () => ({ then: () => {} }),
    on: () => {}
  },
  BrowserWindow: function () {},
  Menu: { buildFromTemplate: x => x, setApplicationMenu: () => {} },
  ipcMain: { on: (name, fn) => handlers.set(name, fn), handle: () => {} },
  shell: { openPath: () => Promise.resolve('') },
  dialog: { showMessageBox: () => {} },
  safeStorage: { isEncryptionAvailable: () => false }
};
const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const sandbox = { require: name => name === 'electron' ? electron : require(name.startsWith('.') ? path.join(__dirname, '..', name) : name), __dirname: path.join(__dirname, '..'), console, process, Buffer, setTimeout, clearTimeout };
vm.runInNewContext(source, sandbox, { filename: 'main.js' });
const save = handlers.get('hs-store-save-sync');
const load = handlers.get('hs-store-load-sync');
assert(save && load, 'store IPC handlers must be registered');
let event = {};
assert.strictEqual(save(event, JSON.stringify({ db: '{"projects":[]}', users: '[]' })), undefined);
assert.strictEqual(event.returnValue, true, 'valid snapshot should save');
event = {};
load(event);
assert.deepStrictEqual(JSON.parse(event.returnValue), { db: '{"projects":[]}', users: '[]' });
event = {};
save(event, '{broken json');
assert.strictEqual(event.returnValue, false, 'invalid JSON must be rejected');
const store = path.join(temp, 'data', 'hassoun-store.json');
const envelope = JSON.parse(fs.readFileSync(store, 'utf8'));
envelope.payload += 'tampered';
fs.writeFileSync(store, JSON.stringify(envelope));
event = {};
load(event);
assert.strictEqual(event.returnValue, null, 'tampered snapshot must not be restored');
fs.rmSync(temp, { recursive: true, force: true });
console.log('Local store tests passed: save, load, invalid payload rejection, checksum validation.');
