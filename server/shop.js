'use strict';
/* Shop point of sale. A sale is written in ONE transaction: the invoice plus one stock
   movement per line, so stock, cash and customer balances can never disagree.
   Invoices and receipts are never edited or deleted; mistakes are cancelled, keeping history. */
const crypto = require('node:crypto');
const inventory = require('./inventory');
const { can } = require('./policy');

const PAYMENTS = ['نقدي', 'آجل', 'تحويل'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHOP_COLLECTIONS = ['shopSales', 'shopReceipts'];
const clean = (value, max) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max + 1) : '';
const cents = value => Math.round(value * 100);
const money = value => (value / 100).toFixed(2);

function fail400(error) { return { ok: false, error }; }
function validateSale(body) {
  const sale = {
    date: body.date, client: clean(body.client, 160), payment: body.payment,
    account: clean(body.account, 120), notes: clean(body.notes, 500)
  };
  if (!inventory.validDate(sale.date)) return fail400('invalid_date');
  if (!PAYMENTS.includes(sale.payment)) return fail400('invalid_payment_method');
  if (sale.client.length > 160) return fail400('invalid_client');
  if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 50) return fail400('invalid_lines');
  const lines = [];
  let total = 0;
  for (const raw of body.lines) {
    const item = clean(raw && raw.item, 160), warehouse = clean(raw && raw.warehouse, 120) || 'غير محدد';
    const qty = inventory.quantity(raw && raw.qty), price = inventory.quantity(raw && raw.price, true);
    if (!item || qty === null || price === null || raw.price === '' || raw.price === undefined) return fail400('invalid_line');
    const lineTotal = Math.round(qty * cents(price));
    total += lineTotal;
    lines.push({ item, warehouse, qty, price, total: Number(money(lineTotal)) });
  }
  if (!Number.isSafeInteger(total) || total <= 0) return fail400('invalid_total');
  let paid = total;
  if (sale.payment === 'آجل') {
    if (!sale.client) return fail400('credit_sale_requires_client');
    const value = inventory.quantity(body.paid, true);
    if (value === null) return fail400('invalid_paid_amount');
    paid = cents(value);
    if (paid >= total) return fail400('credit_paid_must_be_less_than_total');
  }
  return { ok: true, sale: Object.assign(sale, { lines, total: Number(money(total)), paid: Number(money(paid)) }) };
}

// Balance owed by one shop customer, in cents, from live (not cancelled) documents.
async function clientBalance(client, name) {
  const result = await client.query(`
    SELECT COALESCE(SUM(CASE WHEN collection='shopSales'
        THEN round((payload->>'total')::numeric*100) - round((payload->>'paid')::numeric*100)
        ELSE -round((payload->>'amount')::numeric*100) END),0)::bigint AS balance
    FROM hs_records
    WHERE deleted_at IS NULL AND collection = ANY($2) AND payload->>'client'=$1
      AND COALESCE(payload->>'status','')<>'ملغاة'`, [name, SHOP_COLLECTIONS]);
  return Number(result.rows[0].balance);
}
// Spacing or letter-case variants of a known customer reuse the first spelling.
async function canonicalClient(client, name) {
  if (!name) return '';
  await client.query("SELECT pg_advisory_xact_lock(hashtext('hs_shop_client:' || lower($1)))", [name]);
  const known = await client.query(
    "SELECT payload->>'client' AS name FROM hs_records WHERE collection='shopSales' AND lower(payload->>'client')=lower($1) ORDER BY created_at LIMIT 1", [name]);
  return known.rowCount ? known.rows[0].name : name;
}
async function nextNumber(client, collection) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('hs_shop_no:' || $1))", [collection]);
  const result = await client.query("SELECT COALESCE(MAX((payload->>'number')::int),0)+1 AS n FROM hs_records WHERE collection=$1", [collection]);
  return result.rows[0].n;
}
const insert = (client, collection, id, data, user) => client.query(
  'INSERT INTO hs_records(collection,record_id,payload,created_by,updated_by) VALUES($1,$2,$3,$4,$4) RETURNING record_id,payload,version',
  [collection, id, data, user]);
const audit = (client, user, action, collection, id) => client.query(
  'INSERT INTO hs_audit(user_id,action,collection,record_id) VALUES($1,$2,$3,$4)', [user, action, collection, id]);
const shape = row => ({ id: row.record_id, data: row.payload, version: row.version });

function registerShopRoutes(app, { pool, currentSession, checkOrigin, writeLimiter, fail }) {
  // Every handler runs inside one transaction; returning an error rolls it back.
  const route = (path, handler) => app.post(path, checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const out = await handler(req, client);
      if (out.status >= 400) {
        await client.query('ROLLBACK');
        return res.status(out.status).json(Object.assign({ error: out.error }, out.extra));
      }
      await client.query('COMMIT');
      res.status(out.status).json({ record: out.record });
    } catch (e) {
      if (client) try { await client.query('ROLLBACK'); } catch (_) {}
      if (e.code === '23505') return fail(res, 409, 'record_already_exists');
      next(e);
    } finally { if (client) client.release(); }
  });
  // A retried request (lost connection, double tap) must not sell twice.
  const existing = async (client, collection, id) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [id]);
    const found = await client.query('SELECT record_id,payload,version FROM hs_records WHERE collection=$1 AND record_id=$2', [collection, id]);
    return found.rowCount ? { status: 200, record: shape(found.rows[0]) } : null;
  };

  route('/api/v1/shop/sales', async (req, client) => {
    if (!can(req.user, 'shopSales', 'w')) return { status: 403, error: 'forbidden' };
    const id = String((req.body || {}).id || '');
    if (!UUID.test(id)) return { status: 400, error: 'invalid_id' };
    const checked = validateSale(req.body);
    if (!checked.ok) return { status: 400, error: checked.error };
    const repeat = await existing(client, 'shopSales', id);
    if (repeat) return repeat;
    const sale = Object.assign(checked.sale, { id });
    await inventory.lockScopes(client, sale.lines);
    const wanted = new Map();
    for (const line of sale.lines) {
      const key = line.item + '\u0000' + line.warehouse;
      wanted.set(key, { item: line.item, warehouse: line.warehouse, qty: (wanted.get(key)?.qty || 0) + line.qty });
    }
    for (const need of wanted.values()) {
      const known = await client.query(
        "SELECT 1 FROM hs_records WHERE collection='items' AND deleted_at IS NULL AND BTRIM(payload->>'name')=$1 AND COALESCE(NULLIF(BTRIM(payload->>'warehouse'),''),'غير محدد')=$2 LIMIT 1",
        [need.item, need.warehouse]);
      if (!known.rowCount) return { status: 400, error: 'unknown_item', extra: { item: need.item } };
      const available = await inventory.balanceForScope(client, need.item, need.warehouse, null);
      if (!(available - need.qty >= -1e-9)) return { status: 409, error: 'insufficient_stock', extra: { item: need.item, available: Math.max(0, available) } };
    }
    sale.client = await canonicalClient(client, sale.client);
    sale.number = await nextNumber(client, 'shopSales');
    sale.seller = req.user.username || '';
    const saved = await insert(client, 'shopSales', id, sale, req.user.id);
    for (const line of sale.lines) {
      await insert(client, 'issues', crypto.randomUUID(),
        { date: sale.date, item: line.item, warehouse: line.warehouse, qty: line.qty, type: 'بيع', saleId: id, notes: 'فاتورة محل رقم ' + sale.number }, req.user.id);
    }
    await audit(client, req.user.id, 'shop_sale', 'shopSales', id);
    return { status: 201, record: shape(saved.rows[0]) };
  });

  route('/api/v1/shop/receipts', async (req, client) => {
    if (!can(req.user, 'shopReceipts', 'w')) return { status: 403, error: 'forbidden' };
    const body = req.body || {}, id = String(body.id || '');
    const amount = inventory.quantity(body.amount);
    const receipt = { id, date: body.date, client: clean(body.client, 160), method: body.method, account: clean(body.account, 120), notes: clean(body.notes, 500) };
    if (!UUID.test(id)) return { status: 400, error: 'invalid_id' };
    if (!inventory.validDate(receipt.date)) return { status: 400, error: 'invalid_date' };
    if (!receipt.client) return { status: 400, error: 'invalid_client' };
    if (!['نقدي', 'تحويل'].includes(receipt.method)) return { status: 400, error: 'invalid_payment_method' };
    if (amount === null || cents(amount) <= 0) return { status: 400, error: 'invalid_amount' };
    const repeat = await existing(client, 'shopReceipts', id);
    if (repeat) return repeat;
    receipt.client = await canonicalClient(client, receipt.client);
    const owed = await clientBalance(client, receipt.client);
    if (cents(amount) > owed) return { status: 409, error: 'amount_exceeds_balance', extra: { balance: Math.max(0, owed) / 100 } };
    receipt.amount = Number(money(cents(amount)));
    receipt.number = await nextNumber(client, 'shopReceipts');
    receipt.receiver = req.user.username || '';
    const saved = await insert(client, 'shopReceipts', id, receipt, req.user.id);
    await audit(client, req.user.id, 'shop_receipt', 'shopReceipts', id);
    return { status: 201, record: shape(saved.rows[0]) };
  });

  for (const [path, collection] of [['sales', 'shopSales'], ['receipts', 'shopReceipts']]) {
    route('/api/v1/shop/' + path + '/:id/cancel', async (req, client) => {
      if (!['admin', 'accountant'].includes(req.user.role) || !can(req.user, collection, 'w')) return { status: 403, error: 'forbidden' };
      const id = req.params.id, reason = clean((req.body || {}).reason, 300);
      if (!UUID.test(id)) return { status: 400, error: 'invalid_id' };
      if (!reason) return { status: 400, error: 'cancel_reason_required' };
      const found = await client.query('SELECT record_id,payload,version FROM hs_records WHERE collection=$1 AND record_id=$2 AND deleted_at IS NULL FOR UPDATE', [collection, id]);
      if (!found.rowCount) return { status: 404, error: 'record_missing' };
      const data = found.rows[0].payload;
      if (data.status === 'ملغاة') return { status: 200, record: shape(found.rows[0]) };
      Object.assign(data, { status: 'ملغاة', cancelReason: reason, cancelledBy: req.user.username || '' });
      const updated = await client.query(
        "UPDATE hs_records SET payload=$3,version=version+1,change_seq=nextval('hs_record_change_seq'),updated_by=$4,updated_at=now() WHERE collection=$1 AND record_id=$2 RETURNING record_id,payload,version",
        [collection, id, data, req.user.id]);
      if (collection === 'shopSales') {
        await inventory.lockScopes(client, data.lines);
        await client.query(
          "UPDATE hs_records SET version=version+1,change_seq=nextval('hs_record_change_seq'),deleted_at=now(),updated_at=now(),updated_by=$2 WHERE collection='issues' AND payload->>'saleId'=$1 AND deleted_at IS NULL",
          [id, req.user.id]);
      }
      await audit(client, req.user.id, 'shop_cancel', collection, id);
      return { status: 200, record: shape(updated.rows[0]) };
    });
  }
}
module.exports = { registerShopRoutes, validateSale, SHOP_COLLECTIONS };
