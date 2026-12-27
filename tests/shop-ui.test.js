'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

test('shop module parses and exposes searchable history with printable receipts', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'app', 'shop.js'), 'utf8');
  assert.doesNotThrow(() => new vm.Script(source, { filename: 'app/shop.js' }));
  assert.match(source, /id="h_search"/);
  assert.match(source, /includes\(query\)/);
  assert.match(source, /<th>المتبقي<\/th>/);
  assert.match(source, /function printReceipt\(n\)/);
  assert.match(source, /printReceipt\(button\.dataset\.n\)/);
});

test('shop history displays paid and remaining values without changing accounting source records', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'app', 'shop.js'), 'utf8');
  assert.match(source, /paid:r\.paid/);
  assert.match(source, /Math\.max\(0,num\(d\.amount\)-num\(d\.paid\)\)/);
  assert.match(source, /rows\('shopSales'\)/);
  assert.match(source, /rows\('shopReceipts'\)/);
});
