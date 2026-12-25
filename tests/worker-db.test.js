'use strict';
// End to end against a migrated, disposable database: a craftsman only ever sees his own data.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

test('craftsman accounts work end to end and are isolated', async () => {
  assert.ok(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL must point to a disposable test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const app = require('../server/server');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, ssl: false });
  const server = app.listen(0);
  const base = 'http://127.0.0.1:' + server.address().port;
  const tag = Date.now().toString(36), password = 'test-password-123';
  async function call(cookie, method, path, body, headers = {}) {
    const res = await fetch(base + path, { method, headers: { origin: base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : await res.arrayBuffer(), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
  }
  const login = async username => (await call(null, 'POST', '/api/v1/auth/login', { username, password })).cookie;
  try {
    const salt = crypto.randomBytes(16), hash = crypto.scryptSync(password, salt, 64);
    await pool.query("INSERT INTO hs_users(username,password_salt,password_hash,role) VALUES($1,$2,$3,'admin')", ['boss-' + tag, salt, hash]);
    const admin = await login('boss-' + tag);
    const record = async (collection, data) => {
      const id = crypto.randomUUID();
      assert.equal((await call(admin, 'POST', '/api/v1/records/' + collection, { id, data })).status, 201);
      return id;
    };
    const ali = await record('craftsmen', { name: 'ali-' + tag });
    const omar = await record('craftsmen', { name: 'omar-' + tag });
    await record('labor', { date: '2026-01-02', craftsman: 'ali-' + tag, days: 2, rate: 300, extra: 50, paid: 700 });
    await record('labor', { date: '2026-01-02', craftsman: 'omar-' + tag, days: 9, rate: 900, paid: 0 });
    await record('tasks', { task: 'task-for-ali-' + tag, responsible: 'ali-' + tag, status: 'new' });
    const user = (username, craftsmanId) => call(admin, 'POST', '/api/v1/users', { username, password, role: 'worker', craftsmanId });
    assert.equal((await user('nolink-' + tag)).body.error, 'craftsman_required');
    assert.equal((await user('ali-' + tag, ali)).status, 201);
    assert.equal((await user('dup-' + tag, ali)).body.error, 'craftsman_already_linked');
    assert.equal((await user('omar-' + tag, omar)).status, 201);
    const a = await login('ali-' + tag), o = await login('omar-' + tag);

    for (const path of ['/api/v1/records/craftsmen', '/api/v1/records/labor', '/api/v1/users', '/api/v1/company-settings', '/api/v1/accounting/accounts', '/api/v1/site-photos', '/API/V1/records/labor']) {
      assert.equal((await call(a, 'GET', path)).status, 403, path);
    }
    let home = (await call(a, 'GET', '/api/v1/worker/home')).body;
    assert.equal(home.pay.earned, 650);
    assert.equal(home.pay.balance, -50);
    assert.equal(home.pay.rows.length, 1);
    assert.deepEqual(home.tasks.map(t => t.task), ['task-for-ali-' + tag]);

    assert.equal((await call(a, 'POST', '/api/v1/worker/punch', { type: 'out' })).body.error, 'no_open_check_in');
    assert.equal((await call(a, 'POST', '/api/v1/worker/punch', { type: 'in', location: { lat: 30, lng: 31 } })).status, 201);
    assert.equal((await call(a, 'POST', '/api/v1/worker/punch', { type: 'in' })).body.error, 'already_checked_in');
    assert.equal((await call(a, 'POST', '/api/v1/worker/punch', { type: 'out' })).status, 201);
    assert.equal((await call(a, 'POST', '/api/v1/worker/material-requests', { items: 'cement x5' })).status, 201);

    // The office edits the request without the hidden link fields; the worker still sees it.
    const listed = (await call(admin, 'GET', '/api/v1/records/materialRequests?limit=500')).body.records.find(r => r.data.craftsman === 'ali-' + tag);
    const { craftsmanId, ...formData } = listed.data;
    assert.equal((await call(admin, 'POST', '/api/v1/records/materialRequests', { id: listed.id, data: { ...formData, status: 'done' } }, { 'if-match': String(listed.version) })).status, 200);
    home = (await call(a, 'GET', '/api/v1/worker/home')).body;
    assert.equal(home.requests[0].status, 'done');
    assert.equal(home.punches.length, 1);
    const other = (await call(o, 'GET', '/api/v1/worker/home')).body;
    assert.equal(other.requests.length + other.punches.length, 0);

    // Legacy office records that contain only a craftsman name are ambiguous
    // when two active craftsmen share that name; neither worker may see them.
    const sharedName = 'shared-' + tag;
    const sharedA = await record('craftsmen', { name: sharedName });
    const sharedB = await record('craftsmen', { name: sharedName });
    await record('labor', { date: '2026-01-03', craftsman: sharedName, days: 7, rate: 1000, paid: 0 });
    await record('tasks', { task: 'legacy-shared-task-' + tag, responsible: sharedName });
    await record('tasks', { task: 'identity-task-a-' + tag, responsible: sharedName, craftsmanId: sharedA });
    await record('tasks', { task: 'identity-task-b-' + tag, responsible: sharedName, craftsmanId: sharedB });
    assert.equal((await user('shared-a-' + tag, sharedA)).status, 201);
    assert.equal((await user('shared-b-' + tag, sharedB)).status, 201);
    const sharedAHome = (await call(await login('shared-a-' + tag), 'GET', '/api/v1/worker/home')).body;
    const sharedBHome = (await call(await login('shared-b-' + tag), 'GET', '/api/v1/worker/home')).body;
    assert.equal(sharedAHome.pay.rows.length, 0);
    assert.equal(sharedBHome.pay.rows.length, 0);
    assert.deepEqual(sharedAHome.tasks.map(t => t.task), ['identity-task-a-' + tag]);
    assert.deepEqual(sharedBHome.tasks.map(t => t.task), ['identity-task-b-' + tag]);

    const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
    assert.equal((await call(a, 'POST', '/api/v1/worker/photos', { image: 'data:image/jpeg;base64,aGVsbG8=' })).body.error, 'invalid_image');
    assert.equal((await call(a, 'POST', '/api/v1/worker/photos', { image: jpeg, caption: tag })).status, 201);
    const photo = (await call(admin, 'GET', '/api/v1/site-photos')).body.photos.find(p => p.caption === tag);
    assert.equal((await call(admin, 'GET', '/api/v1/site-photos/' + photo.id + '/image')).body.byteLength, 7);
    assert.equal((await call(a, 'GET', '/api/v1/site-photos/' + photo.id + '/image')).status, 403);

    // Stopping the account ends access immediately.
    const users = (await call(admin, 'GET', '/api/v1/users')).body.users;
    const id = users.find(u => u.username === 'ali-' + tag).id;
    assert.equal((await call(admin, 'PATCH', '/api/v1/users/' + id, { isActive: false })).status, 200);
    assert.equal((await call(a, 'GET', '/api/v1/worker/home')).status, 401);
  } finally {
    server.close();
    await pool.end();
    setImmediate(() => process.exit(process.exitCode || 0)).unref();
  }
});
