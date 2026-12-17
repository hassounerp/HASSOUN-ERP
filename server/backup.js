'use strict';

const crypto = require('node:crypto');

const FORMAT = 'hassoun-erp-central-backup';
const VERSION = 1;
const MAX_ROWS_PER_TABLE = 100000;

const TABLE_QUERIES = [
  ['records', 'SELECT collection,record_id,payload,version,change_seq,created_by,updated_by,created_at,updated_at,deleted_at FROM hs_records ORDER BY collection,record_id'],
  ['accounts', 'SELECT code,name,account_type,parent_code,is_active,created_by,created_at FROM hs_accounts ORDER BY code'],
  ['accountingPeriods', 'SELECT id,name,start_date,end_date,is_closed,closed_by,closed_at,created_by,created_at FROM hs_accounting_periods ORDER BY start_date,id'],
  ['journals', 'SELECT id,journal_no,period_id,journal_date,description,reference,reversal_of,status,total,created_by,created_at,source_module,source_record_id FROM hs_journals ORDER BY journal_no'],
  ['journalLines', 'SELECT id,journal_id,line_no,account_code,debit,credit,memo FROM hs_journal_lines ORDER BY journal_id,line_no'],
  ['legacyRecordMap', 'SELECT collection,legacy_id,record_id,imported_by,imported_at FROM hs_legacy_record_map ORDER BY collection,legacy_id'],
  ['audit', 'SELECT id,user_id,action,collection,record_id,details,created_at FROM hs_audit ORDER BY id']
];

async function createCentralBackup(client, now = new Date()) {
  const backup = {
    format: FORMAT,
    version: VERSION,
    createdAt: now.toISOString(),
    tables: {}
  };

  for (const [name, sql] of TABLE_QUERIES) {
    const result = await client.query(sql);
    if (result.rowCount > MAX_ROWS_PER_TABLE) {
      const error = new Error('backup_table_limit_exceeded:' + name);
      error.code = 'BACKUP_LIMIT';
      throw error;
    }
    backup.tables[name] = result.rows;
  }

  const canonical = JSON.stringify(backup);
  return {
    ...backup,
    integrity: {
      algorithm: 'sha256',
      digest: crypto.createHash('sha256').update(canonical).digest('hex')
    }
  };
}

function verifyCentralBackup(value) {
  if (!value || value.format !== FORMAT || value.version !== VERSION ||
      !value.tables || typeof value.tables !== 'object' || Array.isArray(value.tables) ||
      !value.integrity || value.integrity.algorithm !== 'sha256' ||
      typeof value.integrity.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.integrity.digest)) {
    return false;
  }
  const { integrity, ...backup } = value;
  const canonical = JSON.stringify(backup);
  const actual = crypto.createHash('sha256').update(canonical).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(integrity.digest, 'hex'));
}

module.exports = { FORMAT, VERSION, MAX_ROWS_PER_TABLE, createCentralBackup, verifyCentralBackup };
