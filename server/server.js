'use strict';

const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { can, allowedCollection, COLLECTIONS } = require('./policy');

const scrypt = promisify(crypto.scrypt);
const app = express();
const production = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT || 3000);
const sessionHours = Number(process.env.SESSION_HOURS || 10);
if (!Number.isInteger(sessionHours) || sessionHours < 1 || sessionHours > 720) throw new Error('SESSION_HOURS must be an integer between 1 and 720');
const cookieName = 'hs_session';
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'disable' ? false : (production ? { rejectUnauthorized: true } : undefined),
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
if (production && !process.env.APP_ORIGIN) throw new Error('APP_ORIGIN is required in production');

app.disable('x-powered-by');
if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
app.use(express.json({ limit: '1mb', strict: true }));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });
const writeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false });

function fail(res, status, code) { return res.status(status).json({ error: code }); }
function validPermissions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  for (const [collection, rule] of Object.entries(value)) {
    if (!COLLECTIONS.has(collection) || !rule || typeof rule !== 'object' || Array.isArray(rule)) return false;
    if (Object.keys(rule).some(key => !['r','w','d'].includes(key))) return false;
    if (Object.values(rule).some(flag => typeof flag !== 'boolean')) return false;
    if (rule.w && !rule.r) return false;
    if (rule.d && (!rule.w || !rule.r)) return false;
  }
  return true;
}
function checkOrigin(req, res, next) {
  const origin = req.get('origin');
  const expected = process.env.APP_ORIGIN;
  if (expected && origin !== expected) return fail(res, 403, 'origin_not_allowed');
  if (production && !origin) return fail(res, 403, 'origin_required');
  next();
}
function cookieOptions() {
  return { httpOnly: true, secure: production, sameSite: 'strict', path: '/api', maxAge: sessionHours * 3600000 };
}
function hashToken(token) { return crypto.createHash('sha256').update(token).digest(); }
async function currentSession(req, res, next) {
  try {
    const token = req.cookiesToken || (req.get('authorization') || '').replace(/^Bearer\s+/i, '') || '';
    if (!token || token.length > 200) return fail(res, 401, 'unauthorized');
    const q = await pool.query(
      'SELECT u.id,u.username,u.role,u.permissions,s.expires_at FROM hs_sessions s JOIN hs_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.is_active=true',
      [hashToken(token)]
    );
    if (!q.rowCount) return fail(res, 401, 'unauthorized');
    req.user = q.rows[0];
    req.sessionToken = token;
    next();
  } catch (e) { next(e); }
}
function readCookie(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === cookieName) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch (_) { return ''; }
    }
  }
  return '';
}
app.use((req, _res, next) => { req.cookiesToken = readCookie(req); next(); });

app.get('/healthz', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, service: 'hassoun-erp-api' }); }
  catch (_) { fail(res, 503, 'database_unavailable'); }
});

app.post('/api/v1/auth/login', checkOrigin, loginLimiter, async (req, res, next) => {
  try {
    const username = typeof req.body.username === 'string' ? req.body.username.trim().slice(0, 80) : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!username || password.length < 1 || password.length > 200) return fail(res, 400, 'invalid_credentials');
    const q = await pool.query('SELECT id,username,password_salt,password_hash,role,permissions,is_active FROM hs_users WHERE username_norm=lower($1)', [username]);
    if (!q.rowCount || !q.rows[0].is_active) { await scrypt(password, Buffer.alloc(16, 7), 64); return fail(res, 401, 'invalid_credentials'); }
    const user = q.rows[0];
    const actual = await scrypt(password, user.password_salt, 64);
    if (!crypto.timingSafeEqual(actual, user.password_hash)) return fail(res, 401, 'invalid_credentials');
    const token = crypto.randomBytes(32).toString('base64url');
    await pool.query('INSERT INTO hs_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+($3 * interval \'1 hour\'))', [hashToken(token), user.id, sessionHours]);
    await pool.query('INSERT INTO hs_audit(user_id,action) VALUES($1,$2)', [user.id, 'login']);
    res.cookie(cookieName, token, cookieOptions());
    res.json({ user: { id: user.id, username: user.username, role: user.role, permissions: user.permissions } });
  } catch (e) { next(e); }
});
app.post('/api/v1/auth/logout', checkOrigin, currentSession, async (req, res, next) => {
  try {
    await pool.query('DELETE FROM hs_sessions WHERE token_hash=$1', [hashToken(req.sessionToken)]);
    await pool.query('INSERT INTO hs_audit(user_id,action) VALUES($1,$2)', [req.user.id, 'logout']);
    res.clearCookie(cookieName, { ...cookieOptions(), maxAge: undefined });
    res.status(204).end();
  } catch (e) { next(e); }
});
app.get('/api/v1/auth/me', currentSession, (req, res) => {
  res.json({ user: { id: req.user.id, username: req.user.username, role: req.user.role, permissions: req.user.permissions } });
});

app.get('/api/v1/records/:collection', currentSession, async (req, res, next) => {
  try {
    const collection = req.params.collection;
    if (!allowedCollection(collection)) return fail(res, 404, 'unknown_collection');
    if (!can(req.user, collection, 'r')) return fail(res, 403, 'forbidden');
    const requestedLimit = Number(req.query.limit);
    const limit = Number.isSafeInteger(requestedLimit) && requestedLimit > 0 ? Math.min(500, requestedLimit) : 200;
    const after = req.query.after === undefined ? 0 : Number(req.query.after);
    if (!Number.isSafeInteger(after) || after < 0) return fail(res, 400, 'invalid_cursor');
    const q = await pool.query(
      'SELECT record_id,payload,version,change_seq,updated_at,deleted_at FROM hs_records WHERE collection=$1 AND change_seq>$2 ORDER BY change_seq LIMIT $3',
      [collection, after, limit]
    );
    const records = q.rows.map(r => ({ id: r.record_id, data: r.payload, version: r.version, cursor: Number(r.change_seq), updatedAt: r.updated_at, deletedAt: r.deleted_at }));
    res.json({ records, limit, nextCursor: records.length ? records[records.length - 1].cursor : after });
  } catch (e) { next(e); }
});

app.post('/api/v1/records/:collection', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  let client;
  try {
    client = await pool.connect();
    const collection = req.params.collection;
    if (!allowedCollection(collection)) return fail(res, 404, 'unknown_collection');
    if (!can(req.user, collection, 'w')) return fail(res, 403, 'forbidden');
    const body = req.body || {};
    const id = body.id;
    const data = body.data;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id || ''))) return fail(res, 400, 'invalid_id');
    if (!data || typeof data !== 'object' || Array.isArray(data)) return fail(res, 400, 'invalid_record');
    await client.query('BEGIN');
    const old = await client.query('SELECT version FROM hs_records WHERE collection=$1 AND record_id=$2 FOR UPDATE', [collection, id]);
    if (old.rowCount) {
      const expected = Number(req.get('if-match'));
      if (!Number.isInteger(expected) || expected !== old.rows[0].version) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'version_conflict', currentVersion: old.rows[0].version });
      }
      const updated = await client.query(`UPDATE hs_records SET payload=$3,version=version+1,change_seq=nextval('hs_record_change_seq'),updated_by=$4,updated_at=now(),deleted_at=NULL WHERE collection=$1 AND record_id=$2 RETURNING record_id,payload,version,updated_at,deleted_at`, [collection,id,data,req.user.id]);
      await client.query('INSERT INTO hs_audit(user_id,action,collection,record_id) VALUES($1,$2,$3,$4)', [req.user.id,'update',collection,id]);
      await client.query('COMMIT');
      return res.json({ record: { id: updated.rows[0].record_id, data: updated.rows[0].payload, version: updated.rows[0].version, updatedAt: updated.rows[0].updated_at, deletedAt: updated.rows[0].deleted_at } });
    }
    if (req.get('if-match')) { await client.query('ROLLBACK'); return fail(res, 409, 'record_missing'); }
    let inserted;
    try {
      inserted = await client.query('INSERT INTO hs_records(collection,record_id,payload,created_by,updated_by) VALUES($1,$2,$3,$4,$4) RETURNING record_id,payload,version,updated_at,deleted_at', [collection,id,data,req.user.id]);
    } catch (e) {
      if (e.code === '23505') { await client.query('ROLLBACK'); return fail(res, 409, 'record_already_exists'); }
      throw e;
    }
    await client.query('INSERT INTO hs_audit(user_id,action,collection,record_id) VALUES($1,$2,$3,$4)', [req.user.id,'create',collection,id]);
    await client.query('COMMIT');
    res.status(201).json({ record: { id: inserted.rows[0].record_id, data: inserted.rows[0].payload, version: inserted.rows[0].version, updatedAt: inserted.rows[0].updated_at, deletedAt: inserted.rows[0].deleted_at } });
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    next(e);
  } finally { if (client) client.release(); }
});
app.delete('/api/v1/records/:collection/:id', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  let client;
  try {
    client = await pool.connect();
    const { collection, id } = req.params;
    if (!allowedCollection(collection)) return fail(res, 404, 'unknown_collection');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return fail(res, 400, 'invalid_id');
    if (!can(req.user, collection, 'd')) return fail(res, 403, 'forbidden');
    const expected = Number(req.get('if-match'));
    if (!Number.isInteger(expected) || expected < 1) return fail(res, 428, 'if_match_required');
    await client.query('BEGIN');
    const q = await client.query(`UPDATE hs_records SET version=version+1,change_seq=nextval('hs_record_change_seq'),deleted_at=now(),updated_at=now(),updated_by=$4 WHERE collection=$1 AND record_id=$2 AND version=$3 AND deleted_at IS NULL RETURNING version`, [collection,id,expected,req.user.id]);
    if (!q.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'version_conflict_or_missing'); }
    await client.query('INSERT INTO hs_audit(user_id,action,collection,record_id) VALUES($1,$2,$3,$4)', [req.user.id,'delete',collection,id]);
    await client.query('COMMIT');
    res.status(204).end();
  } catch (e) { try { await client.query('ROLLBACK'); } catch (_) {} next(e); }
  finally { if (client) client.release(); }
});

app.post('/api/v1/migration/preview', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  let client;
  try {
    if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
    const records = req.body && req.body.records;
    if (!Array.isArray(records) || records.length < 1 || records.length > 250) return fail(res, 400, 'invalid_batch_size');
    const { legacyUuid } = require('./legacy-import');
    const collections = [], legacyIds = [], recordIds = [];
    const seen = new Set();
    let duplicateKeysInBatch = 0;
    for (const item of records) {
      if (!item || !allowedCollection(item.collection)) return fail(res, 400, 'invalid_collection');
      if (typeof item.legacyId !== 'string' || item.legacyId.length < 1 || item.legacyId.length > 200) return fail(res, 400, 'invalid_legacy_id');
      if (!item.data || typeof item.data !== 'object' || Array.isArray(item.data)) return fail(res, 400, 'invalid_record');
      if (Buffer.byteLength(JSON.stringify(item.data), 'utf8') > 64 * 1024) return fail(res, 413, 'record_too_large');
      const key = item.collection + '\\0' + item.legacyId;
      if (seen.has(key)) duplicateKeysInBatch++;
      seen.add(key);
      collections.push(item.collection);
      legacyIds.push(item.legacyId);
      recordIds.push(legacyUuid(item.collection, item.legacyId));
    }
    client = await pool.connect();
    const mapped = await client.query(
      'SELECT m.collection,m.legacy_id FROM hs_legacy_record_map m JOIN unnest($1::text[],$2::text[]) AS i(collection,legacy_id) USING(collection,legacy_id)',
      [collections, legacyIds]
    );
    const collisions = await client.query(
      'SELECT r.collection,r.record_id FROM hs_records r JOIN unnest($1::text[],$2::uuid[]) AS i(collection,record_id) USING(collection,record_id) LEFT JOIN hs_legacy_record_map m USING(collection,record_id) WHERE m.record_id IS NULL',
      [collections, recordIds]
    );
    const alreadyImported = new Set(mapped.rows.map(x => x.collection + '\\0' + x.legacy_id)).size;
    const recordIdCollisions = new Set(collisions.rows.map(x => x.collection + '\\0' + x.record_id)).size;
    const uniqueIncoming = new Set(collections.map((x, i) => x + '\\0' + legacyIds[i])).size;
    res.json({
      total: records.length,
      uniqueIncoming,
      newRecords: Math.max(0, uniqueIncoming - alreadyImported - recordIdCollisions),
      alreadyImported,
      duplicateKeysInBatch,
      recordIdCollisions
    });
  } catch (e) { next(e); }
  finally { if (client) client.release(); }
});

app.post('/api/v1/migration/import', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  let client;
  try {
    if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
    const records = req.body && req.body.records;
    if (!Array.isArray(records) || records.length < 1 || records.length > 250) return fail(res, 400, 'invalid_batch_size');
    for (const item of records) {
      if (!item || !allowedCollection(item.collection)) return fail(res, 400, 'invalid_collection');
      if (typeof item.legacyId !== 'string' || item.legacyId.length < 1 || item.legacyId.length > 200) return fail(res, 400, 'invalid_legacy_id');
      if (!item.data || typeof item.data !== 'object' || Array.isArray(item.data)) return fail(res, 400, 'invalid_record');
      if (Buffer.byteLength(JSON.stringify(item.data), 'utf8') > 64 * 1024) return fail(res, 413, 'record_too_large');
    }

    client = await pool.connect();
    await client.query('BEGIN');
    // One import transaction at a time; retries are safe because the legacy key is unique.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('hs_legacy_import_guard'))");
    let imported = 0, skipped = 0;
    for (const item of records) {
      const existing = await client.query(
        'SELECT record_id FROM hs_legacy_record_map WHERE collection=$1 AND legacy_id=$2',
        [item.collection, item.legacyId]
      );
      if (existing.rowCount) { skipped++; continue; }
      const id = require('./legacy-import').legacyUuid(item.collection, item.legacyId);
      const inserted = await client.query(
        'INSERT INTO hs_records(collection,record_id,payload,created_by,updated_by) VALUES($1,$2,$3,$4,$4) ON CONFLICT(collection,record_id) DO NOTHING RETURNING record_id',
        [item.collection,id,item.data,req.user.id]
      );
      if (!inserted.rowCount) throw Object.assign(new Error('legacy_record_id_collision'), { code: 'LEGACY_ID_COLLISION' });
      await client.query(
        'INSERT INTO hs_legacy_record_map(collection,legacy_id,record_id,imported_by) VALUES($1,$2,$3,$4)',
        [item.collection,item.legacyId,id,req.user.id]
      );
      imported++;
    }
    await client.query(
      'INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)',
      [req.user.id,'legacy_import',{ imported, skipped, collections: [...new Set(records.map(x => x.collection))] }]
    );
    await client.query('COMMIT');
    res.json({ ok: true, imported, skipped, total: records.length });
  } catch (e) {
    if (client) { try { await client.query('ROLLBACK'); } catch (_) {} }
    if (e.code === 'LEGACY_ID_COLLISION') return fail(res, 409, 'legacy_id_collision');
    next(e);
  } finally { if (client) client.release(); }
});

app.get('/api/v1/users', currentSession, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
    const q = await pool.query('SELECT id,username,role,permissions,is_active,created_at FROM hs_users ORDER BY username_norm');
    res.json({ users: q.rows });
  } catch (e) { next(e); }
});
app.post('/api/v1/users', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
    const { username, password, role, permissions = {} } = req.body || {};
    if (typeof username !== 'string' || !/^[\p{L}\p{N}_.-]{3,40}$/u.test(username.trim())) return fail(res, 400, 'invalid_username');
    if (typeof password !== 'string' || password.length < 12 || password.length > 200) return fail(res, 400, 'password_must_be_12_chars');
    if (!['admin','accountant','storekeeper','hr','viewer'].includes(role)) return fail(res, 400, 'invalid_role');
    if (!validPermissions(permissions)) return fail(res, 400, 'invalid_permissions');
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(password, salt, 64);
    const q = await pool.query('INSERT INTO hs_users(username,password_salt,password_hash,role,permissions) VALUES($1,$2,$3,$4,$5) RETURNING id,username,role,permissions,is_active', [username.trim(),salt,hash,role,permissions]);
    await pool.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)', [req.user.id,'user_create',{ username: q.rows[0].username, role }]);
    res.status(201).json({ user: q.rows[0] });
  } catch (e) { if (e.code === '23505') return fail(res, 409, 'username_exists'); next(e); }
});
app.patch('/api/v1/users/:id', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  const client = await pool.connect().catch(next);
  if (!client) return;
  try {
    if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
    const { role, permissions, isActive } = req.body || {};
    if (role !== undefined && !['admin','accountant','storekeeper','hr','viewer'].includes(role)) return fail(res, 400, 'invalid_role');
    if (permissions !== undefined && !validPermissions(permissions)) return fail(res, 400, 'invalid_permissions');
    if (isActive !== undefined && typeof isActive !== 'boolean') return fail(res, 400, 'invalid_active');

    await client.query('BEGIN');
    // Serialize administrator changes so concurrent requests cannot remove the final active admin.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('hs_active_admin_guard'))");
    const target = await client.query('SELECT id,role,is_active FROM hs_users WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!target.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'user_not_found'); }
    const current = target.rows[0];
    const nextRole = role === undefined ? current.role : role;
    const nextActive = isActive === undefined ? current.is_active : isActive;
    if (current.role === 'admin' && current.is_active && (nextRole !== 'admin' || !nextActive)) {
      const others = await client.query("SELECT count(*)::int AS count FROM hs_users WHERE role='admin' AND is_active=true AND id<>$1", [req.params.id]);
      if (others.rows[0].count < 1) {
        await client.query('ROLLBACK');
        return fail(res, 409, 'last_active_admin');
      }
    }
    const q = await client.query(
      'UPDATE hs_users SET role=COALESCE($2,role),permissions=COALESCE($3,permissions),is_active=COALESCE($4,is_active),updated_at=now() WHERE id=$1 RETURNING id,username,role,permissions,is_active',
      [req.params.id, role || null, permissions || null, isActive === undefined ? null : isActive]
    );
    await client.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)', [req.user.id,'user_update',{ targetUserId: req.params.id }]);
    await client.query('COMMIT');
    res.json({ user: q.rows[0] });
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    next(e);
  } finally { client.release(); }
});
app.post('/api/v1/users/:id/password', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (password.length < 12 || password.length > 200) return fail(res, 400, 'password_must_be_12_chars');
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(password, salt, 64);
    const q = await pool.query('UPDATE hs_users SET password_salt=$2,password_hash=$3,updated_at=now() WHERE id=$1 RETURNING id,username', [req.params.id,salt,hash]);
    if (!q.rowCount) return fail(res, 404, 'user_not_found');
    await pool.query('DELETE FROM hs_sessions WHERE user_id=$1', [req.params.id]);
    await pool.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)', [req.user.id,'user_password_reset',{ targetUserId: req.params.id }]);
    res.json({ ok: true, user: q.rows[0] });
  } catch (e) { next(e); }
});

app.get('/api/v1/audit', currentSession, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
    const q = await pool.query('SELECT id,user_id,action,collection,record_id,details,created_at FROM hs_audit ORDER BY id DESC LIMIT 500');
    res.json({ events: q.rows });
  } catch (e) { next(e); }
});

app.use((err, _req, res, _next) => {
  const id = crypto.randomUUID();
  console.error('request failed', id, err && err.message);
  if (res.headersSent) return;
  res.status(500).json({ error: 'internal_error', requestId: id });
});
const server = app.listen(port, () => console.log('HASSOUN ERP API listening on ' + port));
async function shutdown() { server.close(); await pool.end(); process.exit(0); }
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
