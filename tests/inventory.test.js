'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateInventoryRecord, quantity } = require('../server/inventory');

test('inventory items reject invalid opening quantities and reorder levels', () => {
  assert.equal(validateInventoryRecord('items', { name: 'Cement', openingQty: 10, min: 5 }).ok, true);
  assert.equal(validateInventoryRecord('items', { name: 'Cement', openingQty: -1, min: 5 }).ok, false);
  assert.equal(validateInventoryRecord('items', { name: 'Cement', openingQty: 1, min: 'NaN' }).ok, false);
});

test('purchases require a valid date, warehouse, item, supplier and positive quantities', () => {
  const row = { date: '2026-12-17', item: 'Cement', supplier: 'Supplier', warehouse: 'Main', qty: 10, price: 50, payment: 'نقدي' };
  assert.equal(validateInventoryRecord('purchases', row).ok, true);
  assert.equal(validateInventoryRecord('purchases', { ...row, qty: 0 }).ok, false);
  assert.equal(validateInventoryRecord('purchases', { ...row, date: '2026-02-30' }).ok, false);
  assert.equal(validateInventoryRecord('purchases', { ...row, warehouse: '' }).ok, false);
});

test('stock movements validate type, quantity and project issue identity', () => {
  const row = { date: '2026-12-17', item: 'Cement', warehouse: 'Main', type: 'صرف لمشروع', project: 'P1', qty: 3 };
  assert.equal(validateInventoryRecord('issues', row).ok, true);
  assert.equal(validateInventoryRecord('issues', { ...row, project: '' }).error, 'stock_issue_project_required');
  assert.equal(validateInventoryRecord('issues', { ...row, qty: -2 }).ok, false);
  assert.equal(validateInventoryRecord('issues', { ...row, type: 'تسوية إضافة' }).ok, true);
});

test('inventory quantities reject non-finite, negative and oversized values', () => {
  assert.equal(quantity('Infinity'), null);
  assert.equal(quantity(-1), null);
  assert.equal(quantity(1e10), null);
  assert.equal(quantity(0, true), 0);
});
