'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { validateSale } = require('../server/shop');

const base = { date: '2026-12-27', payment: 'نقدي', lines: [{ item: 'أسمنت', qty: '2', price: '10.10' }, { item: 'حديد', qty: 1, price: 0.2 }] };

test('shop sale totals are computed on the server in exact piasters', () => {
  const { ok, sale } = validateSale(Object.assign({}, base, { total: 1, paid: 1 }));
  assert.ok(ok);
  assert.strictEqual(sale.total, 20.4);
  assert.strictEqual(sale.paid, 20.4);
});
test('credit sales need a customer and a down payment below the total', () => {
  assert.strictEqual(validateSale(Object.assign({}, base, { payment: 'آجل', paid: 0 })).error, 'credit_sale_requires_client');
  assert.strictEqual(validateSale(Object.assign({}, base, { payment: 'آجل', client: 'سعيد', paid: 20.4 })).error, 'credit_paid_must_be_less_than_total');
  assert.strictEqual(validateSale(Object.assign({}, base, { payment: 'آجل', client: 'سعيد', paid: 5 })).sale.paid, 5);
});
test('shop sale rejects empty, negative and free-form values', () => {
  for (const lines of [[], [{ item: 'أسمنت', qty: -1, price: 1 }], [{ item: 'أسمنت', qty: 1, price: '' }], [{ item: '', qty: 1, price: 1 }]]) {
    assert.strictEqual(validateSale(Object.assign({}, base, { lines })).ok, false);
  }
  assert.strictEqual(validateSale(Object.assign({}, base, { payment: 'شيك' })).ok, false);
});

