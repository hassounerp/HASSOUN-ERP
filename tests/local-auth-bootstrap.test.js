'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');

test('fresh installations do not receive a shared hard-coded administrator credential', () => {
  assert.doesNotMatch(html, /57587737eeb4cee0ee24c3bcb9838fc06fd27ead552926c0c8fd803e02bde71b/);
  assert.match(html, /let users=jget\('hs_users',\[\]\);if\(!Array\.isArray\(users\)\)users=\[\];/);
  assert.match(html, /hasActiveLocalAdmin=users\.some/);
  assert.match(html, /x\.role==='admin'&&x\.on===true/);
  assert.match(html, /if\(!hasActiveLocalAdmin\)/);
  assert.match(html, /Existing user records are preserved/);
});

test('first local administrator must be created explicitly with a strong password', () => {
  assert.match(html, /إعداد أول تشغيل — إنشاء المدير المحلي لهذا الجهاز/);
  assert.match(html, /password\.length<12/);
  assert.match(html, /password!==confirm/);
  assert.match(html, /ليس حساباً سحابياً مشتركاً/);
  assert.ok(html.includes("const lm=t=>document.getElementById('lm').textContent=t;"), 'validation messages must be displayed');
});
