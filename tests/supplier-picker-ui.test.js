'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('purchase and supplier payment forms expose stable supplier identity selection', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  const picker = html.slice(html.indexOf('/* Stable supplier identity selector for purchases and supplier payments. */'));
  assert.match(picker, /id !== 'purchases' && id !== 'supplierPayments'/);
  assert.match(picker, /select\.name = 'supplierId'/);
  assert.match(picker, /rows\('suppliers'\)\.filter\(s => s && s\._syncId/);
  assert.match(picker, /option\.value = s\._syncId/);
  assert.match(picker, /select\.required = true/);
  assert.match(picker, /supplierName\.value = chosen\.dataset\.name/);
  assert.match(picker, /module\.fields\.push\(\['supplierId'/);
  assert.match(picker, /finally \{ module\.fields\.pop\(\); \}/);
  assert.match(picker, /السجلات القديمة لا تُربط تلقائياً/);
});

test('supplier picker preserves the original central save handler and only wraps relevant forms', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  assert.match(html, /const _supplierSubmit = _supplierForm\.onsubmit/);
  assert.match(html, /return _supplierSubmit\.call\(this, event\)/);
  assert.match(html, /if \(id !== 'purchases' && id !== 'supplierPayments'\) return result/);
});
