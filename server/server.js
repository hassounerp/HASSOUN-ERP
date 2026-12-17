'use strict';

const express = require('express');
const path = require('node:path');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { can, allowedCollection, ROLE_READ, ROLE_WRITE } = require('./policy');
const { validPermissions, isUuid, parseLimit } = require('./validation');
const userManagement = require('./user-management');
const inventory = require('./inventory');
const projectCosting = require('./project-costing');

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
const appOrigin = process.env.APP_ORIGIN || process.env.DEPLOY_PRIME_URL || process.env.URL || process.env.RENDER_EXTERNAL_URL || '';
if (production && !appOrigin) throw new Error('APP_ORIGIN or RENDER_EXTERNAL_URL is required in production');

app.disable('x-powered-by');
if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
app.use(express.json({ limit: '1mb', strict: true }));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });
const writeLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false });

function fail(res, status, code) { return res.status(status).json({ error: code }); }
function accountingSourceModuleForCollection(collection) {
  return ({ clientPayments: 'client_payments', expenses: 'expenses', purchases: 'purchases', supplierPayments: 'supplier_payments', subPayments: 'sub_payments', transfers: 'transfers', cheques: 'cheques' })[collection] || null;
}

function checkOrigin(req, res, next) {
  const origin = req.get('origin');
  const expected = appOrigin;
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
      'SELECT u.id,u.username,u.role,u.permissions,u.can_manage_users,u.created_by,s.expires_at FROM hs_sessions s JOIN hs_users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.is_active=true',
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

app.get('/api/v1/setup/status', async (_req, res, next) => {
  try {
    const q = await pool.query('SELECT EXISTS(SELECT 1 FROM hs_users) AS has_users');
    res.set('Cache-Control', 'no-store');
    res.json({ needsInitialAdmin: !q.rows[0].has_users });
  } catch (e) { next(e); }
});

app.post('/api/v1/setup/bootstrap', checkOrigin, loginLimiter, async (req, res, next) => {
  const configuredToken = Buffer.from(process.env.HS_BOOTSTRAP_TOKEN || '', 'utf8');
  const suppliedToken = Buffer.from(req.get('x-bootstrap-token') || '', 'utf8');
  if (configuredToken.length < 32 || suppliedToken.length !== configuredToken.length ||
      !crypto.timingSafeEqual(suppliedToken, configuredToken)) {
    return fail(res, 404, 'setup_unavailable');
  }
  try {
    const { validateBootstrapInput, createInitialAdmin } = require('./initial-admin');
    const checked = validateBootstrapInput(req.body && req.body.username, req.body && req.body.password);
    if (!checked.ok) return fail(res, 400, checked.error);
    const admin = await createInitialAdmin(pool, checked.username, req.body.password);
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ ok: true, user: { id: admin.id, username: admin.username, role: 'admin' } });
  } catch (e) {
    if (e.code === 'ADMIN_ALREADY_EXISTS') return fail(res, 409, 'initial_admin_already_exists');
    next(e);
  }
});

app.get('/healthz', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, service: 'hassoun-erp-api' }); }
  catch (_) { fail(res, 503, 'database_unavailable'); }
});

const COMPANY_SETTING_LIMITS = Object.freeze({ company: 160, tagline: 240, rep: 160, phone: 40, address: 300, email: 254, tax: 80, commercial: 80 });
function validateCompanySettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(COMPANY_SETTING_LIMITS);
  if (Object.keys(value).some(key => !keys.includes(key))) return null;
  const settings = {};
  for (const key of keys) {
    const field = value[key] === undefined || value[key] === null ? '' : value[key];
    if (typeof field !== 'string' || field.length > COMPANY_SETTING_LIMITS[key]) return null;
    settings[key] = field.trim();
  }
  return settings;
}

app.get('/api/v1/settings', currentSession, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
    const q = await pool.query('SELECT settings,updated_at FROM hs_company_settings WHERE singleton_id=1');
    res.set('Cache-Control', 'no-store, private');
    res.json({ settings: q.rows[0] ? q.rows[0].settings : {}, updatedAt: q.rows[0] ? q.rows[0].updated_at : null });
  } catch (e) { next(e); }
});

app.put('/api/v1/settings', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
  const settings = validateCompanySettings(req.body && req.body.settings);
  if (!settings) return fail(res, 400, 'invalid_company_settings');
  const client = await pool.connect().catch(next);
  if (!client) return;
  try {
    await client.query('BEGIN');
    const q = await client.query(
      'INSERT INTO hs_company_settings(singleton_id,settings,updated_by,updated_at) VALUES(1,$1,$2,now()) ON CONFLICT(singleton_id) DO UPDATE SET settings=EXCLUDED.settings,updated_by=EXCLUDED.updated_by,updated_at=now() RETURNING settings,updated_at',
      [settings, req.user.id]
    );
    await client.query(
      'INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)',
      [req.user.id, 'company_settings_update', { fields: Object.keys(settings) }]
    );
    await client.query('COMMIT');
    res.set('Cache-Control', 'no-store, private');
    res.json({ ok: true, settings: q.rows[0].settings, updatedAt: q.rows[0].updated_at });
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    next(e);
  } finally { client.release(); }
});

app.post('/api/v1/auth/login', checkOrigin, loginLimiter, async (req, res, next) => {
  try {
    const username = typeof req.body.username === 'string' ? req.body.username.trim().slice(0, 80) : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!username || password.length < 1 || password.length > 200) return fail(res, 400, 'invalid_credentials');
    const q = await pool.query('SELECT id,username,password_salt,password_hash,role,permissions,is_active,can_manage_users FROM hs_users WHERE username_norm=lower($1)', [username]);
    if (!q.rowCount || !q.rows[0].is_active) { await scrypt(password, Buffer.alloc(16, 7), 64); return fail(res, 401, 'invalid_credentials'); }
    const user = q.rows[0];
    const actual = await scrypt(password, user.password_salt, 64);
    if (!crypto.timingSafeEqual(actual, user.password_hash)) return fail(res, 401, 'invalid_credentials');
    const token = crypto.randomBytes(32).toString('base64url');
    await pool.query('INSERT INTO hs_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+($3 * interval \'1 hour\'))', [hashToken(token), user.id, sessionHours]);
    await pool.query('INSERT INTO hs_audit(user_id,action) VALUES($1,$2)', [user.id, 'login']);
    res.cookie(cookieName, token, cookieOptions());
    res.json({ user: { id: user.id, username: user.username, role: user.role, permissions: user.permissions, can_manage_users: user.can_manage_users } });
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
  res.json({ user: { id: req.user.id, username: req.user.username, role: req.user.role, permissions: req.user.permissions, can_manage_users: req.user.can_manage_users } });
});

app.get('/api/v1/records/:collection', currentSession, async (req, res, next) => {
  try {
    const collection = req.params.collection;
    if (!allowedCollection(collection)) return fail(res, 404, 'unknown_collection');
    if (!can(req.user, collection, 'r')) return fail(res, 403, 'forbidden');
    const limit = parseLimit(req.query.limit);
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
    if (!isUuid(String(id || ''))) return fail(res, 400, 'invalid_id');
    if (!data || typeof data !== 'object' || Array.isArray(data)) return fail(res, 400, 'invalid_record');
    if (['items','purchases','issues'].includes(collection)) {
      const checkedInventory = inventory.validateInventoryRecord(collection, data);
      if (!checkedInventory.ok) return fail(res, 400, checkedInventory.error);
    }
    await client.query('BEGIN');
    const old = await client.query('SELECT version,payload FROM hs_records WHERE collection=$1 AND record_id=$2 FOR UPDATE', [collection, id]);
    if (collection === 'items') {
      const oldData = old.rowCount ? old.rows[0].payload : null;
      const stockCheck = await inventory.lockAndCheckItemChange(client, { data, id, oldData });
      if (!stockCheck.ok) { await client.query('ROLLBACK'); return fail(res, stockCheck.status || 409, stockCheck.error); }
    } else if (['purchases','issues'].includes(collection)) {
      const oldData = old.rowCount ? old.rows[0].payload : null;
      const stockCheck = await inventory.lockAndCheckMovement(client, { collection, data, id, oldData });
      if (!stockCheck.ok) { await client.query('ROLLBACK'); return fail(res, stockCheck.status || 400, stockCheck.error); }
    }
    if (old.rowCount) {
      const sourceModule = accountingSourceModuleForCollection(collection);
      if (sourceModule) {
        const postedSource = await client.query('SELECT 1 FROM hs_journals WHERE source_module=$1 AND source_record_id=$2', [sourceModule,id]);
        if (postedSource.rowCount) { await client.query('ROLLBACK'); return fail(res,409,'accounting_source_already_posted_immutable'); }
      }
      if (collection === 'clientCertificates' || collection === 'subcontractCertificates') {
        const moduleName = collection === 'clientCertificates' ? 'client_certificates' : 'subcontract_certificates';
        const posted = await client.query('SELECT 1 FROM hs_journals WHERE source_module=$1 AND source_record_id=$2', [moduleName,id]);
        if (posted.rowCount) { await client.query('ROLLBACK'); return fail(res,409,'certificate_already_posted_immutable'); }
        if ((data.status === 'معتمد' || old.rows[0].payload.status === 'معتمد') && req.user.role !== 'admin') {
          await client.query('ROLLBACK'); return fail(res,403,'certificate_approval_requires_admin');
        }
      }
      const expected = Number(req.get('if-match'));
      if (!Number.isInteger(expected) || expected !== old.rows[0].version) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'version_conflict', currentVersion: old.rows[0].version });
      }
      const updated = await client.query(`UPDATE hs_records SET payload=$3,version=version+1,updated_by=$4,updated_at=now(),deleted_at=NULL WHERE collection=$1 AND record_id=$2 RETURNING record_id,payload,version,updated_at,deleted_at`, [collection,id,data,req.user.id]);
      await client.query('INSERT INTO hs_audit(user_id,action,collection,record_id) VALUES($1,$2,$3,$4)', [req.user.id,'update',collection,id]);
      await client.query('COMMIT');
      return res.json({ record: { id: updated.rows[0].record_id, data: updated.rows[0].payload, version: updated.rows[0].version, updatedAt: updated.rows[0].updated_at, deletedAt: updated.rows[0].deleted_at } });
    }
    if ((collection === 'clientCertificates' || collection === 'subcontractCertificates') && data.status === 'معتمد' && req.user.role !== 'admin') {
      await client.query('ROLLBACK'); return fail(res,403,'certificate_approval_requires_admin');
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
    if (!isUuid(id)) return fail(res, 400, 'invalid_id');
    if (!can(req.user, collection, 'd')) return fail(res, 403, 'forbidden');
    const expected = Number(req.get('if-match'));
    if (!Number.isInteger(expected) || expected < 1) return fail(res, 428, 'if_match_required');
    await client.query('BEGIN');
    if (['items','purchases','issues'].includes(collection)) {
      const movement = await client.query('SELECT payload FROM hs_records WHERE collection=$1 AND record_id=$2 AND deleted_at IS NULL FOR UPDATE', [collection,id]);
      if (!movement.rowCount) { await client.query('ROLLBACK'); return fail(res,409,'version_conflict_or_missing'); }
      const stockCheck = collection === 'items'
        ? await inventory.lockAndCheckItemDelete(client, { data: movement.rows[0].payload })
        : await inventory.lockAndCheckDelete(client, { collection, data: movement.rows[0].payload });
      if (!stockCheck.ok) { await client.query('ROLLBACK'); return fail(res,stockCheck.status || 409,stockCheck.error); }
    }
    const sourceModule = accountingSourceModuleForCollection(collection);
    if (sourceModule) {
      const source = await client.query('SELECT 1 FROM hs_records WHERE collection=$1 AND record_id=$2 AND deleted_at IS NULL FOR UPDATE', [collection,id]);
      const postedSource = await client.query('SELECT 1 FROM hs_journals WHERE source_module=$1 AND source_record_id=$2', [sourceModule,id]);
      if (postedSource.rowCount) { await client.query('ROLLBACK'); return fail(res,409,'accounting_source_already_posted_immutable'); }
      if (!source.rowCount) { await client.query('ROLLBACK'); return fail(res,409,'version_conflict_or_missing'); }
    }
    if (collection === 'clientCertificates' || collection === 'subcontractCertificates') {
      const moduleName = collection === 'clientCertificates' ? 'client_certificates' : 'subcontract_certificates';
      const certificate = await client.query('SELECT payload FROM hs_records WHERE collection=$1 AND record_id=$2 AND deleted_at IS NULL FOR UPDATE', [collection,id]);
      const posted = await client.query('SELECT 1 FROM hs_journals WHERE source_module=$1 AND source_record_id=$2', [moduleName,id]);
      if (posted.rowCount) { await client.query('ROLLBACK'); return fail(res,409,'certificate_already_posted_immutable'); }
      if (certificate.rowCount && certificate.rows[0].payload.status === 'معتمد' && req.user.role !== 'admin') { await client.query('ROLLBACK'); return fail(res,403,'certificate_approval_requires_admin'); }
    }
    const q = await client.query(`UPDATE hs_records SET version=version+1,deleted_at=now(),updated_at=now(),updated_by=$4 WHERE collection=$1 AND record_id=$2 AND version=$3 AND deleted_at IS NULL RETURNING version`, [collection,id,expected,req.user.id]);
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
    if (!userManagement.canManageUsers(req.user)) return fail(res, 403, 'forbidden');
    const q = req.user.role === 'admin'
      ? await pool.query('SELECT id,username,role,permissions,is_active,can_manage_users,created_by,created_at FROM hs_users ORDER BY username_norm')
      : await pool.query('SELECT id,username,role,permissions,is_active,can_manage_users,created_by,created_at FROM hs_users WHERE created_by=$1 ORDER BY username_norm', [req.user.id]);
    res.json({ users: q.rows });
  } catch (e) { next(e); }
});
app.post('/api/v1/users', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  try {
    if (!userManagement.canManageUsers(req.user)) return fail(res, 403, 'forbidden');
    const { username, password, role, permissions = {} } = req.body || {};
    if (typeof username !== 'string' || !/^[\p{L}\p{N}_.-]{3,40}$/u.test(username.trim())) return fail(res, 400, 'invalid_username');
    if (typeof password !== 'string' || password.length < 12 || password.length > 200) return fail(res, 400, 'password_must_be_12_chars');
    if (!userManagement.canCreateRole(req.user, role)) return fail(res, 403, 'forbidden_role');
    if (!validPermissions(permissions)) return fail(res, 400, 'invalid_permissions');
    if (!userManagement.permissionsWithinAuthority(req.user, permissions, can, ROLE_READ, ROLE_WRITE)) return fail(res, 403, 'permissions_exceed_manager_scope');
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(password, salt, 64);
    const q = await pool.query(
      'INSERT INTO hs_users(username,password_salt,password_hash,role,permissions,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,username,role,permissions,is_active,can_manage_users,created_by',
      [username.trim(),salt,hash,role,permissions,req.user.id]
    );
    await pool.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)', [req.user.id,'user_create',{ username: q.rows[0].username, role, delegated: req.user.role !== 'admin' }]);
    res.status(201).json({ user: q.rows[0] });
  } catch (e) { if (e.code === '23505') return fail(res, 409, 'username_exists'); next(e); }
});
app.patch('/api/v1/users/:id', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  const client = await pool.connect().catch(next);
  if (!client) return;
  try {
    const { role, permissions, isActive, canManageUsers } = req.body || {};
    if (role !== undefined && !['admin','accountant','storekeeper','hr','viewer'].includes(role)) return fail(res, 400, 'invalid_role');
    if (permissions !== undefined && !validPermissions(permissions)) return fail(res, 400, 'invalid_permissions');
    if (permissions !== undefined && !userManagement.permissionsWithinAuthority(req.user, permissions, can, ROLE_READ, ROLE_WRITE)) return fail(res, 403, 'permissions_exceed_manager_scope');
    if (isActive !== undefined && typeof isActive !== 'boolean') return fail(res, 400, 'invalid_active');
    if (canManageUsers !== undefined && typeof canManageUsers !== 'boolean') return fail(res, 400, 'invalid_can_manage_users');
    if (canManageUsers !== undefined && !userManagement.canGrantUserManager(req.user)) return fail(res, 403, 'forbidden');
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('hs_active_admin_guard'))");
    const target = await client.query('SELECT id,role,is_active,created_by,can_manage_users FROM hs_users WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!target.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'user_not_found'); }
    const current = target.rows[0];
    if (!userManagement.canManageTarget(req.user, current)) { await client.query('ROLLBACK'); return fail(res, 403, 'forbidden'); }
    if (!userManagement.canCreateRole(req.user, role === undefined ? current.role : role)) { await client.query('ROLLBACK'); return fail(res, 403, 'forbidden_role'); }
    const nextRole = role === undefined ? current.role : role;
    const nextActive = isActive === undefined ? current.is_active : isActive;
    if (current.role === 'admin' && current.is_active && (nextRole !== 'admin' || !nextActive)) {
      const others = await client.query("SELECT count(*)::int AS count FROM hs_users WHERE role='admin' AND is_active=true AND id<>$1", [req.params.id]);
      if (others.rows[0].count < 1) { await client.query('ROLLBACK'); return fail(res, 409, 'last_active_admin'); }
    }
    const q = await client.query(
      'UPDATE hs_users SET role=COALESCE($2,role),permissions=COALESCE($3,permissions),is_active=COALESCE($4,is_active),can_manage_users=COALESCE($5,can_manage_users),updated_at=now() WHERE id=$1 RETURNING id,username,role,permissions,is_active,can_manage_users,created_by',
      [req.params.id, role || null, permissions || null, isActive === undefined ? null : isActive, canManageUsers === undefined ? null : canManageUsers]
    );
    await client.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)', [req.user.id,'user_update',{ targetUserId: req.params.id, canManageUsers: canManageUsers === undefined ? null : canManageUsers }]);
    await client.query('COMMIT');
    res.json({ user: q.rows[0] });
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    next(e);
  } finally { client.release(); }
});
app.post('/api/v1/users/:id/password', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  try {
    if (!userManagement.canManageUsers(req.user)) return fail(res, 403, 'forbidden');
    const target = await pool.query('SELECT id,role,created_by FROM hs_users WHERE id=$1', [req.params.id]);
    if (!target.rowCount) return fail(res, 404, 'user_not_found');
    if (!userManagement.canManageTarget(req.user, target.rows[0])) return fail(res, 403, 'forbidden');
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (password.length < 12 || password.length > 200) return fail(res, 400, 'password_must_be_12_chars');
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(password, salt, 64);
    const q = await pool.query('UPDATE hs_users SET password_salt=$2,password_hash=$3,updated_at=now() WHERE id=$1 RETURNING id,username', [req.params.id,salt,hash]);
    await pool.query('DELETE FROM hs_sessions WHERE user_id=$1', [req.params.id]);
    await pool.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)', [req.user.id,'user_password_reset',{ targetUserId: req.params.id }]);
    res.json({ ok: true, user: q.rows[0] });
  } catch (e) { next(e); }
});


/* Double-entry accounting API. Posted journals are immutable; corrections use a reversing journal. */
const accounting = require('./accounting');

app.get('/api/v1/backup/full', currentSession, async (req, res, next) => {
  let client;
  try {
    if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
    client = await pool.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const [records, accounts, periods, journals, lines, audit, settings, migrations] = await Promise.all([
      client.query('SELECT collection,record_id,payload,version,change_seq,created_by,updated_by,created_at,updated_at,deleted_at FROM hs_records ORDER BY collection,record_id'),
      client.query('SELECT code,name,account_type,parent_code,is_active,created_by,created_at FROM hs_accounts ORDER BY code'),
      client.query('SELECT id,name,start_date,end_date,is_closed,closed_by,closed_at,created_by,created_at FROM hs_accounting_periods ORDER BY start_date,id'),
      client.query('SELECT id,journal_no,period_id,journal_date,description,reference,reversal_of,status,total,created_by,created_at,source_module,source_record_id FROM hs_journals ORDER BY journal_no'),
      client.query('SELECT id,journal_id,line_no,account_code,debit,credit,memo FROM hs_journal_lines ORDER BY journal_id,line_no'),
      client.query('SELECT id,user_id,action,collection,record_id,details,created_at FROM hs_audit ORDER BY id'),
      client.query('SELECT singleton_id,settings,updated_by,updated_at FROM hs_company_settings WHERE singleton_id=1'),
      client.query('SELECT name,applied_at FROM hs_schema_migrations ORDER BY name')
    ]);
    const snapshot = {
      app: 'HASSOUN ERP',
      format: 'hassoun-central-business-backup',
      formatVersion: 1,
      createdAt: new Date().toISOString(),
      databaseSnapshot: true,
      excludedForSecurity: ['password hashes and salts', 'active login sessions'],
      data: {
        records: records.rows,
        accounts: accounts.rows,
        accountingPeriods: periods.rows,
        journals: journals.rows,
        journalLines: lines.rows,
        audit: audit.rows,
        companySettings: settings.rows[0] || null,
        appliedMigrations: migrations.rows
      }
    };
    const body = JSON.stringify(snapshot);
    if (Buffer.byteLength(body, 'utf8') > 4 * 1024 * 1024) {
      await client.query('ROLLBACK');
      client.release(); client = null;
      return fail(res, 413, 'backup_too_large_use_database_provider_backup');
    }
    await client.query('COMMIT');
    res.set('Cache-Control', 'no-store, private');
    res.set('Content-Disposition', 'attachment; filename="HASSOUN_ERP_Central_Backup_' + new Date().toISOString().slice(0,10) + '.json"');
    res.type('application/json').send(body);
  } catch (e) {
    if (client) try { await client.query('ROLLBACK'); } catch (_) {}
    next(e);
  } finally { if (client) client.release(); }
});

app.get('/api/v1/projects/material-costs', currentSession, async (req, res, next) => {
  try {
    for (const collection of ['projects', 'items', 'purchases', 'issues']) {
      if (!can(req.user, collection, 'r')) return fail(res, 403, 'forbidden');
    }
    const q = await pool.query(
      "SELECT collection,payload FROM hs_records WHERE collection=ANY($1::text[]) AND deleted_at IS NULL",
      [['items', 'purchases', 'issues']]
    );
    const grouped = { items: [], purchases: [], issues: [] };
    for (const row of q.rows) grouped[row.collection].push(row.payload);
    const report = projectCosting.computeProjectMaterialCosts(grouped);
    res.set('Cache-Control', 'no-store');
    res.json({ ...report, generatedAt: new Date().toISOString() });
  } catch (e) { next(e); }
});

function canAccount(req, action) { return can(req.user, 'accounts', action); }
function centsText(cents) { return (Math.floor(cents / 100)).toString() + '.' + String(cents % 100).padStart(2, '0'); }

app.get('/api/v1/accounting/accounts', currentSession, async (req, res, next) => {
  try {
    if (!canAccount(req, 'r')) return fail(res, 403, 'forbidden');
    const q = await pool.query(`
      SELECT a.code,a.name,a.account_type,a.parent_code,a.is_active,
        COALESCE(SUM(l.debit-l.credit) FILTER (WHERE j.status='posted'),0)::numeric(18,2)::text AS net_balance
      FROM hs_accounts a
      LEFT JOIN hs_journal_lines l ON l.account_code=a.code
      LEFT JOIN hs_journals j ON j.id=l.journal_id
      GROUP BY a.code ORDER BY a.code
    `);
    res.json({ accounts: q.rows });
  } catch (e) { next(e); }
});
app.post('/api/v1/accounting/accounts', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  try {
    if (!canAccount(req, 'w')) return fail(res, 403, 'forbidden');
    const checked = accounting.validateAccount(req.body);
    if (!checked.ok) return fail(res, 400, checked.error);
    const a = checked.account;
    const q = await pool.query(
      'INSERT INTO hs_accounts(code,name,account_type,parent_code,created_by) VALUES($1,$2,$3,$4,$5) RETURNING code,name,account_type,parent_code,is_active',
      [a.code,a.name,a.type,a.parentCode,req.user.id]
    );
    await pool.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)', [req.user.id,'account_create',{ code: a.code, type: a.type }]);
    res.status(201).json({ account: q.rows[0] });
  } catch (e) {
    if (e.code === '23505') return fail(res, 409, 'account_code_exists');
    if (e.code === '23503') return fail(res, 400, 'parent_account_not_found');
    next(e);
  }
});


app.patch('/api/v1/accounting/accounts/:code', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w')) return fail(res, 403, 'forbidden');
  if (!/^[0-9A-Za-z._-]{2,30}$/.test(req.params.code)) return fail(res, 400, 'invalid_account_code');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('hs_account_hierarchy_guard'))");
    const found = await client.query('SELECT code,name,account_type,parent_code,is_active FROM hs_accounts WHERE code=$1 FOR UPDATE', [req.params.code]);
    if (!found.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'account_not_found'); }
    const checked = accounting.validateAccountUpdate(req.body, found.rows[0]);
    if (!checked.ok) { await client.query('ROLLBACK'); return fail(res, 400, checked.error); }
    const nextAccount = checked.account;
    if (nextAccount.parentCode) {
      const parent = await client.query('SELECT code,account_type,is_active FROM hs_accounts WHERE code=$1', [nextAccount.parentCode]);
      if (!parent.rowCount || !parent.rows[0].is_active) { await client.query('ROLLBACK'); return fail(res, 400, 'parent_account_not_found_or_inactive'); }
      if (parent.rows[0].account_type !== found.rows[0].account_type) { await client.query('ROLLBACK'); return fail(res, 400, 'parent_account_type_mismatch'); }
      const cycle = await client.query('WITH RECURSIVE ancestors(code,parent_code) AS (SELECT code,parent_code FROM hs_accounts WHERE code=$1 UNION ALL SELECT a.code,a.parent_code FROM hs_accounts a JOIN ancestors x ON a.code=x.parent_code) SELECT 1 FROM ancestors WHERE code=$2 LIMIT 1', [nextAccount.parentCode, req.params.code]);
      if (cycle.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'account_hierarchy_cycle'); }
    }
    if (!nextAccount.isActive && found.rows[0].is_active) {
      const used = await client.query('SELECT 1 FROM hs_journal_lines WHERE account_code=$1 LIMIT 1', [req.params.code]);
      if (used.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'account_has_journal_history'); }
      const children = await client.query('SELECT 1 FROM hs_accounts WHERE parent_code=$1 AND is_active=true LIMIT 1', [req.params.code]);
      if (children.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'account_has_active_children'); }
    }
    const updated = await client.query('UPDATE hs_accounts SET name=$2,parent_code=$3,is_active=$4 WHERE code=$1 RETURNING code,name,account_type,parent_code,is_active', [req.params.code,nextAccount.name,nextAccount.parentCode,nextAccount.isActive]);
    await client.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)', [req.user.id,'account_update',{ code:req.params.code, name:nextAccount.name, parentCode:nextAccount.parentCode, isActive:nextAccount.isActive }]);
    await client.query('COMMIT');
    res.json({ account: updated.rows[0] });
  } catch (e) {
    if (client) try { await client.query('ROLLBACK'); } catch (_) {}
    if (e.code === '23503') return fail(res, 400, 'parent_account_not_found');
    next(e);
  } finally { if (client) client.release(); }
});

app.get('/api/v1/accounting/periods', currentSession, async (req, res, next) => {
  try {
    if (!canAccount(req, 'r')) return fail(res, 403, 'forbidden');
    const q = await pool.query('SELECT id,name,start_date,end_date,is_closed,closed_at FROM hs_accounting_periods ORDER BY start_date DESC');
    res.json({ periods: q.rows });
  } catch (e) { next(e); }
});
app.post('/api/v1/accounting/periods', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  const checked = accounting.validatePeriod(req.body);
  if (!checked.ok) return fail(res, 400, checked.error);
  if (!canAccount(req, 'w')) return fail(res, 403, 'forbidden');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('hs_accounting_period_guard'))");
    const p = checked.period;
    const overlap = await client.query('SELECT 1 FROM hs_accounting_periods WHERE daterange(start_date,end_date,\'[]\') && daterange($1::date,$2::date,\'[]\') LIMIT 1', [p.startDate,p.endDate]);
    if (overlap.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'period_overlap'); }
    const q = await client.query('INSERT INTO hs_accounting_periods(name,start_date,end_date,created_by) VALUES($1,$2,$3,$4) RETURNING id,name,start_date,end_date,is_closed', [p.name,p.startDate,p.endDate,req.user.id]);
    await client.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)', [req.user.id,'accounting_period_create',{ periodId:q.rows[0].id }]);
    await client.query('COMMIT');
    res.status(201).json({ period:q.rows[0] });
  } catch (e) { if(client)try{await client.query('ROLLBACK')}catch(_){} next(e); }
  finally { if(client)client.release(); }
});
app.post('/api/v1/accounting/periods/:id/close', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  let client;
  try {
    client=await pool.connect(); await client.query('BEGIN');
    // Lock the period first so a concurrent journal post cannot race the close check.
    const open=await client.query('SELECT id FROM hs_accounting_periods WHERE id=$1 AND is_closed=false FOR UPDATE',[req.params.id]);
    if(!open.rowCount){await client.query('ROLLBACK');return fail(res,404,'open_period_not_found')}
    const drafts=await client.query("SELECT 1 FROM hs_journals WHERE period_id=$1 AND status='draft' LIMIT 1",[req.params.id]);
    if(drafts.rowCount){await client.query('ROLLBACK');return fail(res,409,'period_has_draft_journals')}
    const q=await client.query('UPDATE hs_accounting_periods SET is_closed=true,closed_by=$2,closed_at=now() WHERE id=$1 AND is_closed=false RETURNING id,name', [req.params.id,req.user.id]);
    if(!q.rowCount){await client.query('ROLLBACK');return fail(res,404,'open_period_not_found')}
    await client.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)',[req.user.id,'accounting_period_close',{periodId:req.params.id}]);
    await client.query('COMMIT');res.json({period:q.rows[0],isClosed:true});
  } catch(e){if(client)try{await client.query('ROLLBACK')}catch(_){} next(e)}
  finally{if(client)client.release()}
});

app.get('/api/v1/accounting/journals', currentSession, async (req, res, next) => {
  try {
    if (!canAccount(req, 'r')) return fail(res, 403, 'forbidden');
    const limit=parseLimit(req.query.limit,100,500);
    const q=await pool.query(`
      SELECT j.id,j.journal_no,j.journal_date,j.description,j.reference,j.status,j.reversal_of,j.total::text,j.source_module,j.source_record_id,j.created_at,p.name AS period_name
      FROM hs_journals j JOIN hs_accounting_periods p ON p.id=j.period_id
      ORDER BY j.journal_no DESC LIMIT $1
    `,[limit]);
    res.json({journals:q.rows,limit});
  } catch(e){next(e)}
});
app.get('/api/v1/accounting/journals/:id', currentSession, async (req, res, next) => {
  try {
    if (!canAccount(req, 'r')) return fail(res, 403, 'forbidden');
    if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
    const head=await pool.query('SELECT id,journal_no,journal_date,description,reference,status,reversal_of,total::text,source_module,source_record_id,created_at FROM hs_journals WHERE id=$1',[req.params.id]);
    if(!head.rowCount)return fail(res,404,'journal_not_found');
    const lines=await pool.query('SELECT l.line_no,l.account_code,a.name AS account_name,l.debit::text,l.credit::text,l.memo FROM hs_journal_lines l JOIN hs_accounts a ON a.code=l.account_code WHERE l.journal_id=$1 ORDER BY l.line_no',[req.params.id]);
    res.json({journal:{...head.rows[0],lines:lines.rows}});
  } catch(e){next(e)}
});
app.post('/api/v1/accounting/sources/client-payments/:id/post', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w') || !can(req.user, 'clientPayments', 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const source = await client.query(
      "SELECT payload FROM hs_records WHERE collection='clientPayments' AND record_id=$1 AND deleted_at IS NULL FOR UPDATE",
      [req.params.id]
    );
    if (!source.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'journal_source_not_found'); }

    const existing = await client.query(
      "SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='client_payments' AND source_record_id=$1",
      [req.params.id]
    );
    if (existing.rowCount) {
      await client.query('COMMIT');
      return res.json({ journal: existing.rows[0], posted: true, alreadyPosted: true });
    }

    const built = accounting.buildClientReceiptJournal(source.rows[0].payload);
    if (!built.ok) { await client.query('ROLLBACK'); return fail(res, 400, built.error); }
    const checked = accounting.validateJournal(built.journal);
    if (!checked.ok) { await client.query('ROLLBACK'); return fail(res, 400, checked.error); }
    const j = checked.journal;

    const accounts = await client.query(
      "SELECT code,account_type FROM hs_accounts WHERE code=ANY($1::text[]) AND is_active=true",
      [[j.lines[0].accountCode, '1100']]
    );
    if (accounts.rowCount !== 2 || accounts.rows.some(a => a.account_type !== 'asset')) {
      await client.query('ROLLBACK');
      return fail(res, 400, 'client_receipt_accounts_must_be_active_assets');
    }

    const period = await client.query(
      'SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE',
      [j.date]
    );
    if (!period.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_missing'); }
    if (period.rows[0].is_closed) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_closed'); }

    const head = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,reference,total,created_by,source_module,source_record_id) VALUES($1,$2,$3,$4,$5,$6,'client_payments',$7) RETURNING id,journal_no,journal_date,description,reference,total::text,created_at,source_module,source_record_id",
      [period.rows[0].id,j.date,j.description,j.reference,centsText(j.totalCents),req.user.id,req.params.id]
    );
    for (let i = 0; i < j.lines.length; i++) {
      const line = j.lines[i];
      await client.query(
        'INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)',
        [head.rows[0].id,i+1,line.accountCode,centsText(line.debitCents),centsText(line.creditCents),line.memo]
      );
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1", [head.rows[0].id]);
    await client.query(
      "INSERT INTO hs_audit(user_id,action,collection,record_id,details) VALUES($1,'client_receipt_auto_post','clientPayments',$2,$3)",
      [req.user.id,req.params.id,{journalId:head.rows[0].id,journalNo:head.rows[0].journal_no,total:centsText(j.totalCents)}]
    );
    await client.query('COMMIT');
    res.status(201).json({ journal: { ...head.rows[0], lines: j.lines.length }, posted: true, alreadyPosted: false });
  } catch (e) {
    if (client) try { await client.query('ROLLBACK'); } catch (_) {}
    if (e.code === '23505' && e.constraint === 'hs_journals_source_identity_uidx') {
      const existing = await pool.query(
        "SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='client_payments' AND source_record_id=$1",
        [req.params.id]
      );
      if (existing.rowCount) return res.json({ journal: existing.rows[0], posted: true, alreadyPosted: true });
      return fail(res, 409, 'journal_source_already_posted');
    }
    next(e);
  } finally {
    if (client) client.release();
  }
});

app.post('/api/v1/accounting/sources/expenses/:id/post', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w') || !can(req.user, 'expenses', 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const source = await client.query(
      "SELECT payload FROM hs_records WHERE collection='expenses' AND record_id=$1 AND deleted_at IS NULL FOR UPDATE",
      [req.params.id]
    );
    if (!source.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'journal_source_not_found'); }
    const existing = await client.query(
      "SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='expenses' AND source_record_id=$1",
      [req.params.id]
    );
    if (existing.rowCount) {
      await client.query('COMMIT');
      return res.json({ journal: existing.rows[0], posted: true, alreadyPosted: true });
    }
    const built = accounting.buildExpenseJournal(source.rows[0].payload);
    if (!built.ok) { await client.query('ROLLBACK'); return fail(res, 400, built.error); }
    const checked = accounting.validateJournal(built.journal);
    if (!checked.ok) { await client.query('ROLLBACK'); return fail(res, 400, checked.error); }
    const j = checked.journal;
    const accounts = await client.query(
      "SELECT code,account_type FROM hs_accounts WHERE code=ANY($1::text[]) AND is_active=true",
      [[j.lines[0].accountCode, j.lines[1].accountCode]]
    );
    if (accounts.rowCount !== 2 ||
        accounts.rows.find(a => a.code === j.lines[0].accountCode)?.account_type !== 'expense' ||
        accounts.rows.find(a => a.code === j.lines[1].accountCode)?.account_type !== 'asset') {
      await client.query('ROLLBACK');
      return fail(res, 400, 'expense_accounts_must_be_active_expense_and_asset');
    }
    const period = await client.query(
      'SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE',
      [j.date]
    );
    if (!period.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_missing'); }
    if (period.rows[0].is_closed) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_closed'); }
    const head = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,reference,total,created_by,source_module,source_record_id) VALUES($1,$2,$3,$4,$5,$6,'expenses',$7) RETURNING id,journal_no,journal_date,description,reference,total::text,created_at,source_module,source_record_id",
      [period.rows[0].id,j.date,j.description,j.reference,centsText(j.totalCents),req.user.id,req.params.id]
    );
    for (let i=0;i<j.lines.length;i++) {
      const line=j.lines[i];
      await client.query(
        'INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)',
        [head.rows[0].id,i+1,line.accountCode,centsText(line.debitCents),centsText(line.creditCents),line.memo]
      );
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1",[head.rows[0].id]);
    await client.query(
      "INSERT INTO hs_audit(user_id,action,collection,record_id,details) VALUES($1,'expense_auto_post','expenses',$2,$3)",
      [req.user.id,req.params.id,{journalId:head.rows[0].id,journalNo:head.rows[0].journal_no,total:centsText(j.totalCents)}]
    );
    await client.query('COMMIT');
    res.status(201).json({journal:{...head.rows[0],lines:j.lines.length},posted:true,alreadyPosted:false});
  } catch(e) {
    if(client)try{await client.query('ROLLBACK')}catch(_){}
    if(e.code==='23505'&&e.constraint==='hs_journals_source_identity_uidx'){
      const existing=await pool.query("SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='expenses' AND source_record_id=$1",[req.params.id]);
      if(existing.rowCount)return res.json({journal:existing.rows[0],posted:true,alreadyPosted:true});
      return fail(res,409,'journal_source_already_posted');
    }
    next(e);
  } finally { if(client)client.release(); }
});

app.post('/api/v1/accounting/sources/supplier-payments/:id/post', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w') || !can(req.user, 'supplierPayments', 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const source = await client.query(
      "SELECT payload FROM hs_records WHERE collection='supplierPayments' AND record_id=$1 AND deleted_at IS NULL FOR UPDATE",
      [req.params.id]
    );
    if (!source.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'journal_source_not_found'); }
    const existing = await client.query(
      "SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='supplier_payments' AND source_record_id=$1",
      [req.params.id]
    );
    if (existing.rowCount) {
      await client.query('COMMIT');
      return res.json({ journal: existing.rows[0], posted: true, alreadyPosted: true });
    }
    const built = accounting.buildSupplierPaymentJournal(source.rows[0].payload);
    if (!built.ok) { await client.query('ROLLBACK'); return fail(res, 400, built.error); }
    const checked = accounting.validateJournal(built.journal);
    if (!checked.ok) { await client.query('ROLLBACK'); return fail(res, 400, checked.error); }
    const j = checked.journal;
    const accounts = await client.query(
      "SELECT code,account_type FROM hs_accounts WHERE code=ANY($1::text[]) AND is_active=true",
      [[j.lines[0].accountCode, j.lines[1].accountCode]]
    );
    if (accounts.rowCount !== 2 ||
        accounts.rows.find(a => a.code === j.lines[0].accountCode)?.account_type !== 'liability' ||
        accounts.rows.find(a => a.code === j.lines[1].accountCode)?.account_type !== 'asset') {
      await client.query('ROLLBACK');
      return fail(res, 400, 'supplier_payment_accounts_must_be_active_liability_and_asset');
    }
    const period = await client.query(
      'SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE',
      [j.date]
    );
    if (!period.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_missing'); }
    if (period.rows[0].is_closed) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_closed'); }
    const head = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,reference,total,created_by,source_module,source_record_id) VALUES($1,$2,$3,$4,$5,$6,'supplier_payments',$7) RETURNING id,journal_no,journal_date,description,reference,total::text,created_at,source_module,source_record_id",
      [period.rows[0].id,j.date,j.description,j.reference,centsText(j.totalCents),req.user.id,req.params.id]
    );
    for (let i=0;i<j.lines.length;i++) {
      const line=j.lines[i];
      await client.query(
        'INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)',
        [head.rows[0].id,i+1,line.accountCode,centsText(line.debitCents),centsText(line.creditCents),line.memo]
      );
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1",[head.rows[0].id]);
    await client.query(
      "INSERT INTO hs_audit(user_id,action,collection,record_id,details) VALUES($1,'supplier_payment_auto_post','supplierPayments',$2,$3)",
      [req.user.id,req.params.id,{journalId:head.rows[0].id,journalNo:head.rows[0].journal_no,total:centsText(j.totalCents)}]
    );
    await client.query('COMMIT');
    res.status(201).json({journal:{...head.rows[0],lines:j.lines.length},posted:true,alreadyPosted:false});
  } catch(e) {
    if(client)try{await client.query('ROLLBACK')}catch(_){}
    if(e.code==='23505'&&e.constraint==='hs_journals_source_identity_uidx'){
      const existing=await pool.query("SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='supplier_payments' AND source_record_id=$1",[req.params.id]);
      if(existing.rowCount)return res.json({journal:existing.rows[0],posted:true,alreadyPosted:true});
      return fail(res,409,'journal_source_already_posted');
    }
    next(e);
  } finally { if(client)client.release(); }
});

app.post('/api/v1/accounting/sources/purchases/:id/post', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w') || !can(req.user, 'purchases', 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const source = await client.query(
      "SELECT payload FROM hs_records WHERE collection='purchases' AND record_id=$1 AND deleted_at IS NULL FOR UPDATE",
      [req.params.id]
    );
    if (!source.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'journal_source_not_found'); }
    const existing = await client.query(
      "SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='purchases' AND source_record_id=$1",
      [req.params.id]
    );
    if (existing.rowCount) {
      await client.query('COMMIT');
      return res.json({ journal: existing.rows[0], posted: true, alreadyPosted: true });
    }
    const built = accounting.buildPurchaseJournal(source.rows[0].payload);
    if (!built.ok) { await client.query('ROLLBACK'); return fail(res, 400, built.error); }
    const checked = accounting.validateJournal(built.journal);
    if (!checked.ok) { await client.query('ROLLBACK'); return fail(res, 400, checked.error); }
    const j = checked.journal;
    const accounts = await client.query(
      "SELECT code,account_type FROM hs_accounts WHERE code=ANY($1::text[]) AND is_active=true",
      [[j.lines[0].accountCode, j.lines[1].accountCode]]
    );
    const debitAccount = accounts.rows.find(a => a.code === j.lines[0].accountCode);
    const creditAccount = accounts.rows.find(a => a.code === j.lines[1].accountCode);
    const validDebit = debitAccount && ['asset','expense'].includes(debitAccount.account_type);
    const validCredit = creditAccount && (source.rows[0].payload.payment === 'آجل'
      ? creditAccount.account_type === 'liability'
      : creditAccount.account_type === 'asset');
    if (accounts.rowCount !== 2 || !validDebit || !validCredit) {
      await client.query('ROLLBACK');
      return fail(res, 400, 'purchase_accounts_must_match_selected_debit_and_credit_types');
    }
    const period = await client.query(
      'SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE',
      [j.date]
    );
    if (!period.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_missing'); }
    if (period.rows[0].is_closed) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_closed'); }
    const head = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,reference,total,created_by,source_module,source_record_id) VALUES($1,$2,$3,$4,$5,$6,'purchases',$7) RETURNING id,journal_no,journal_date,description,reference,total::text,created_at,source_module,source_record_id",
      [period.rows[0].id,j.date,j.description,j.reference,centsText(j.totalCents),req.user.id,req.params.id]
    );
    for (let i=0;i<j.lines.length;i++) {
      const line=j.lines[i];
      await client.query(
        'INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)',
        [head.rows[0].id,i+1,line.accountCode,centsText(line.debitCents),centsText(line.creditCents),line.memo]
      );
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1",[head.rows[0].id]);
    await client.query(
      "INSERT INTO hs_audit(user_id,action,collection,record_id,details) VALUES($1,'purchase_auto_post','purchases',$2,$3)",
      [req.user.id,req.params.id,{journalId:head.rows[0].id,journalNo:head.rows[0].journal_no,total:centsText(j.totalCents)}]
    );
    await client.query('COMMIT');
    res.status(201).json({journal:{...head.rows[0],lines:j.lines.length},posted:true,alreadyPosted:false});
  } catch(e) {
    if(client)try{await client.query('ROLLBACK')}catch(_){}
    if(e.code==='23505'&&e.constraint==='hs_journals_source_identity_uidx'){
      const existing=await pool.query("SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='purchases' AND source_record_id=$1",[req.params.id]);
      if(existing.rowCount)return res.json({journal:existing.rows[0],posted:true,alreadyPosted:true});
      return fail(res,409,'journal_source_already_posted');
    }
    next(e);
  } finally { if(client)client.release(); }
});

app.post('/api/v1/accounting/sources/supplier-payments/:id/post', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w') || !can(req.user, 'supplierPayments', 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const source = await client.query(
      "SELECT payload FROM hs_records WHERE collection='supplierPayments' AND record_id=$1 AND deleted_at IS NULL FOR UPDATE",
      [req.params.id]
    );
    if (!source.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'journal_source_not_found'); }
    const existing = await client.query(
      "SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='supplier_payments' AND source_record_id=$1",
      [req.params.id]
    );
    if (existing.rowCount) {
      await client.query('COMMIT');
      return res.json({ journal: existing.rows[0], posted: true, alreadyPosted: true });
    }
    const built = accounting.buildSupplierPaymentJournal(source.rows[0].payload);
    if (!built.ok) { await client.query('ROLLBACK'); return fail(res, 400, built.error); }
    const checked = accounting.validateJournal(built.journal);
    if (!checked.ok) { await client.query('ROLLBACK'); return fail(res, 400, checked.error); }
    const j = checked.journal;
    const accounts = await client.query(
      "SELECT code,account_type FROM hs_accounts WHERE code=ANY($1::text[]) AND is_active=true",
      [[j.lines[0].accountCode, j.lines[1].accountCode]]
    );
    if (accounts.rowCount !== 2 ||
        accounts.rows.find(a => a.code === j.lines[0].accountCode)?.account_type !== 'liability' ||
        accounts.rows.find(a => a.code === j.lines[1].accountCode)?.account_type !== 'asset') {
      await client.query('ROLLBACK');
      return fail(res, 400, 'supplier_payment_accounts_must_be_active_liability_and_asset');
    }
    const period = await client.query(
      'SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE',
      [j.date]
    );
    if (!period.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_missing'); }
    if (period.rows[0].is_closed) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_closed'); }
    const head = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,reference,total,created_by,source_module,source_record_id) VALUES($1,$2,$3,$4,$5,$6,'supplier_payments',$7) RETURNING id,journal_no,journal_date,description,reference,total::text,created_at,source_module,source_record_id",
      [period.rows[0].id,j.date,j.description,j.reference,centsText(j.totalCents),req.user.id,req.params.id]
    );
    for (let i=0;i<j.lines.length;i++) {
      const line=j.lines[i];
      await client.query(
        'INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)',
        [head.rows[0].id,i+1,line.accountCode,centsText(line.debitCents),centsText(line.creditCents),line.memo]
      );
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1",[head.rows[0].id]);
    await client.query(
      "INSERT INTO hs_audit(user_id,action,collection,record_id,details) VALUES($1,'supplier_payment_auto_post','supplierPayments',$2,$3)",
      [req.user.id,req.params.id,{journalId:head.rows[0].id,journalNo:head.rows[0].journal_no,total:centsText(j.totalCents)}]
    );
    await client.query('COMMIT');
    res.status(201).json({journal:{...head.rows[0],lines:j.lines.length},posted:true,alreadyPosted:false});
  } catch(e) {
    if(client)try{await client.query('ROLLBACK')}catch(_){}
    if(e.code==='23505'&&e.constraint==='hs_journals_source_identity_uidx'){
      const existing=await pool.query("SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='supplier_payments' AND source_record_id=$1",[req.params.id]);
      if(existing.rowCount)return res.json({journal:existing.rows[0],posted:true,alreadyPosted:true});
      return fail(res,409,'journal_source_already_posted');
    }
    next(e);
  } finally { if(client)client.release(); }
});

app.post('/api/v1/accounting/sources/transfers/:id/post', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w') || !can(req.user, 'transfers', 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const source = await client.query("SELECT payload FROM hs_records WHERE collection='transfers' AND record_id=$1 AND deleted_at IS NULL FOR UPDATE", [req.params.id]);
    if (!source.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'journal_source_not_found'); }
    const existing = await client.query("SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='transfers' AND source_record_id=$1", [req.params.id]);
    if (existing.rowCount) { await client.query('COMMIT'); return res.json({ journal: existing.rows[0], posted: true, alreadyPosted: true }); }
    const built = accounting.buildTransferJournal(source.rows[0].payload);
    if (!built.ok) { await client.query('ROLLBACK'); return fail(res, 400, built.error); }
    const checked = accounting.validateJournal(built.journal);
    if (!checked.ok) { await client.query('ROLLBACK'); return fail(res, 400, checked.error); }
    const j = checked.journal;
    const accounts = await client.query("SELECT code,account_type FROM hs_accounts WHERE code=ANY($1::text[]) AND is_active=true", [[j.lines[0].accountCode,j.lines[1].accountCode]]);
    if (accounts.rowCount !== 2 || accounts.rows.some(a => a.account_type !== 'asset')) {
      await client.query('ROLLBACK');
      return fail(res, 400, 'transfer_accounts_must_be_active_assets');
    }
    const period = await client.query('SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE', [j.date]);
    if (!period.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_missing'); }
    if (period.rows[0].is_closed) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_closed'); }
    const head = await client.query("INSERT INTO hs_journals(period_id,journal_date,description,reference,total,created_by,source_module,source_record_id) VALUES($1,$2,$3,$4,$5,$6,'transfers',$7) RETURNING id,journal_no,journal_date,description,reference,total::text,created_at,source_module,source_record_id", [period.rows[0].id,j.date,j.description,j.reference,centsText(j.totalCents),req.user.id,req.params.id]);
    for (let i=0;i<j.lines.length;i++) {
      const line=j.lines[i];
      await client.query('INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)', [head.rows[0].id,i+1,line.accountCode,centsText(line.debitCents),centsText(line.creditCents),line.memo]);
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1", [head.rows[0].id]);
    await client.query("INSERT INTO hs_audit(user_id,action,collection,record_id,details) VALUES($1,'treasury_transfer_auto_post','transfers',$2,$3)", [req.user.id,req.params.id,{journalId:head.rows[0].id,journalNo:head.rows[0].journal_no,total:centsText(j.totalCents)}]);
    await client.query('COMMIT');
    res.status(201).json({journal:{...head.rows[0],lines:j.lines.length},posted:true,alreadyPosted:false});
  } catch(e) {
    if(client)try{await client.query('ROLLBACK')}catch(_){}
    if(e.code==='23505'&&e.constraint==='hs_journals_source_identity_uidx'){
      const existing=await pool.query("SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='transfers' AND source_record_id=$1",[req.params.id]);
      if(existing.rowCount)return res.json({journal:existing.rows[0],posted:true,alreadyPosted:true});
      return fail(res,409,'journal_source_already_posted');
    }
    next(e);
  } finally { if(client)client.release(); }
});

app.post('/api/v1/accounting/sources/subcontractor-payments/:id/post', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w') || !can(req.user, 'subPayments', 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const source = await client.query(
      "SELECT payload FROM hs_records WHERE collection='subPayments' AND record_id=$1 AND deleted_at IS NULL FOR UPDATE",
      [req.params.id]
    );
    if (!source.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'journal_source_not_found'); }
    const existing = await client.query(
      "SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='sub_payments' AND source_record_id=$1",
      [req.params.id]
    );
    if (existing.rowCount) {
      await client.query('COMMIT');
      return res.json({ journal: existing.rows[0], posted: true, alreadyPosted: true });
    }
    const built = accounting.buildSubcontractorPaymentJournal(source.rows[0].payload);
    if (!built.ok) { await client.query('ROLLBACK'); return fail(res, 400, built.error); }
    const checked = accounting.validateJournal(built.journal);
    if (!checked.ok) { await client.query('ROLLBACK'); return fail(res, 400, checked.error); }
    const j = checked.journal;
    const accounts = await client.query(
      "SELECT code,account_type FROM hs_accounts WHERE code=ANY($1::text[]) AND is_active=true",
      [[j.lines[0].accountCode, j.lines[1].accountCode]]
    );
    if (accounts.rowCount !== 2 ||
        accounts.rows.find(a => a.code === j.lines[0].accountCode)?.account_type !== 'liability' ||
        accounts.rows.find(a => a.code === j.lines[1].accountCode)?.account_type !== 'asset') {
      await client.query('ROLLBACK');
      return fail(res, 400, 'subcontractor_payment_accounts_must_be_active_liability_and_asset');
    }
    const period = await client.query(
      'SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE',
      [j.date]
    );
    if (!period.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_missing'); }
    if (period.rows[0].is_closed) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_closed'); }
    const head = await client.query(
      "INSERT INTO hs_journals(period_id,journal_date,description,reference,total,created_by,source_module,source_record_id) VALUES($1,$2,$3,$4,$5,$6,'sub_payments',$7) RETURNING id,journal_no,journal_date,description,reference,total::text,created_at,source_module,source_record_id",
      [period.rows[0].id,j.date,j.description,j.reference,centsText(j.totalCents),req.user.id,req.params.id]
    );
    for (let i=0;i<j.lines.length;i++) {
      const line=j.lines[i];
      await client.query(
        'INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)',
        [head.rows[0].id,i+1,line.accountCode,centsText(line.debitCents),centsText(line.creditCents),line.memo]
      );
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1",[head.rows[0].id]);
    await client.query(
      "INSERT INTO hs_audit(user_id,action,collection,record_id,details) VALUES($1,'subcontractor_payment_auto_post','subPayments',$2,$3)",
      [req.user.id,req.params.id,{journalId:head.rows[0].id,journalNo:head.rows[0].journal_no,total:centsText(j.totalCents)}]
    );
    await client.query('COMMIT');
    res.status(201).json({journal:{...head.rows[0],lines:j.lines.length},posted:true,alreadyPosted:false});
  } catch(e) {
    if(client)try{await client.query('ROLLBACK')}catch(_){}
    if(e.code==='23505'&&e.constraint==='hs_journals_source_identity_uidx'){
      const existing=await pool.query("SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='sub_payments' AND source_record_id=$1",[req.params.id]);
      if(existing.rowCount)return res.json({journal:existing.rows[0],posted:true,alreadyPosted:true});
      return fail(res,409,'journal_source_already_posted');
    }
    next(e);
  } finally { if(client)client.release(); }
});


async function postApprovedCertificate(req, res, next, config) {
  if (!canAccount(req, 'w') || !can(req.user, config.collection, 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const source = await client.query('SELECT payload FROM hs_records WHERE collection=$1 AND record_id=$2 AND deleted_at IS NULL FOR UPDATE', [config.collection, req.params.id]);
    if (!source.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'journal_source_not_found'); }
    const existing = await client.query('SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module=$1 AND source_record_id=$2', [config.module, req.params.id]);
    if (existing.rowCount) { await client.query('COMMIT'); return res.json({ journal: existing.rows[0], posted: true, alreadyPosted: true }); }
    const built = config.builder(source.rows[0].payload);
    if (!built.ok) { await client.query('ROLLBACK'); return fail(res, 400, built.error); }
    const checked = accounting.validateJournal(built.journal);
    if (!checked.ok) { await client.query('ROLLBACK'); return fail(res, 400, checked.error); }
    const j = checked.journal;
    const codes = [...new Set(j.lines.map(line => line.accountCode))];
    const accounts = await client.query('SELECT code,account_type FROM hs_accounts WHERE code=ANY($1::text[]) AND is_active=true', [codes]);
    const types = new Map(accounts.rows.map(row => [row.code, row.account_type]));
    if (accounts.rowCount !== codes.length || types.get(j.lines[0].accountCode) !== built.expectedTypes.debit || types.get(j.lines[1].accountCode) !== built.expectedTypes.credit) {
      await client.query('ROLLBACK'); return fail(res, 400, config.accountError);
    }
    const period = await client.query('SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE', [j.date]);
    if (!period.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_missing'); }
    if (period.rows[0].is_closed) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_closed'); }
    const head = await client.query('INSERT INTO hs_journals(period_id,journal_date,description,reference,total,created_by,source_module,source_record_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,journal_no,journal_date,description,reference,total::text,created_at,source_module,source_record_id',
      [period.rows[0].id,j.date,j.description,j.reference,centsText(j.totalCents),req.user.id,config.module,req.params.id]);
    for (let i=0;i<j.lines.length;i++) {
      const line=j.lines[i];
      await client.query('INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)', [head.rows[0].id,i+1,line.accountCode,centsText(line.debitCents),centsText(line.creditCents),line.memo]);
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1", [head.rows[0].id]);
    await client.query('INSERT INTO hs_audit(user_id,action,collection,record_id,details) VALUES($1,$2,$3,$4,$5)', [req.user.id,config.auditAction,config.collection,req.params.id,{journalId:head.rows[0].id,journalNo:head.rows[0].journal_no,total:centsText(j.totalCents)}]);
    await client.query('COMMIT');
    return res.status(201).json({journal:{...head.rows[0],lines:j.lines.length},posted:true,alreadyPosted:false});
  } catch (error) {
    if (client) try { await client.query('ROLLBACK'); } catch (_) {}
    if (error.code==='23505' && error.constraint==='hs_journals_source_identity_uidx') {
      const existing = await pool.query('SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module=$1 AND source_record_id=$2', [config.module,req.params.id]);
      if (existing.rowCount) return res.json({journal:existing.rows[0],posted:true,alreadyPosted:true});
      return fail(res,409,'journal_source_already_posted');
    }
    return next(error);
  } finally { if (client) client.release(); }
}
app.post('/api/v1/accounting/sources/client-certificates/:id/post', checkOrigin, writeLimiter, currentSession, (req,res,next) =>
  postApprovedCertificate(req,res,next,{collection:'clientCertificates',module:'client_certificates',builder:accounting.buildClientCertificateJournal,accountError:'client_certificate_accounts_must_be_active_asset_and_revenue',auditAction:'client_certificate_auto_post'}));
app.post('/api/v1/accounting/sources/subcontract-certificates/:id/post', checkOrigin, writeLimiter, currentSession, (req,res,next) =>
  postApprovedCertificate(req,res,next,{collection:'subcontractCertificates',module:'subcontract_certificates',builder:accounting.buildSubcontractCertificateJournal,accountError:'subcontract_certificate_accounts_must_be_active_expense_and_liability',auditAction:'subcontract_certificate_auto_post'}));

app.post('/api/v1/accounting/sources/cheques/:id/settle', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w') || !can(req.user, 'cheques', 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const source = await client.query("SELECT payload FROM hs_records WHERE collection='cheques' AND record_id=$1 AND deleted_at IS NULL FOR UPDATE", [req.params.id]);
    if (!source.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'journal_source_not_found'); }
    const existing = await client.query("SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='cheques' AND source_record_id=$1", [req.params.id]);
    if (existing.rowCount) { await client.query('COMMIT'); return res.json({ journal: existing.rows[0], posted: true, alreadyPosted: true }); }
    const built = accounting.buildChequeSettlementJournal(source.rows[0].payload);
    if (!built.ok) { await client.query('ROLLBACK'); return fail(res, 400, built.error); }
    const checked = accounting.validateJournal(built.journal);
    if (!checked.ok) { await client.query('ROLLBACK'); return fail(res, 400, checked.error); }
    const j = checked.journal;
    const accounts = await client.query("SELECT code,account_type FROM hs_accounts WHERE code=ANY($1::text[]) AND is_active=true", [[j.lines[0].accountCode,j.lines[1].accountCode]]);
    const debitAccount = accounts.rows.find(a => a.code === j.lines[0].accountCode);
    const creditAccount = accounts.rows.find(a => a.code === j.lines[1].accountCode);
    if (accounts.rowCount !== 2 || !debitAccount || !creditAccount ||
        debitAccount.account_type !== built.expectedTypes.debit || creditAccount.account_type !== built.expectedTypes.credit) {
      await client.query('ROLLBACK');
      return fail(res, 400, 'cheque_accounts_must_match_settlement_types');
    }
    const period = await client.query('SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE', [j.date]);
    if (!period.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_missing'); }
    if (period.rows[0].is_closed) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_closed'); }
    const head = await client.query("INSERT INTO hs_journals(period_id,journal_date,description,reference,total,created_by,source_module,source_record_id) VALUES($1,$2,$3,$4,$5,$6,'cheques',$7) RETURNING id,journal_no,journal_date,description,reference,total::text,created_at,source_module,source_record_id", [period.rows[0].id,j.date,j.description,j.reference,centsText(j.totalCents),req.user.id,req.params.id]);
    for (let i=0;i<j.lines.length;i++) {
      const line=j.lines[i];
      await client.query('INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)', [head.rows[0].id,i+1,line.accountCode,centsText(line.debitCents),centsText(line.creditCents),line.memo]);
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1", [head.rows[0].id]);
    await client.query("INSERT INTO hs_audit(user_id,action,collection,record_id,details) VALUES($1,'cheque_settlement_auto_post','cheques',$2,$3)", [req.user.id,req.params.id,{journalId:head.rows[0].id,journalNo:head.rows[0].journal_no,total:centsText(j.totalCents),direction:source.rows[0].payload.direction}]);
    await client.query('COMMIT');
    res.status(201).json({journal:{...head.rows[0],lines:j.lines.length},posted:true,alreadyPosted:false});
  } catch(e) {
    if(client)try{await client.query('ROLLBACK')}catch(_){}
    if(e.code==='23505'&&e.constraint==='hs_journals_source_identity_uidx'){
      const existing=await pool.query("SELECT id,journal_no,journal_date,description,total::text,source_module,source_record_id FROM hs_journals WHERE source_module='cheques' AND source_record_id=$1",[req.params.id]);
      if(existing.rowCount)return res.json({journal:existing.rows[0],posted:true,alreadyPosted:true});
      return fail(res,409,'journal_source_already_posted');
    }
    next(e);
  } finally { if(client)client.release(); }
});

app.post('/api/v1/accounting/sources/cheques/:id/reverse-returned', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w') || !can(req.user, 'cheques', 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const source = await client.query("SELECT payload FROM hs_records WHERE collection='cheques' AND record_id=$1 AND deleted_at IS NULL FOR UPDATE", [req.params.id]);
    if (!source.rowCount) { await client.query('ROLLBACK'); return fail(res, 404, 'journal_source_not_found'); }
    const record = source.rows[0].payload;
    if (record.status !== 'مرتد') { await client.query('ROLLBACK'); return fail(res, 400, 'cheque_not_returned'); }
    if (!accounting.validDate(record.returnDate)) { await client.query('ROLLBACK'); return fail(res, 400, 'invalid_cheque_return_date'); }
    const original = await client.query("SELECT id,journal_no,journal_date,description,reference,total::text FROM hs_journals WHERE source_module='cheques' AND source_record_id=$1 AND status='posted' FOR UPDATE", [req.params.id]);
    if (!original.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'cheque_settlement_journal_missing'); }
    const already = await client.query("SELECT id,journal_no,journal_date,total::text FROM hs_journals WHERE reversal_of=$1", [original.rows[0].id]);
    if (already.rowCount) { await client.query('COMMIT'); return res.json({ journal: already.rows[0], reversed: true, alreadyReversed: true }); }
    const lines = await client.query("SELECT l.account_code,l.debit::text,l.credit::text,l.memo,a.is_active FROM hs_journal_lines l JOIN hs_accounts a ON a.code=l.account_code WHERE l.journal_id=$1 ORDER BY l.line_no", [original.rows[0].id]);
    if (lines.rowCount < 2 || lines.rows.some(line => !line.is_active)) { await client.query('ROLLBACK'); return fail(res, 409, 'cheque_reversal_accounts_inactive'); }
    const built = accounting.buildReturnedChequeReversalJournal(record, lines.rows);
    if (!built.ok) { await client.query('ROLLBACK'); return fail(res, 400, built.error); }
    const j = built.journal;
    const period = await client.query('SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE', [j.date]);
    if (!period.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_missing'); }
    if (period.rows[0].is_closed) { await client.query('ROLLBACK'); return fail(res, 409, 'accounting_period_closed'); }
    const head = await client.query("INSERT INTO hs_journals(period_id,journal_date,description,reference,reversal_of,total,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,journal_no,journal_date,description,reference,total::text,created_at,reversal_of", [period.rows[0].id,j.date,j.description,j.reference,original.rows[0].id,centsText(j.totalCents),req.user.id]);
    for (let i=0;i<j.lines.length;i++) {
      const line=j.lines[i];
      await client.query('INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)', [head.rows[0].id,i+1,line.accountCode,centsText(line.debitCents),centsText(line.creditCents),line.memo]);
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1", [head.rows[0].id]);
    await client.query("INSERT INTO hs_audit(user_id,action,collection,record_id,details) VALUES($1,'returned_cheque_reversal','cheques',$2,$3)", [req.user.id,req.params.id,{journalId:head.rows[0].id,journalNo:head.rows[0].journal_no,reversalOf:original.rows[0].id,total:original.rows[0].total}]);
    await client.query('COMMIT');
    res.status(201).json({journal:head.rows[0],reversed:true,alreadyReversed:false});
  } catch(e) {
    if(client)try{await client.query('ROLLBACK')}catch(_){}
    if(e.code==='23505'&&e.constraint==='hs_journals_reversal_of_key') {
      const existing=await pool.query("SELECT id,journal_no,journal_date,total::text FROM hs_journals WHERE reversal_of=(SELECT id FROM hs_journals WHERE source_module='cheques' AND source_record_id=$1)",[req.params.id]);
      if(existing.rowCount)return res.json({journal:existing.rows[0],reversed:true,alreadyReversed:true});
      return fail(res,409,'cheque_already_reversed');
    }
    next(e);
  } finally { if(client)client.release(); }
});

app.post('/api/v1/accounting/journals', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w')) return fail(res, 403, 'forbidden');
  const checked=accounting.validateJournal(req.body);
  if(!checked.ok)return fail(res,400,checked.error);
  const sourceCheck=accounting.validateJournalSource(req.body);
  if(!sourceCheck.ok)return fail(res,400,sourceCheck.error);
  let client;
  try{
    client=await pool.connect();await client.query('BEGIN');
    const j=checked.journal;
    const source=sourceCheck.source;
    if(source){
      const sourceCollection=({
        client_payments:'clientPayments',
        supplier_payments:'supplierPayments',
        sub_payments:'subPayments',
        expenses:'expenses',
        purchases:'purchases',
        transfers:'transfers',
        cheques:'cheques'
      })[source.module];
      const exists=await client.query('SELECT 1 FROM hs_records WHERE collection=$1 AND record_id=$2 AND deleted_at IS NULL FOR SHARE',[sourceCollection,source.recordId]);
      if(!exists.rowCount){await client.query('ROLLBACK');return fail(res,404,'journal_source_not_found')}
    }
    const period=await client.query('SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE',[j.date]);
    if(!period.rowCount){await client.query('ROLLBACK');return fail(res,409,'accounting_period_missing')}
    if(period.rows[0].is_closed){await client.query('ROLLBACK');return fail(res,409,'accounting_period_closed')}
    const codes=[...new Set(j.lines.map(x=>x.accountCode))];
    const accounts=await client.query('SELECT code FROM hs_accounts WHERE code=ANY($1::text[]) AND is_active=true',[codes]);
    if(accounts.rowCount!==codes.length){await client.query('ROLLBACK');return fail(res,400,'inactive_or_unknown_account')}
    const head=await client.query(
      'INSERT INTO hs_journals(period_id,journal_date,description,reference,total,created_by,source_module,source_record_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,journal_no,journal_date,description,reference,total::text,created_at,source_module,source_record_id',
      [period.rows[0].id,j.date,j.description,j.reference,centsText(j.totalCents),req.user.id,source?.module||null,source?.recordId||null]
    );
    for(let i=0;i<j.lines.length;i++){
      const line=j.lines[i];
      await client.query('INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)',
        [head.rows[0].id,i+1,line.accountCode,centsText(line.debitCents),centsText(line.creditCents),line.memo]);
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1",[head.rows[0].id]);
    await client.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)',[req.user.id,'journal_post',{journalId:head.rows[0].id,journalNo:head.rows[0].journal_no,total:centsText(j.totalCents)}]);
    await client.query('COMMIT');
    res.status(201).json({journal:{...head.rows[0],lines:j.lines.length},posted:true});
  }catch(e){
    if(client)try{await client.query('ROLLBACK')}catch(_){}
    if(e.code==='23505' && e.constraint==='hs_journals_source_identity_uidx')return fail(res,409,'journal_source_already_posted');
    next(e);
  }
  finally{if(client)client.release()}
});



app.post('/api/v1/accounting/journals/:id/reverse', checkOrigin, writeLimiter, currentSession, async (req, res, next) => {
  if (!canAccount(req, 'w')) return fail(res, 403, 'forbidden');
  if (!isUuid(req.params.id)) return fail(res, 400, 'invalid_id');
  const body=req.body||{};
  const date=body.date;
  const description=typeof body.description==='string'&&body.description.trim()?body.description.trim():null;
  if(!accounting.validDate(date)|| (description&&description.length>500))return fail(res,400,'invalid_reversal');
  let client;
  try{
    client=await pool.connect();await client.query('BEGIN');
    const source=await client.query('SELECT id,journal_no,total::text,description FROM hs_journals WHERE id=$1 AND status=\'posted\' FOR UPDATE',[req.params.id]);
    if(!source.rowCount){await client.query('ROLLBACK');return fail(res,404,'journal_not_found')}
    const period=await client.query('SELECT id,is_closed FROM hs_accounting_periods WHERE start_date<=$1 AND end_date>=$1 FOR UPDATE',[date]);
    if(!period.rowCount){await client.query('ROLLBACK');return fail(res,409,'accounting_period_missing')}
    if(period.rows[0].is_closed){await client.query('ROLLBACK');return fail(res,409,'accounting_period_closed')}
    const sourceLines=await client.query('SELECT account_code,debit::text,credit::text,memo FROM hs_journal_lines WHERE journal_id=$1 ORDER BY line_no',[req.params.id]);
    const codes=[...new Set(sourceLines.rows.map(x=>x.account_code))];
    const active=await client.query('SELECT code FROM hs_accounts WHERE code=ANY($1::text[]) AND is_active=true',[codes]);
    if(active.rowCount!==codes.length){await client.query('ROLLBACK');return fail(res,409,'reversal_has_inactive_account')}
    const sourceHead=source.rows[0];
    const reverse=await client.query(
      'INSERT INTO hs_journals(period_id,journal_date,description,reference,reversal_of,total,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,journal_no,journal_date,description,total::text',
      [period.rows[0].id,date,description||('عكس القيد رقم '+sourceHead.journal_no),'REV-'+sourceHead.journal_no,sourceHead.id,sourceHead.total,req.user.id]
    );
    for(let i=0;i<sourceLines.rows.length;i++){
      const line=sourceLines.rows[i];
      await client.query('INSERT INTO hs_journal_lines(journal_id,line_no,account_code,debit,credit,memo) VALUES($1,$2,$3,$4,$5,$6)',
        [reverse.rows[0].id,i+1,line.account_code,line.credit,line.debit,line.memo]);
    }
    await client.query("UPDATE hs_journals SET status='posted' WHERE id=$1",[reverse.rows[0].id]);
    await client.query('INSERT INTO hs_audit(user_id,action,details) VALUES($1,$2,$3)',[req.user.id,'journal_reverse',{sourceJournalId:sourceHead.id,reversalJournalId:reverse.rows[0].id}]);
    await client.query('COMMIT');
    res.status(201).json({journal:reverse.rows[0],reversalOf:sourceHead.id,posted:true});
  }catch(e){
    if(client)try{await client.query('ROLLBACK')}catch(_){}
    if(e.code==='23505')return fail(res,409,'journal_already_reversed');
    next(e);
  }finally{if(client)client.release()}
});

app.get('/api/v1/accounting/reports/trial-balance', currentSession, async (req, res, next) => {
  try {
    if (!canAccount(req, 'r')) return fail(res, 403, 'forbidden');
    const asOf=req.query.asOf;
    if(!accounting.validDate(asOf))return fail(res,400,'invalid_as_of_date');
    const q=await pool.query(`
      SELECT a.code,a.name,a.account_type,
        COALESCE(SUM(l.debit) FILTER (WHERE j.journal_date <= $1),0)::numeric(18,2)::text AS debit_total,
        COALESCE(SUM(l.credit) FILTER (WHERE j.journal_date <= $1),0)::numeric(18,2)::text AS credit_total,
        GREATEST(COALESCE(SUM(l.debit-l.credit) FILTER (WHERE j.journal_date <= $1),0),0)::numeric(18,2)::text AS debit_balance,
        GREATEST(COALESCE(SUM(l.credit-l.debit) FILTER (WHERE j.journal_date <= $1),0),0)::numeric(18,2)::text AS credit_balance
      FROM hs_accounts a
      LEFT JOIN hs_journal_lines l ON l.account_code=a.code
      LEFT JOIN hs_journals j ON j.id=l.journal_id AND j.status='posted'
      GROUP BY a.code ORDER BY a.code
    `,[asOf]);
    const totals=q.rows.reduce((t,row)=>({debit:t.debit+accounting.toBigCents(row.debit_balance),credit:t.credit+accounting.toBigCents(row.credit_balance)}),{debit:0n,credit:0n});
    res.json({asOf,accounts:q.rows,totals:{debit:accounting.formatBigCents(totals.debit),credit:accounting.formatBigCents(totals.credit),balanced:totals.debit===totals.credit}});
  } catch(e){next(e)}
});
app.get('/api/v1/accounting/reports/balance-sheet', currentSession, async (req, res, next) => {
  try {
    if (!canAccount(req, 'r')) return fail(res, 403, 'forbidden');
    const asOf=req.query.asOf;
    if(!accounting.validDate(asOf))return fail(res,400,'invalid_as_of_date');
    const balances=await pool.query(`
      SELECT a.code,a.name,a.account_type,
        COALESCE(SUM(l.debit-l.credit) FILTER (WHERE j.id IS NOT NULL),0)::numeric(18,2)::text AS debit_net
      FROM hs_accounts a
      LEFT JOIN hs_journal_lines l ON l.account_code=a.code
      LEFT JOIN hs_journals j ON j.id=l.journal_id AND j.status='posted' AND j.journal_date<=$1
      GROUP BY a.code ORDER BY a.code
    `,[asOf]);
    const earningsQuery=await pool.query(`
      SELECT COALESCE(SUM(l.credit-l.debit),0)::numeric(18,2)::text AS retained_current_earnings
      FROM hs_journal_lines l
      JOIN hs_accounts a ON a.code=l.account_code AND a.account_type IN ('revenue','expense')
      JOIN hs_journals j ON j.id=l.journal_id AND j.status='posted' AND j.journal_date<=$1
    `,[asOf]);
    const report=accounting.summarizeBalanceSheet(balances.rows,earningsQuery.rows[0].retained_current_earnings);
    res.json({asOf,...report});
  } catch(e){next(e)}
});
app.get('/api/v1/accounting/reports/income-statement', currentSession, async (req, res, next) => {
  try {
    if (!canAccount(req, 'r')) return fail(res, 403, 'forbidden');
    const {from,to}=req.query;
    if(!accounting.validDate(from)||!accounting.validDate(to)||from>to)return fail(res,400,'invalid_date_range');
    const q=await pool.query(`
      SELECT a.code,a.name,a.account_type,
        COALESCE(SUM(l.credit-l.debit),0)::numeric(18,2)::text AS net_amount
      FROM hs_accounts a
      JOIN hs_journal_lines l ON l.account_code=a.code
      JOIN hs_journals j ON j.id=l.journal_id AND j.status='posted'
      WHERE a.account_type IN ('revenue','expense') AND j.journal_date BETWEEN $1 AND $2
      GROUP BY a.code ORDER BY a.account_type,a.code
    `,[from,to]);
    const revenue=q.rows.filter(x=>x.account_type==='revenue').reduce((s,x)=>s+accounting.toBigCents(x.net_amount),0n);
    const expenses=q.rows.filter(x=>x.account_type==='expense').reduce((s,x)=>s-accounting.toBigCents(x.net_amount),0n);
    res.json({from,to,lines:q.rows,revenue:accounting.formatBigCents(revenue),expenses:accounting.formatBigCents(expenses),netIncome:accounting.formatBigCents(revenue-expenses)});
  } catch(e){next(e)}
});
app.get('/api/v1/accounting/reports/general-ledger/:code', currentSession, async (req, res, next) => {
  try {
    if (!canAccount(req, 'r')) return fail(res, 403, 'forbidden');
    const {from,to}=req.query, code=req.params.code;
    if(!/^[0-9A-Za-z._-]{2,30}$/.test(code)||!accounting.validDate(from)||!accounting.validDate(to)||from>to)return fail(res,400,'invalid_ledger_query');
    const account=await pool.query('SELECT code,name,account_type FROM hs_accounts WHERE code=$1',[code]);
    if(!account.rowCount)return fail(res,404,'account_not_found');
    const opening=await pool.query(`
      SELECT COALESCE(SUM(l.debit),0)::numeric(18,2)::text AS debit,
             COALESCE(SUM(l.credit),0)::numeric(18,2)::text AS credit
      FROM hs_journal_lines l JOIN hs_journals j ON j.id=l.journal_id
      WHERE l.account_code=$1 AND j.status='posted' AND j.journal_date<$2
    `,[code,from]);
    const [lines, closing, count] = await Promise.all([
      pool.query(`
        SELECT j.journal_no,j.journal_date,j.description,j.reference,l.debit::text,l.credit::text,l.memo
        FROM hs_journal_lines l JOIN hs_journals j ON j.id=l.journal_id
        WHERE l.account_code=$1 AND j.status='posted' AND j.journal_date BETWEEN $2 AND $3
        ORDER BY j.journal_date,j.journal_no,l.line_no LIMIT 1000
      `,[code,from,to]),
      pool.query(`
        SELECT COALESCE(SUM(l.debit),0)::numeric(18,2)::text AS debit,
               COALESCE(SUM(l.credit),0)::numeric(18,2)::text AS credit
        FROM hs_journal_lines l JOIN hs_journals j ON j.id=l.journal_id
        WHERE l.account_code=$1 AND j.status='posted' AND j.journal_date<=$2
      `,[code,to]),
      pool.query(`
        SELECT count(*)::int AS total
        FROM hs_journal_lines l JOIN hs_journals j ON j.id=l.journal_id
        WHERE l.account_code=$1 AND j.status='posted' AND j.journal_date BETWEEN $2 AND $3
      `,[code,from,to])
    ]);
    const openingNet=accounting.toBigCents(opening.rows[0].debit)-accounting.toBigCents(opening.rows[0].credit);
    let running=openingNet;
    const entries=lines.rows.map(line=>{running+=accounting.toBigCents(line.debit)-accounting.toBigCents(line.credit);return {...line,runningBalance:accounting.formatBigCents(running)}});
    const closingNet=accounting.toBigCents(closing.rows[0].debit)-accounting.toBigCents(closing.rows[0].credit);
    const totalEntries=count.rows[0].total;
    res.json({account:account.rows[0],from,to,openingBalance:accounting.formatBigCents(openingNet),entries,closingBalance:accounting.formatBigCents(closingNet),totalEntries,truncated:totalEntries>lines.rowCount});
  } catch(e){next(e)}
});

app.get('/api/v1/audit', currentSession, async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return fail(res, 403, 'forbidden');
    const q = await pool.query('SELECT id,user_id,action,collection,record_id,details,created_at FROM hs_audit ORDER BY id DESC LIMIT 500');
    res.json({ events: q.rows });
  } catch (e) { next(e); }
});

// Same-origin web/PWA client: browser and API share one HTTPS origin.
const webRoot = path.join(__dirname, '..', 'app');
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/')) res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'none'; base-uri 'self'; object-src 'none'");
  next();
});
app.use(express.static(webRoot, { index: false, etag: true, maxAge: production ? '1h' : 0 }));
app.get('/', (_req, res) => res.sendFile(path.join(webRoot, 'index.html')));

app.use((err, _req, res, _next) => {
  const id = crypto.randomUUID();
  console.error('request failed', id, err && err.message);
  if (res.headersSent) return;
  res.status(500).json({ error: 'internal_error', requestId: id });
});
if (require.main === module) {
  const server = app.listen(port, () => console.log('HASSOUN ERP API listening on ' + port));
  async function shutdown() { server.close(); await pool.end(); process.exit(0); }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
} else {
  module.exports = app;
}
