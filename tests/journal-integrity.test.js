'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SOURCE_MODULE_BY_COLLECTION,
  journalSourceModule,
  hasPostedSourceJournal,
  isChequeReturnTransition
} = require('../server/journal-integrity');
const { JOURNAL_SOURCE_MODULES } = require('../server/accounting');

test('all journal-backed business collections map to their immutable journal source', () => {
  assert.deepEqual(SOURCE_MODULE_BY_COLLECTION, {
    clientPayments: 'client_payments',
    expenses: 'expenses',
    supplierPayments: 'supplier_payments',
    purchases: 'purchases',
    transfers: 'transfers',
    subPayments: 'sub_payments',
    clientCertificates: 'client_certificates',
    subcontractCertificates: 'subcontract_certificates',
    cheques: 'cheques'
  });
  assert.equal(journalSourceModule('items'), null);
  assert.equal(journalSourceModule('__proto__'), null);
});

test('accounting journal source allowlist stays aligned with immutable source mappings', () => {
  assert.deepEqual([...JOURNAL_SOURCE_MODULES].sort(), [...new Set(Object.values(SOURCE_MODULE_BY_COLLECTION))].sort());
});

test('posted source journal lookup is scoped to the mapped source and record id', async () => {
  let args;
  const client = { query: async (sql, values) => {
    assert.match(sql, /status='posted'/);
    args = values;
    return { rowCount: 1, rows: [{}] };
  } };
  assert.equal(await hasPostedSourceJournal(client, 'purchases', 'record-1'), true);
  assert.deepEqual(args, ['purchases', 'record-1']);
});

test('collections without journal sources do not query the database', async () => {
  let called = false;
  const client = { query: async () => { called = true; return { rowCount: 0, rows: [] }; } };
  assert.equal(await hasPostedSourceJournal(client, 'items', 'record-2'), false);
  assert.equal(called, false);
});

test('a source without a posted journal remains editable', async () => {
  const client = { query: async () => ({ rowCount: 0, rows: [] }) };
  assert.equal(await hasPostedSourceJournal(client, 'expenses', 'record-3'), false);
});

test('only a date-stamped returned-cheque status transition may follow settlement posting', () => {
  const previous = { number: 'CH-1', amount: 1000, direction: 'وارد', status: 'تم الصرف', bankAccount: '1010', counterAccount: '1100' };
  assert.equal(isChequeReturnTransition(previous, { ...previous, status: 'مرتد', returnDate: '2026-12-24' }), true);
  assert.equal(isChequeReturnTransition(previous, { ...previous, status: 'مرتد', returnDate: '2026-02-30' }), false);
  assert.equal(isChequeReturnTransition(previous, { ...previous, amount: 900, status: 'مرتد', returnDate: '2026-12-24' }), false);
  assert.equal(isChequeReturnTransition(previous, { ...previous, status: 'مستحق', returnDate: '2026-12-24' }), false);
});
