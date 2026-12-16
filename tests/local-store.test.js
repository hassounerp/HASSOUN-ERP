'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

(async () => {
  const handlers = new Map();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hassoun-store-test-'));
  const windows = [];
  let readyPromise = Promise.resolve();

  function MockBrowserWindow() {
    this.webContents = {
      setWindowOpenHandler: () => {},
      on: () => {}
    };
    windows.push(this);
  }
  MockBrowserWindow.prototype.isDestroyed = () => false;
  MockBrowserWindow.prototype.once = () => {};
  MockBrowserWindow.prototype.loadFile = () => Promise.resolve();
  MockBrowserWindow.prototype.maximize = () => {};
  MockBrowserWindow.prototype.show = () => {};
  MockBrowserWindow.prototype.close = () => {};
  MockBrowserWindow.prototype.focus = () => {};
  MockBrowserWindow.prototype.isMinimized = () => false;
  MockBrowserWindow.prototype.restore = () => {};

  const electron = {
    app: {
      requestSingleInstanceLock: () => true,
      quit: () => {},
      getPath: () => temp,
      getVersion: () => '11.2.0',
      whenReady: () => ({
        then: fn => { readyPromise = Promise.resolve().then(fn); }
      }),
      on: () => {}
    },
    BrowserWindow: MockBrowserWindow,
    Menu: { buildFromTemplate: x => x, setApplicationMenu: () => {} },
    ipcMain: {
      on: (name, fn) => handlers.set(name, fn),
      handle: (name, fn) => handlers.set(name, fn)
    },
    shell: { openPath: () => Promise.resolve('') },
    dialog: { showMessageBox: () => {} },
    safeStorage: { isEncryptionAvailable: () => false },
    session: { defaultSession: { setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {} } }
  };
  const root = path.join(__dirname, '..');
  const source = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const sandbox = {
    require: name => name === 'electron' ? electron : require(name.startsWith('.') ? path.join(root, name) : name),
    __dirname: root, console, process, Buffer,
    setTimeout: () => 0, clearTimeout: () => {}
  };

  try {
    vm.runInNewContext(source, sandbox, { filename: 'main.js' });
    await readyPromise;
    const save = handlers.get('hs-store-save-sync');
    const load = handlers.get('hs-store-load-sync');
    assert(save && load, 'store IPC handlers must be registered');
    assert(windows.length >= 2, 'splash and trusted application windows should be created');

    const trustedEvent = () => ({
      sender: windows[windows.length - 1].webContents,
      senderFrame: { url: pathToFileURL(path.join(root, 'app', 'index.html')).href }
    });

    let event = trustedEvent();
    save(event, JSON.stringify({ db: '{"projects":[]}', users: '[]' }));
    assert.strictEqual(event.returnValue, true, 'valid snapshot should save from the trusted renderer');

    event = trustedEvent();
    load(event);
    assert.deepStrictEqual(JSON.parse(event.returnValue), { db: '{"projects":[]}', users: '[]' });

    event = trustedEvent();
    save(event, '{broken json');
    assert.strictEqual(event.returnValue, false, 'invalid JSON must be rejected');

    event = trustedEvent();
    event.sender = {};
    save(event, JSON.stringify({ db: '{}', users: '[]' }));
    assert.strictEqual(event.returnValue, false, 'untrusted IPC sender must be rejected');

    const store = path.join(temp, 'data', 'hassoun-store.json');
    const envelope = JSON.parse(fs.readFileSync(store, 'utf8'));
    envelope.payload += 'tampered';
    fs.writeFileSync(store, JSON.stringify(envelope));
    event = trustedEvent();
    load(event);
    assert.strictEqual(event.returnValue, null, 'tampered snapshot must not be restored');

    console.log('Local store tests passed: trusted save/load, invalid payload rejection, sender validation, checksum validation.');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
