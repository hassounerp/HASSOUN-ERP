'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { configure } = require('../scripts/configure-android');
const base = require('../capacitor.config.json');

test('the APK is pointed only at a plain https server origin', () => {
  assert.equal(configure(base, 'https://erp.example.com/').server.url, 'https://erp.example.com');
  assert.equal(configure(base, 'https://erp.example.com').server.errorPath, 'offline.html');
  for (const bad of ['', 'http://erp.example.com', 'https://user:pass@erp.example.com', 'https://erp.example.com/path', 'erp.example.com']) {
    assert.throws(() => configure(base, bad), /HS_SERVER_URL/);
  }
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'app', 'offline.html')));
});
