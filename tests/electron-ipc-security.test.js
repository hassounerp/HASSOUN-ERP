'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Electron IPC handlers enforce the trusted renderer boundary', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const registrations = source.match(/ipcMain\.(?:handle|on)\(/g) || [];
  const guards = source.match(/trustedRenderer\(e\)/g) || [];
  assert.equal(registrations.length, 10, 'all IPC entry points should be enumerated');
  assert.equal(guards.length, registrations.length, 'every IPC entry point must validate its sender');
  assert.match(source, /event\.sender === win\.webContents/);
  assert.match(source, /event\.senderFrame\.url === expectedUrl/);
});
