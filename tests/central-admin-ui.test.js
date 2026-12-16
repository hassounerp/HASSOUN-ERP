'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');

test('central administrator can open server-backed user management', () => {
  assert.match(html, /if\(active==='users'\)\{/);
  assert.match(html, /if\(AUTH_MODE==='server'\)centralUsersPage/);
  assert.match(html, /centralRequest\('\/api\/v1\/users','GET'\)/);
  assert.match(html, /centralRequest\('\/api\/v1\/users','POST'/);
  assert.match(html, /centralRequest\('\/api\/v1\/users\/'\+encodeURIComponent\(id\),'PATCH'/);
  assert.match(html, /\/password','POST'/);
  assert.match(html, /\(u\.role==='admin'\|\|u\.can_manage_users===true\)&&act==='r'/);
});

test('local administrator user management remains local-only', () => {
  assert.match(html, /else usersPage\(document\.getElementById\('content'\)\)/);
  assert.match(html, /async function addUser\(\)/);
});
