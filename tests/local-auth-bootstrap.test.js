'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');

test('fresh local install bootstraps the requested first administrator once', () => {
  assert.match(html, /users\.length===0/);
  assert.match(html, /mkUser\('hassan','521363','admin'\)/);
  assert.match(html, /first\.mustChangePassword=true/);
  assert.match(html, /if\(u\.mustChangePassword\)/);
  assert.match(html, /كلمة المرور المؤقتة/);
  assert.match(html, /np\.length<12/);
});

test('existing local users cannot create a replacement administrator during login', () => {
  assert.match(html, /if\(!hasActiveLocalAdmin&&users\.length>0\)/);
  assert.match(html, /لا يوجد مدير نشط لهذا الجهاز/);
  assert.match(html, /Existing user records are preserved/);
});

test('only the administrator can grant employee-account creation permission', () => {
  assert.match(html, /function grantUserCreation\(i\)\{if\(!me\(\)\|\|me\(\)\.role!=='admin'\)/);
  assert.match(html, /actor\.role==='admin'\?Object\.keys\(ROLES\):\['accountant','storekeeper','hr','viewer'\]/);
  assert.match(html, /nu\.canCreateUsers=false/);
  assert.match(html, /u\.canCreateUsers&&\(act==='r'\|\|act==='w'\)/);
  assert.match(html, /target\.createdBy!==SES/);
});
