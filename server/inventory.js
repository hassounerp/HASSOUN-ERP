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
module.exports = { validDate, quantity, validateInventoryRecord };
