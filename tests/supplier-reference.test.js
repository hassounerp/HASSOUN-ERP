'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveSupplierReference } = require('../server/supplier-reference');

const id1 = '11111111-1111-4111-8111-111111111111';
const id2 = '22222222-2222-4222-8222-222222222222';
function clientFor(rows) {
  return { async query(sql, params) {
    if (sql.includes("record_id=$1")) return { rowCount: rows.filter(x => x.id === params[0]).length, rows: rows.filter(x => x.id === params[0]).map(x => ({ record_id: x.id })) };
    if (sql.includes("payload->>'name'")) return { rowCount: rows.filter(x => String(x.name).trim().toLowerCase() === String(params[0]).trim().toLowerCase()).length, rows: rows.filter(x => x.name === params[0]).slice(0, 2).map(x => ({ record_id: x.id })) };
    throw new Error('unexpected_query');
  } };
}

test('supplier reference resolves only one exact active master name', async () => {
  const result = await resolveSupplierReference(clientFor([{ id: id1, name: 'مورد الحديد' }]), { supplier: 'مورد الحديد' }, { required: true });
  assert.deepEqual(result, { ok: true, supplierId: id1 });
});

test('supplier reference rejects missing and ambiguous names rather than guessing', async () => {
  assert.equal((await resolveSupplierReference(clientFor([]), { supplier: 'مورد غير مسجل' }, { required: true })).error, 'supplier_not_found');
  assert.equal((await resolveSupplierReference(clientFor([{ id: id1, name: 'مورد' }, { id: id2, name: 'مورد' }]), { supplier: 'مورد' }, { required: true })).error, 'supplier_identity_ambiguous');
});

test('explicit supplier IDs must be valid and refer to an active supplier record', async () => {
  assert.equal((await resolveSupplierReference(clientFor([{ id: id1, name: 'مورد' }]), { supplierId: 'bad', supplier: 'مورد' }, { required: true })).error, 'invalid_supplier_id');
  assert.equal((await resolveSupplierReference(clientFor([]), { supplierId: id1, supplier: 'مورد' }, { required: true })).error, 'supplier_not_found');
  assert.deepEqual(await resolveSupplierReference(clientFor([{ id: id1, name: 'مورد' }]), { supplierId: id1 }, { required: true }), { ok: true, supplierId: id1 });
});

test('optional legacy records remain unlinked and are not guessed by name', async () => {
  assert.deepEqual(await resolveSupplierReference(clientFor([{ id: id1, name: 'مورد' }]), { supplier: 'مورد' }), { ok: true, supplierId: null });
});
