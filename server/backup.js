'use strict';

const crypto = require('node:crypto');

const FORMAT = 'hassoun-erp-central-backup';
const VERSION = 1;
const MAX_ROWS_PER_TABLE = 100000;
const MAX_BACKUP_BYTES = 9 * 1024 * 1024;
const TABLES = {
  records: ['collection','record_id','payload','version','change_seq','created_by','updated_by','created_at','updated_at','deleted_at'],
  accounts: ['code','name','account_type','parent_code','is_active','created_by','created_at'],
  accountingPeriods: ['id','name','start_date','end_date','is_closed','closed_by','closed_at','created_by','created_at'],
  journals: ['id','journal_no','period_id','journal_date','description','reference','reversal_of','status','total','created_by','created_at','source_module','source_record_id'],
  journalLines: ['id','journal_id','line_no','account_code','debit','credit','memo'],
  legacyRecordMap: ['collection','legacy_id','record_id','imported_by','imported_at'],
  audit: ['id','user_id','action','collection','record_id','details','created_at'],
  companySettings: ['settings','updated_at']
};

async function createCentralBackup(client, now = new Date()) {
  const backup = { format: FORMAT, version: VERSION, createdAt: now.toISOString(), tables: {} };
  const queries = {
    records: 'SELECT collection,record_id,payload,version,change_seq,created_by,updated_by,created_at,updated_at,deleted_at FROM hs_records ORDER BY collection,record_id',
    accounts: 'SELECT code,name,account_type,parent_code,is_active,created_by,created_at FROM hs_accounts ORDER BY code',
    accountingPeriods: 'SELECT id,name,start_date,end_date,is_closed,closed_by,closed_at,created_by,created_at FROM hs_accounting_periods ORDER BY start_date,id',
    journals: 'SELECT id,journal_no,period_id,journal_date,description,reference,reversal_of,status,total,created_by,created_at,source_module,source_record_id FROM hs_journals ORDER BY journal_no',
    journalLines: 'SELECT id,journal_id,line_no,account_code,debit,credit,memo FROM hs_journal_lines ORDER BY journal_id,line_no',
    legacyRecordMap: 'SELECT collection,legacy_id,record_id,imported_by,imported_at FROM hs_legacy_record_map ORDER BY collection,legacy_id',
    audit: 'SELECT id,user_id,action,collection,record_id,details,created_at FROM hs_audit ORDER BY id',
    companySettings: 'SELECT settings,updated_at FROM hs_company_settings WHERE singleton_id=1'
  };
  for (const [name, sql] of Object.entries(queries)) {
    const result = await client.query(sql);
    if (result.rowCount > MAX_ROWS_PER_TABLE) {
      const error = new Error('backup_table_limit_exceeded:' + name);
      error.code = 'BACKUP_LIMIT';
      throw error;
    }
    backup.tables[name] = result.rows;
  }
  const canonical = JSON.stringify(backup);
  if (Buffer.byteLength(canonical, 'utf8') > MAX_BACKUP_BYTES) {
    const error = new Error('backup_size_limit_exceeded'); error.code = 'BACKUP_LIMIT'; throw error;
  }
  return { ...backup, integrity: { algorithm: 'sha256', digest: crypto.createHash('sha256').update(canonical).digest('hex') } };
}

function verifyCentralBackup(value) {
  if (!value || value.format !== FORMAT || value.version !== VERSION ||
      typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) ||
      !value.tables || typeof value.tables !== 'object' || Array.isArray(value.tables) ||
      !value.integrity || value.integrity.algorithm !== 'sha256' ||
      typeof value.integrity.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.integrity.digest)) return false;
  const names = Object.keys(TABLES);
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_BACKUP_BYTES + 256) return false;
  if (Object.keys(value.tables).length !== names.length || names.some(name => !Array.isArray(value.tables[name]))) return false;
  for (const name of names) {
    const rows = value.tables[name];
    if (rows.length > MAX_ROWS_PER_TABLE || rows.some(row =>
      !row || typeof row !== 'object' || Array.isArray(row) ||
      Object.keys(row).length !== TABLES[name].length ||
      TABLES[name].some(key => !Object.prototype.hasOwnProperty.call(row, key)))) return false;
  }
  const { integrity, ...backup } = value;
  const actual = crypto.createHash('sha256').update(JSON.stringify(backup)).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(integrity.digest, 'hex'));
}

function orderedByParent(rows, idKey, parentKey) {
  const byId = new Map(rows.map(row => [row[idKey], row]));
  if (byId.size !== rows.length) throw new Error('backup_duplicate_identity');
  const output = [], visiting = new Set(), visited = new Set();
  function visit(id) {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new Error('backup_reference_cycle');
    visiting.add(id);
    const row = byId.get(id);
    const parent = row && row[parentKey];
    if (parent != null && byId.has(parent)) visit(parent);
    else if (parent != null) throw new Error('backup_reference_missing');
    visiting.delete(id); visited.add(id); output.push(row);
  }
  for (const row of rows) visit(row[idKey]);
  return output;
}

async function restoreCentralBackup(client, backup, adminUserId) {
  if (!verifyCentralBackup(backup)) throw new Error('invalid_backup');
  if (!adminUserId) throw new Error('admin_required');

  const occupied = await client.query(`
    SELECT
      (SELECT count(*) FROM hs_records)::int AS records,
      (SELECT count(*) FROM hs_accounting_periods)::int AS periods,
      (SELECT count(*) FROM hs_journals)::int AS journals,
      (SELECT count(*) FROM hs_journal_lines)::int AS journal_lines,
      (SELECT count(*) FROM hs_legacy_record_map)::int AS legacy_maps
  `);
  if (Object.values(occupied.rows[0]).some(Number)) throw new Error('restore_requires_empty_database');

  const t = backup.tables;
  const accounts = orderedByParent(t.accounts, 'code', 'parent_code');
  const journals = orderedByParent(t.journals, 'id', 'reversal_of');

  // The migration installs a starter chart. Delete children before parents
  // because the self-reference uses ON DELETE RESTRICT.
  const existingAccounts = await client.query('SELECT code,parent_code FROM hs_accounts');
  for (const row of orderedByParent(existingAccounts.rows, 'code', 'parent_code').reverse()) {
    await client.query('DELETE FROM hs_accounts WHERE code=$1', [row.code]);
  }

  for (const row of accounts) await client.query(
    'INSERT INTO hs_accounts(code,name,account_type,parent_code,is_active,created_by,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [row.code,row.name,row.account_type,row.parent_code,row.is_active,adminUserId,row.created_at]
  );

  for (const row of t.accountingPeriods) await client.query(
    'INSERT INTO hs_accounting_periods(id,name,start_date,end_date,is_closed,closed_by,closed_at,created_by,created_at) VALUES($1,$2,$3,$4,false,NULL,NULL,$5,$6)',
    [row.id,row.name,row.start_date,row.end_date,adminUserId,row.created_at]
  );

  // The commit-ordered trigger normally assigns a fresh cursor. During this
  // transaction-scoped restore only, preserve the verified backup cursor values.
  await client.query("SELECT set_config('hassoun.restore_change_seq', 'on', true)");
  for (const row of t.records) await client.query(
    'INSERT INTO hs_records(collection,record_id,payload,version,change_seq,created_by,updated_by,created_at,updated_at,deleted_at) VALUES($1,$2,$3,$4,$5,$6,$6,$7,$8,$9)',
    [row.collection,row.record_id,row.payload,row.version,row.change_seq,adminUserId,row.created_at,row.updated_at,row.deleted_at]
  );
  // Do not let later writes in a caller-owned transaction bypass the trigger.
  await client.query("SELECT set_config('hassoun.restore_change_seq', 'off', true)");

  for (const row of journals) await client.query(
    'INSERT INTO hs_journals(id,journal_no,period_id,journal_date,description,reference,reversal_of,status,total,created_by,created_at,source_module,source_record_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
    [row.id,row.journal_no,row.period_id,row.journal_date,row.description,row.reference,row.reversal_of,'draft',row.total,adminUserId,row.created_at,row.source_module,row.source_record_id]
  );

  for (const row of t.journalLines) await client.query(
    'INSERT INTO hs_journal_lines(id,journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [row.id,row.journal_id,row.line_no,row.account_code,row.debit,row.credit,row.memo]
  );

  for (const row of t.legacyRecordMap) await client.query(
    'INSERT INTO hs_legacy_record_map(collection,legacy_id,record_id,imported_by,imported_at) VALUES($1,$2,$3,$4,$5)',
    [row.collection,row.legacy_id,row.record_id,adminUserId,row.imported_at]
  );

  for (const row of t.companySettings) await client.query(
    'INSERT INTO hs_company_settings(singleton_id,settings,updated_by,updated_at) VALUES(1,$1,$2,$3) ON CONFLICT(singleton_id) DO UPDATE SET settings=EXCLUDED.settings,updated_by=EXCLUDED.updated_by,updated_at=EXCLUDED.updated_at',
    [row.settings,adminUserId,row.updated_at]
  );

  // Audit history is retained, but prior user identities are intentionally
  // collapsed to the current administrator because old users are not imported.
  for (const row of t.audit) await client.query(
    'INSERT INTO hs_audit(user_id,action,collection,record_id,details,created_at) VALUES($1,$2,$3,$4,$5,$6)',
    [adminUserId,row.action,row.collection,row.record_id,row.details,row.created_at]
  );

  // Change/serial sequences must advance beyond restored explicit identifiers.
  await client.query("SELECT setval('hs_record_change_seq', GREATEST(COALESCE((SELECT max(change_seq) FROM hs_records), 1), 1), EXISTS(SELECT 1 FROM hs_records))");
  await client.query("SELECT setval(pg_get_serial_sequence('hs_journals','journal_no'), GREATEST(COALESCE((SELECT max(journal_no) FROM hs_journals), 1), 1), EXISTS(SELECT 1 FROM hs_journals))");
  await client.query("SELECT setval(pg_get_serial_sequence('hs_journal_lines','id'), GREATEST(COALESCE((SELECT max(id) FROM hs_journal_lines), 1), 1), EXISTS(SELECT 1 FROM hs_journal_lines))");

  for (const row of journals.filter(journal => journal.status === 'posted')) {
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1", [row.id]);
  }

  // Force deferred balance constraints while periods are still open; the database
  // trigger correctly rejects any posted journal in a closed period.
  await client.query('SET CONSTRAINTS ALL IMMEDIATE');

  // Re-close periods only after their posted journals and lines are restored.
  for (const row of t.accountingPeriods.filter(period => period.is_closed)) await client.query(
    'UPDATE hs_accounting_periods SET is_closed=true,closed_by=$2,closed_at=$3 WHERE id=$1',
    [row.id,adminUserId,row.closed_at]
  );
  return { records: t.records.length, accounts: accounts.length, periods: t.accountingPeriods.length, journals: journals.length, journalLines: t.journalLines.length, legacyMaps: t.legacyRecordMap.length, auditEntries: t.audit.length, companySettings: t.companySettings.length };
}

module.exports = { FORMAT, VERSION, MAX_ROWS_PER_TABLE, MAX_BACKUP_BYTES, createCentralBackup, verifyCentralBackup, restoreCentralBackup };
