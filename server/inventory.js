'use strict';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function validDate(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function text(value, max, required = false) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  return (required ? v.length > 0 : true) && v.length <= max;
}
function quantity(value, allowZero = false) {
  if (value === '' || value === null || value === undefined) return allowZero ? 0 : null;
  const n = Number(value);
  return Number.isFinite(n) && n <= 1e9 && (allowZero ? n >= 0 : n > 0) ? n : null;
}
function validateInventoryRecord(collection, record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_inventory_record' };
  if (collection === 'items') {
    if (!text(record.name, 160, true) || !text(record.unit || '', 40) ||
        !text(record.group || '', 80) || !text(record.warehouse || '', 120)) return { ok: false, error: 'invalid_inventory_item' };
    if (quantity(record.openingQty, true) === null || quantity(record.min, true) === null ||
        (record.price !== '' && record.price !== undefined && quantity(record.price, true) === null)) return { ok: false, error: 'invalid_inventory_item_amount' };
  } else if (collection === 'purchases') {
    if (!validDate(record.date) || !text(record.item, 160, true) || !text(record.supplier, 160, true) ||
        !text(record.warehouse, 120, true)) return { ok: false, error: 'invalid_purchase_identity' };
    if (quantity(record.qty) === null || quantity(record.price) === null) return { ok: false, error: 'invalid_purchase_quantity_or_price' };
    if (record.payment !== undefined && !['نقدي', 'آجل', 'تحويل'].includes(record.payment)) return { ok: false, error: 'invalid_purchase_payment_method' };
  } else if (collection === 'issues') {
    if (!validDate(record.date) || !text(record.item, 160, true) || !text(record.warehouse, 120, true) ||
        !['صرف لمشروع', 'مرتجع', 'تسوية', 'تسوية إضافة'].includes(record.type)) return { ok: false, error: 'invalid_stock_movement_identity' };
    if (quantity(record.qty) === null) return { ok: false, error: 'invalid_stock_movement_quantity' };
    if (record.type === 'صرف لمشروع' && !text(record.project, 160, true)) return { ok: false, error: 'stock_issue_project_required' };
  }
  return { ok: true };
}

async function lockAndCheckMovement(client, { collection, data, id, oldData }) {
  if (!['purchases', 'issues'].includes(collection)) return { ok: true };
  const scope = value => String(value.item || '').trim() + '\\u0000' + String(value.warehouse || '').trim();
  const scopes = Array.from(new Set([scope(data), ...(oldData ? [scope(oldData)] : [])])).sort();
  for (const key of scopes) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
  if (collection !== 'issues' || data.type === 'مرتجع' || data.type === 'تسوية إضافة') return { ok: true };
  const result = await client.query(`
    SELECT COALESCE(SUM(
      CASE
        WHEN collection = 'items' AND COALESCE(payload->>'openingQty','') SIMILAR TO '[0-9]+([.][0-9]+)?'
          THEN (payload->>'openingQty')::numeric
        WHEN collection = 'purchases' AND COALESCE(payload->>'qty','') SIMILAR TO '[0-9]+([.][0-9]+)?'
          THEN (payload->>'qty')::numeric
        WHEN collection = 'issues' AND COALESCE(payload->>'qty','') SIMILAR TO '[0-9]+([.][0-9]+)?'
          THEN CASE WHEN payload->>'type' IN ('مرتجع','تسوية إضافة') THEN (payload->>'qty')::numeric ELSE -(payload->>'qty')::numeric END
        ELSE 0
      END
    ), 0) AS available
    FROM hs_records
    WHERE deleted_at IS NULL
      AND (
        (collection = 'items' AND payload->>'name' = $1 AND COALESCE(NULLIF(payload->>'warehouse',''),'غير محدد') = $2)
        OR (collection = 'purchases' AND payload->>'item' = $1 AND payload->>'warehouse' = $2)
        OR (collection = 'issues' AND payload->>'item' = $1 AND payload->>'warehouse' = $2 AND ($3::uuid IS NULL OR record_id <> $3::uuid))
      )
  `, [data.item, data.warehouse, id || null]);
  const available = Number(result.rows[0]?.available || 0);
  if (!Number.isFinite(available) || available < Number(data.qty)) {
    return { ok: false, status: 409, error: 'insufficient_stock', available: Number.isFinite(available) ? available : 0 };
  }
  return { ok: true, available };
}

module.exports = { validDate, quantity, validateInventoryRecord, lockAndCheckMovement };
