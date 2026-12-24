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

async function hasPostedSourceJournal(client, collection, recordId) {
  const moduleName = journalSourceModule(collection);
  if (!moduleName) return false;
  const result = await client.query(
    "SELECT 1 FROM hs_journals WHERE source_module=$1 AND source_record_id=$2 AND status='posted' LIMIT 1",
    [moduleName, recordId]
  );
  return result.rowCount > 0;
}

module.exports = { SOURCE_MODULE_BY_COLLECTION, journalSourceModule, hasPostedSourceJournal };
