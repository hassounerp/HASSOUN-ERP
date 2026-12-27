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
  // Accept only actual finite numbers or plain decimal strings. Number(true),
  // Number([]), and whitespace-only strings must never become valid stock quantities.
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n <= 1e9 && (allowZero ? n >= 0 : n > 0) ? n : null;
}
function validateInventoryRecord(collection, record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { ok: false, error: 'invalid_inventory_record' };
  if (collection === 'items') {
    if (!text(record.name, 160, true) || !text(record.unit || '', 40) ||
        !text(record.group || '', 80) || !text(record.warehouse || '', 120)) return { ok: false, error: 'invalid_inventory_item' };
    if (quantity(record.openingQty, true) === null || quantity(record.min, true) === null ||
        (record.price !== '' && record.price !== undefined && quantity(record.price, true) === null) ||
        (record.openingCost !== '' && record.openingCost !== undefined && quantity(record.openingCost, true) === null)) return { ok: false, error: 'invalid_inventory_item_amount' };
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

async function balanceForScope(client, item, warehouse, excludeId) {
  const result = await client.query(`
    SELECT COALESCE(SUM(
      CASE
        WHEN collection = 'items' AND COALESCE(payload->>'openingQty','') ~ '^[[:space:]]*([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?[[:space:]]*$'
          THEN (payload->>'openingQty')::numeric
        WHEN collection = 'purchases' AND COALESCE(payload->>'qty','') ~ '^[[:space:]]*([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?[[:space:]]*$'
          THEN (payload->>'qty')::numeric
        WHEN collection = 'issues' AND COALESCE(payload->>'qty','') ~ '^[[:space:]]*([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?[[:space:]]*$'
          THEN CASE WHEN payload->>'type' IN ('مرتجع','تسوية إضافة') THEN (payload->>'qty')::numeric ELSE -(payload->>'qty')::numeric END
        ELSE 0
      END
    ), 0) AS available
    FROM hs_records
    WHERE deleted_at IS NULL
      AND (
        (collection = 'items' AND BTRIM(payload->>'name') = BTRIM($1) AND COALESCE(NULLIF(BTRIM(payload->>'warehouse'),''),'غير محدد') = $2)
        OR (collection = 'purchases' AND BTRIM(payload->>'item') = BTRIM($1) AND COALESCE(NULLIF(BTRIM(payload->>'warehouse'),''),'غير محدد') = $2)
        OR (collection = 'issues' AND BTRIM(payload->>'item') = BTRIM($1) AND COALESCE(NULLIF(BTRIM(payload->>'warehouse'),''),'غير محدد') = $2)
      )
      AND ($3::uuid IS NULL OR record_id <> $3::uuid)
  `, [item, warehouse, excludeId || null]);
  const available = Number(result.rows[0]?.available || 0);
  return Number.isFinite(available) ? available : NaN;
}
function movementDelta(collection, data) {
  const qty = Number(data.qty);
  if (collection === 'purchases') return qty;
  return ['مرتجع', 'تسوية إضافة'].includes(data.type) ? qty : -qty;
}
async function lockScopes(client, values) {
  const scope = value => String(value.item || value.name || '').trim() + '\\u0000' + String(value.warehouse || 'غير محدد').trim();
  const scopes = Array.from(new Set(values.filter(Boolean).map(scope))).sort();
  for (const key of scopes) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
}
async function lockAndCheckMovement(client, { collection, data, id, oldData }) {
  if (!['purchases', 'issues'].includes(collection)) return { ok: true };
  await lockScopes(client, [data, oldData]);
  const scopes = new Map();
  if (oldData) scopes.set(String(oldData.item || '').trim() + '\\u0000' + String(oldData.warehouse || '').trim(), oldData);
  scopes.set(String(data.item || '').trim() + '\\u0000' + String(data.warehouse || '').trim(), data);
  for (const value of scopes.values()) {
    const balance = await balanceForScope(client, value.item, value.warehouse, id);
    const isNewScope = value.item === data.item && value.warehouse === data.warehouse;
    const after = balance + (isNewScope ? movementDelta(collection, data) : 0);
    if (!Number.isFinite(after) || after < 0) return { ok: false, status: 409, error: 'insufficient_stock', available: Math.max(0, balance) };
  }
  return { ok: true };
}
async function hasActiveItemMovements(client, item, warehouse) {
  const result = await client.query(
    "SELECT 1 FROM hs_records WHERE deleted_at IS NULL AND collection IN ('purchases','issues') AND payload->>'item'=$1 AND COALESCE(NULLIF(BTRIM(payload->>'warehouse'),''),'غير محدد')=$2 LIMIT 1",
    [String(item || '').trim(), String(warehouse || 'غير محدد').trim()]
  );
  return result.rowCount > 0;
}
async function lockAndCheckItemChange(client, { data, id, oldData }) {
  await lockScopes(client, [data, oldData]);
  if (oldData && (String(oldData.name || '').trim() !== String(data.name || '').trim() ||
      String(oldData.warehouse || 'غير محدد').trim() !== String(data.warehouse || 'غير محدد').trim()) &&
      await hasActiveItemMovements(client, oldData.name, oldData.warehouse)) {
    return { ok: false, status: 409, error: 'item_identity_has_stock_movements' };
  }
  const scopes = new Map();
  if (oldData) scopes.set(String(oldData.name || '').trim() + '\\u0000' + String(oldData.warehouse || 'غير محدد').trim(), oldData);
  scopes.set(String(data.name || '').trim() + '\\u0000' + String(data.warehouse || 'غير محدد').trim(), data);
  for (const value of scopes.values()) {
    const warehouse = value.warehouse || 'غير محدد';
    const balance = await balanceForScope(client, value.name, warehouse, id);
    const isNewScope = value.name === data.name && warehouse === (data.warehouse || 'غير محدد');
    const after = balance + (isNewScope ? Number(data.openingQty || 0) : 0);
    if (!Number.isFinite(after) || after < 0) return { ok: false, status: 409, error: 'opening_stock_change_would_overdraw' };
  }
  return { ok: true };
}
async function lockAndCheckItemDelete(client, { data }) {
  await lockScopes(client, [data]);
  if (await hasActiveItemMovements(client, data.name, data.warehouse)) {
    return { ok: false, status: 409, error: 'item_has_stock_movements' };
  }
  const balance = await balanceForScope(client, data.name, data.warehouse || 'غير محدد', null);
  const after = balance - Number(data.openingQty || 0);
  if (!Number.isFinite(after) || after < 0) return { ok: false, status: 409, error: 'item_delete_would_overdraw' };
  return { ok: true };
}
async function lockAndCheckDelete(client, { collection, data }) {
  if (!['purchases', 'issues'].includes(collection)) return { ok: true };
  await lockScopes(client, [data]);
  const balance = await balanceForScope(client, data.item, data.warehouse, null);
  const after = balance - movementDelta(collection, data);
  if (!Number.isFinite(after) || after < 0) return { ok: false, status: 409, error: 'stock_delete_would_overdraw', available: Math.max(0, balance) };
  return { ok: true };
}

module.exports = { lockScopes, balanceForScope, validDate, quantity, validateInventoryRecord, lockAndCheckMovement, lockAndCheckDelete, lockAndCheckItemChange, lockAndCheckItemDelete };
