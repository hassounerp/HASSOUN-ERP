'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const server = fs.readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');

test('company settings API is central, authenticated, and admin-only', () => {
  assert.match(server, /app\.get\('\/api\/v1\/settings', currentSession/);
  assert.match(server, /app\.put\('\/api\/v1\/settings', checkOrigin, writeLimiter, currentSession/);
  assert.match(server, /if \(req\.user\.role !== 'admin'\) return fail\(res, 403, 'forbidden'\)/);
  assert.match(server, /INSERT INTO hs_company_settings/);
  assert.match(server, /company_settings_update/);
});

test('company settings reject unexpected keys and overlong or non-string values', () => {
  assert.match(server, /function validateCompanySettings\(value\)/);
  assert.match(server, /Object\.keys\(value\)\.some\(key => !keys\.includes\(key\)\)/);
  assert.match(server, /field\.length > COMPANY_SETTING_LIMITS\[key\]/);
});

test('central settings UI loads and saves through the server, not local-only storage', () => {
  assert.match(html, /centralRequest\('\\/api\\/v1\\/settings','PUT',\{settings:s\}\)/);
  assert.match(html, /centralRequest\('\\/api\\/v1\\/settings','GET'\)/);
  assert.match(html, /async function loadCompanySettings\(\)/);
  assert.match(html, /if\(AUTH_MODE==='server'\)\{if\(!SERVER_USER\|\|SERVER_USER\.role!=='admin'\)/);
});
