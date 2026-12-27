'use strict';
const test = require('node:test');
const assert = require('node:assert');

test('shop flow: stock, credit, receipts, cancel and protection', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const crypto = require('node:crypto');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, ssl: false });
  // Unique names so the test never needs to delete anybody's data.
  const tag = crypto.randomUUID().slice(0, 8), ITEM = 'أسمنت ' + tag, CLIENT = 'سعيد علي ' + tag, username = 'shop-' + tag;
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync('test-password-123', salt, 64);
  await pool.query("INSERT INTO hs_users(id,username,password_salt,password_hash,role) VALUES($1,$2,$3,$4,'admin')", [crypto.randomUUID(), username, salt, hash]);
  const app = require('../server/server');
  const server = (app.app || app).listen(0);
  const url = 'http://127.0.0.1:' + server.address().port;
  let cookie = '';
  const call = async (method, path, body, headers) => {
    const res = await fetch(url + path, { method, headers: Object.assign({ 'content-type': 'application/json', origin: url, cookie }, headers), body: body && JSON.stringify(body) });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  const stock = async () => Number((await pool.query("SELECT COALESCE(SUM(CASE WHEN collection='items' THEN (payload->>'openingQty')::numeric ELSE -(payload->>'qty')::numeric END),0) AS q FROM hs_records WHERE deleted_at IS NULL AND collection IN ('items','issues') AND COALESCE(payload->>'item',payload->>'name')=$1", [ITEM])).rows[0].q);
  try {
    assert.strictEqual((await call('POST', '/api/v1/auth/login', { username, password: 'test-password-123' })).status, 200);
    assert.strictEqual((await call('POST', '/api/v1/records/items', { id: crypto.randomUUID(), data: { name: ITEM, warehouse: 'المحل', openingQty: 10 } })).status, 201);
    const sale = (qty, extra) => Object.assign({ id: crypto.randomUUID(), date: '2026-12-27', payment: 'آجل', client: CLIENT.replace(' ', '  '), paid: 20, lines: [{ item: ITEM, warehouse: 'المحل', qty, price: 100 }] }, extra);
    const first = sale(4);
    assert.strictEqual((await call('POST', '/api/v1/shop/sales', first)).status, 201);
    assert.strictEqual((await call('POST', '/api/v1/shop/sales', first)).status, 200, 'a retry must not sell twice');
    assert.strictEqual(await stock(), 6);
    const race = await Promise.all([call('POST', '/api/v1/shop/sales', sale(5)), call('POST', '/api/v1/shop/sales', sale(5))]);
    assert.deepStrictEqual(race.map(r => r.status).sort(), [201, 409], 'two tills cannot sell the same stock');
    assert.strictEqual(await stock(), 1);
    const receipt = amount => ({ id: crypto.randomUUID(), date: '2026-12-27', client: CLIENT, method: 'نقدي', amount });
    assert.strictEqual((await call('POST', '/api/v1/shop/receipts', receipt(100000))).status, 409);
    assert.strictEqual((await call('POST', '/api/v1/shop/receipts', receipt(380))).status, 201);
    const movement = (await pool.query("SELECT record_id,version,payload FROM hs_records WHERE collection='issues' AND deleted_at IS NULL AND payload->>'saleId'=$1 LIMIT 1", [first.id])).rows[0];
    assert.strictEqual((await call('DELETE', '/api/v1/records/issues/' + movement.record_id, null, { 'if-match': String(movement.version) })).status, 405);
    assert.strictEqual((await call('POST', '/api/v1/records/issues', { id: movement.record_id, data: { date: '2026-12-27', item: ITEM, warehouse: 'المحل', qty: 1, type: 'مرتجع' } }, { 'if-match': String(movement.version) })).status, 405);
    assert.strictEqual((await call('POST', '/api/v1/records/shopSales', { id: crypto.randomUUID(), data: {} })).status, 405);
    const before = await stock();
    assert.strictEqual((await call('POST', '/api/v1/shop/sales/' + first.id + '/cancel', { reason: 'غلطة' })).status, 200);
    assert.strictEqual((await call('POST', '/api/v1/shop/sales/' + first.id + '/cancel', { reason: 'غلطة' })).status, 200);
    assert.strictEqual(await stock(), before + 4, 'cancelling returns the goods once');
  } finally {
    server.close();
    await pool.end();
  }
});
