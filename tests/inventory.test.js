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

test('inventory quantities reject booleans, arrays and whitespace coercion', () => {
  assert.equal(quantity(true, true), null);
  assert.equal(quantity(false, true), null);
  assert.equal(quantity([], true), null);
  assert.equal(quantity([2]), null);
  assert.equal(quantity('   ', true), null);
  assert.equal(quantity('1.25'), 1.25);
  assert.equal(quantity('.5'), 0.5);
});

test('stock issues lock their item and warehouse and reject insufficient stock', async () => {
  const calls = [];
  const client = { query: async (sql, args) => {
    calls.push({ sql, args });
    if (sql.includes('SELECT COALESCE(SUM(')) return { rows: [{ available: '4' }] };
    return { rows: [] };
  } };
  const { lockAndCheckMovement } = require('../server/inventory');
  const result = await lockAndCheckMovement(client, {
    collection: 'issues',
    data: { item: 'Cement', warehouse: 'Main', type: 'صرف لمشروع', qty: 5 },
    id: null,
    oldData: null
  });
  assert.deepEqual(result, { ok: false, status: 409, error: 'insufficient_stock', available: 4 });
  assert.equal(calls.filter(x => x.sql.includes('pg_advisory_xact_lock')).length, 1);
  assert.deepEqual(calls[0].args, ['Cement\\u0000Main']);
});

test('stock issue updates exclude their previous movement from available balance', async () => {
  let balanceArgs;
  const client = { query: async (sql, args) => {
    if (sql.includes('SELECT COALESCE(SUM(')) { balanceArgs = args; return { rows: [{ available: '8' }] }; }
    return { rows: [] };
  } };
  const { lockAndCheckMovement } = require('../server/inventory');
  const id = '11111111-1111-4111-8111-111111111111';
  const result = await lockAndCheckMovement(client, {
    collection: 'issues',
    data: { item: 'Cement', warehouse: 'Main', type: 'صرف لمشروع', qty: 6 },
    id,
    oldData: { item: 'Sand', warehouse: 'Yard', type: 'صرف لمشروع', qty: 2 }
  });
  assert.equal(result.ok, true);
  assert.equal(balanceArgs[2], id);
});

test('deleting a purchase is rejected when it would make stock negative', async () => {
  const { lockAndCheckDelete } = require('../server/inventory');
  const client = { query: async sql => sql.includes('SELECT COALESCE(SUM(') ? { rows: [{ available: '3' }] } : { rows: [] } };
  const result = await lockAndCheckDelete(client, {
    collection: 'purchases',
    data: { item: 'Cement', warehouse: 'Main', qty: 5 }
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'stock_delete_would_overdraw');
});

test('deleting a return is rejected when it would make stock negative', async () => {
  const { lockAndCheckDelete } = require('../server/inventory');
  const client = { query: async sql => sql.includes('SELECT COALESCE(SUM(') ? { rows: [{ available: '2' }] } : { rows: [] } };
  const result = await lockAndCheckDelete(client, {
    collection: 'issues',
    data: { item: 'Cement', warehouse: 'Main', qty: 4, type: 'مرتجع' }
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'stock_delete_would_overdraw');
});

test('reducing an item opening balance cannot overdraw existing stock movements', async () => {
  const { lockAndCheckItemChange } = require('../server/inventory');
  const client = { query: async sql => sql.includes('SELECT COALESCE(SUM(') ? { rows: [{ available: '-2' }] } : { rows: [] } };
  const result = await lockAndCheckItemChange(client, {
    id: '11111111-1111-4111-8111-111111111111',
    oldData: { name: 'Cement', warehouse: 'Main', openingQty: 10 },
    data: { name: 'Cement', warehouse: 'Main', openingQty: 1 }
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'opening_stock_change_would_overdraw');
});

test('inventory item identity cannot be renamed while active movements reference it', async () => {
  const { lockAndCheckItemChange } = require('../server/inventory');
  const client = { query: async sql => sql.includes('SELECT 1 FROM hs_records')
    ? { rowCount: 1, rows: [{}] }
    : { rows: [{ available: '5' }] } };
  const result = await lockAndCheckItemChange(client, {
    id: '11111111-1111-4111-8111-111111111111',
    oldData: { name: 'Cement', warehouse: 'Main', openingQty: 5 },
    data: { name: 'Cement New', warehouse: 'Main', openingQty: 5 }
  });
  assert.deepEqual(result, { ok: false, status: 409, error: 'item_identity_has_stock_movements' });
});

test('legacy movements with blank warehouse still protect item identity', async () => {
  const { lockAndCheckItemChange } = require('../server/inventory');
  let movementSql = '';
  const client = { query: async sql => {
    if (sql.includes('SELECT 1 FROM hs_records')) {
      movementSql = sql;
      return { rowCount: 1, rows: [{}] };
    }
    return { rows: [{ available: '5' }] };
  } };
  const result = await lockAndCheckItemChange(client, {
    id: '11111111-1111-4111-8111-111111111111',
    oldData: { name: 'Cement', warehouse: '' },
    data: { name: 'Cement New', warehouse: '' }
  });
  assert.equal(result.error, 'item_identity_has_stock_movements');
  assert.ok(movementSql.includes("COALESCE(NULLIF(BTRIM(payload->>'warehouse'),''),'غير محدد')"));
});

test('inventory item cannot be deleted while active movements reference it', async () => {
  const { lockAndCheckItemDelete } = require('../server/inventory');
  const client = { query: async sql => sql.includes('SELECT 1 FROM hs_records')
    ? { rowCount: 1, rows: [{}] }
    : { rows: [{ available: '5' }] } };
  const result = await lockAndCheckItemDelete(client, {
    data: { name: 'Cement', warehouse: 'Main', openingQty: 5 }
  });
  assert.deepEqual(result, { ok: false, status: 409, error: 'item_has_stock_movements' });
});

test('deleting an item is rejected when removing opening stock would make balance negative', async () => {
  const { lockAndCheckItemDelete } = require('../server/inventory');
  const client = { query: async sql => sql.includes('SELECT COALESCE(SUM(') ? { rows: [{ available: '3' }] } : { rows: [] } };
  const result = await lockAndCheckItemDelete(client, {
    data: { name: 'Cement', warehouse: 'Main', openingQty: 5 }
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'item_delete_would_overdraw');
});

test('inventory opening unit cost accepts nonnegative values and rejects invalid values', () => {
  assert.equal(validateInventoryRecord('items', { name: 'Cement', openingQty: 5, openingCost: 120 }).ok, true);
  assert.equal(validateInventoryRecord('items', { name: 'Cement', openingQty: 5, openingCost: -1 }).ok, false);
});

test('stock balance SQL counts every accepted decimal representation', async () => {
  for (const value of ['.5', '1.', 1e-7, 2.5e-3, ' 1.25 ']) {
    assert.notEqual(quantity(value), null, String(value));
  }
  assert.equal(quantity('2.5e-3'), null);
  let balanceSql = '';
  const client = { query: async sql => {
    if (sql.includes('SELECT COALESCE(SUM(')) {
      balanceSql = sql;
      return { rows: [{ available: '0.5' }] };
    }
    return { rows: [] };
  } };
  const { lockAndCheckMovement } = require('../server/inventory');
  const result = await lockAndCheckMovement(client, {
    collection: 'issues',
    data: { item: 'Cement', warehouse: 'Main', type: 'صرف لمشروع', qty: 0.25 },
    id: null,
    oldData: null
  });
  assert.equal(result.ok, true);
  assert.ok(balanceSql.includes("~ '^[[:space:]]*([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?[[:space:]]*$'"));
});

test('stock balance treats legacy blank warehouses as the unspecified warehouse', async () => {
  let balanceSql = '';
  let balanceArgs;
  const client = { query: async (sql, args) => {
    if (sql.includes('SELECT COALESCE(SUM(')) {
      balanceSql = sql;
      balanceArgs = args;
      return { rows: [{ available: '7' }] };
    }
    return { rows: [] };
  } };
  const { lockAndCheckMovement } = require('../server/inventory');
  const result = await lockAndCheckMovement(client, {
    collection: 'issues',
    data: { item: 'Cement', warehouse: 'غير محدد', type: 'صرف لمشروع', qty: 2 },
    id: null,
    oldData: null
  });
  assert.equal(result.ok, true);
  assert.deepEqual(balanceArgs, ['Cement', 'غير محدد', null]);
  assert.match(balanceSql, /collection = 'purchases'[\\s\\S]*?COALESCE\\(NULLIF\\(BTRIM\\(payload->>'warehouse'\\),''\\),'غير محدد'\\) = \\$2/);
  assert.match(balanceSql, /collection = 'issues'[\\s\\S]*?COALESCE\\(NULLIF\\(BTRIM\\(payload->>'warehouse'\\),''\\),'غير محدد'\\) = \\$2/);
  assert.match(balanceSql, /BTRIM\\(payload->>'item'\\) = BTRIM\\(\\$1\\)/);
});
