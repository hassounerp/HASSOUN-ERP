#!/usr/bin/env node
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const html = fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8');
const m = html.match(/const APP_VERSION='([\d.]+)'/);
assert(m, 'APP_VERSION constant missing in app/index.html');
assert.strictEqual(m[1], pkg.version, 'APP_VERSION (' + m[1] + ') must equal package.json version (' + pkg.version + ')');
for (const f of ['app/assets/mark.png', 'app/assets/wordmark.png', 'app/assets/bg.jpg', 'app/assets/icon-256.png', 'app/assets/logo-full.png', 'app/hassoun-identity.css', 'app/splash.html', 'build/icon.ico', 'build/icon.png'])
  assert(fs.existsSync(path.join(root, f)), 'missing asset: ' + f);
console.log('Version/asset sync test passed: ' + pkg.version);
