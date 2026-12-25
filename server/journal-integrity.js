'use strict';

const SOURCE_MODULE_BY_COLLECTION = Object.freeze({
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

function journalSourceModule(collection) {
  return Object.prototype.hasOwnProperty.call(SOURCE_MODULE_BY_COLLECTION, collection)
    ? SOURCE_MODULE_BY_COLLECTION[collection]
    : null;
}

async function hasSourceJournal(client, collection, recordId) {
  const moduleName = journalSourceModule(collection);
  if (!moduleName) return false;
  const result = await client.query(
    'SELECT 1 FROM hs_journals WHERE source_module=$1 AND source_record_id=$2 LIMIT 1',
    [moduleName, recordId]
  );
  return result.rowCount > 0;
}

async function hasPostedSourceJournal(client, collection, recordId) {
  const moduleName = journalSourceModule(collection);
  if (!moduleName) return false;
  const result = await client.query(
    "SELECT 1 FROM hs_journals WHERE source_module=$1 AND source_record_id=$2 AND status='posted' LIMIT 1",
    [moduleName, recordId]
  );
  return result.rowCount > 0;
}


function isChequeReturnTransition(previous, next) {
  if (!previous || !next || typeof previous !== 'object' || typeof next !== 'object' ||
      previous.status !== 'تم الصرف' || next.status !== 'مرتد' ||
      typeof next.returnDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(next.returnDate)) return false;
  const date = new Date(next.returnDate + 'T00:00:00.000Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== next.returnDate) return false;
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  for (const key of keys) {
    if (key === 'status' || key === 'returnDate') continue;
    if (JSON.stringify(previous[key]) !== JSON.stringify(next[key])) return false;
  }
  return true;
}

module.exports = { SOURCE_MODULE_BY_COLLECTION, journalSourceModule, hasSourceJournal, hasPostedSourceJournal, isChequeReturnTransition };
