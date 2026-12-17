'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');

test('new installations default to the shared central company login', () => {
  assert.match(html, /let SERVER_USER=null;let AUTH_MODE='server';let SES=localStorage\.getItem\('hs_server_username'\)\|\|null/);
  assert.match(html, /async function enterServer\(user\)/);
  assert.match(html, /showLogin=async function\(msg\)/);
  assert.match(html, /دخول إلى حساب الشركة المركزي/);
  assert.doesNotMatch(html, /mkUser\('hassan','[^']+','admin'\)/);
  assert.doesNotMatch(html, /521363/);
});

test('local browser users cannot be mistaken for a central session', () => {
  assert.match(html, /const me=\(\)=>SERVER_USER\|\|\(AUTH_MODE==='server'\?null:users\.find/);
  assert.match(html, /AUTH_MODE='server';sessionStorage\.removeItem\('hs_ses'\);showLogin\(msg\)/);
});

test('only the administrator can grant employee-account creation permission', () => {
  assert.match(html, /function grantUserCreation\(i\)\{if\(!me\(\)\|\|me\(\)\.role!=='admin'\)/);
  assert.match(html, /actor\.role==='admin'\?Object\.keys\(ROLES\):\['accountant','storekeeper','hr','viewer'\]/);
  assert.match(html, /nu\.canCreateUsers=false/);
  assert.match(html, /u\.canCreateUsers&&\(act==='r'\|\|act==='w'\)/);
  assert.match(html, /target\.createdBy!==SES/);
});
