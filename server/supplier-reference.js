'use strict';

const { isUuid } = require('./validation');

async function resolveSupplierReference(client, data, { required = false } = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: 'invalid_supplier_record' };
  }
  const suppliedId = data.supplierId;
  if (suppliedId !== undefined && suppliedId !== null && suppliedId !== '') {
    if (!isUuid(String(suppliedId))) return { ok: false, error: 'invalid_supplier_id' };
    const found = await client.query(
      "SELECT record_id FROM hs_records WHERE collection='suppliers' AND record_id=$1 AND deleted_at IS NULL",
      [suppliedId]
    );
    if (!found.rowCount) return { ok: false, error: 'supplier_not_found' };
    return { ok: true, supplierId: found.rows[0].record_id };
  }
  if (!required) return { ok: true, supplierId: null };
  const name = typeof data.supplier === 'string' ? data.supplier.trim() : '';
  if (!name) return { ok: false, error: 'invalid_supplier_name' };
  const matches = await client.query(
    "SELECT record_id FROM hs_records WHERE collection='suppliers' AND deleted_at IS NULL AND lower(btrim(payload->>'name'))=lower(btrim($1)) ORDER BY record_id LIMIT 2",
    [name]
  );
  if (!matches.rowCount) return { ok: false, error: 'supplier_not_found' };
  if (matches.rowCount > 1) return { ok: false, error: 'supplier_identity_ambiguous' };
  return { ok: true, supplierId: matches.rows[0].record_id };
}

module.exports = { resolveSupplierReference };
