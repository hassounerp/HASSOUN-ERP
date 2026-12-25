'use strict';
// Craftsman self-service. A worker account never touches the generic record,
// accounting or admin APIs; everything it sees is filtered here to its own data.
const crypto = require('node:crypto');
const { isUuid } = require('./validation');

const TIME_ZONE = process.env.HS_TIMEZONE || 'Africa/Cairo';
const MAX_PHOTO_BYTES = 650 * 1024;
const MAX_PHOTOS_PER_DAY = 30;
const MAX_REQUESTS_PER_DAY = 30;

function workerMayAccess(method, path) {
  const p = path.toLowerCase().replace(/\/+$/, '');
  if (p.startsWith('/api/v1/worker/')) return true;
  return (method === 'GET' && p === '/api/v1/auth/me') || (method === 'POST' && p === '/api/v1/auth/logout');
}
function localParts(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date).map(x => [x.type, x.value]));
  return { date: parts.year + '-' + parts.month + '-' + parts.day, time: parts.hour + ':' + parts.minute };
}
// One punch record per worker per day, so a double tap cannot create two.
function punchId(craftsmanId, date) {
  const h = crypto.createHash('sha256').update('hs-punch|' + craftsmanId + '|' + date).digest('hex');
  return [h.slice(0, 8), h.slice(8, 12), '5' + h.slice(13, 16), '8' + h.slice(17, 20), h.slice(20, 32)].join('-');
}
function cleanLocation(value) {
  const lat = value && value.lat, lng = value && value.lng;
  if (typeof lat !== 'number' || typeof lng !== 'number' || Math.abs(lat) > 90 || Math.abs(lng) > 180) return '';
  return lat.toFixed(5) + ',' + lng.toFixed(5);
}
function text(value, max) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function decodePhoto(dataUrl) {
  const m = typeof dataUrl === 'string' && /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!m) return null;
  const bytes = Buffer.from(m[2], 'base64');
  const ok = m[1] === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
    : m[1] === 'image/png' ? bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  return ok ? { mime: m[1], bytes } : null;
}
const number = v => Number(v) || 0;

// Records created by a worker or edited by staff carry craftsmanId; rows typed
// in the office only carry the craftsman's name.
const OWN = "deleted_at IS NULL AND (payload->>'craftsmanId'=$2 OR (COALESCE(payload->>'craftsmanId','')='' AND payload->>'craftsman'=$3 AND (SELECT count(*) FROM hs_records c WHERE c.collection='craftsmen' AND c.deleted_at IS NULL AND c.payload->>'name'=$3)=1))";

function registerWorkerRoutes(app, { pool, currentSession, checkOrigin, writeLimiter, fail }) {
  async function ownCraftsman(req, res, next) {
    try {
      if (req.user.role !== 'worker') return fail(res, 403, 'worker_only');
      const q = await pool.query(
        "SELECT r.record_id,r.payload FROM hs_users u JOIN hs_records r ON r.collection='craftsmen' AND r.record_id=u.craftsman_id AND r.deleted_at IS NULL WHERE u.id=$1",
        [req.user.id]
      );
      if (!q.rowCount) return fail(res, 409, 'worker_not_linked');
      req.craftsman = { id: q.rows[0].record_id, ...q.rows[0].payload };
      res.setHeader('Cache-Control', 'no-store');
      next();
    } catch (e) { next(e); }
  }
  const read = [currentSession, ownCraftsman];
  const write = [checkOrigin, writeLimiter, currentSession, ownCraftsman];
  const own = async (collection, craftsman) => (await pool.query(
    'SELECT record_id,payload,created_at FROM hs_records WHERE collection=$1 AND ' + OWN + " ORDER BY COALESCE(payload->>'date','') DESC, created_at DESC",
    [collection, craftsman.id, String(craftsman.name || '')]
  )).rows.map(r => ({ id: r.record_id, ...r.payload }));

  app.get('/api/v1/worker/home', ...read, async (req, res, next) => {
    try {
      const craftsman = req.craftsman, name = String(craftsman.name || '');
      const [labor, punches, requests, tasks, projects, people, company] = await Promise.all([
        own('labor', craftsman),
        own('workerPunches', craftsman),
        own('materialRequests', craftsman),
        pool.query(
          "SELECT record_id,payload FROM hs_records WHERE collection='tasks' AND deleted_at IS NULL AND (" +
          "payload->>'responsibleId'=$1 OR payload->>'craftsmanId'=$1 OR (" +
          "COALESCE(payload->>'responsibleId','')='' AND COALESCE(payload->>'craftsmanId','')='' AND " +
          "payload->>'responsible'=$2 AND (SELECT count(*) FROM hs_records c WHERE c.collection='craftsmen' AND c.deleted_at IS NULL AND c.payload->>'name'=$2)=1" +
          ")) ORDER BY COALESCE(payload->>'due','') LIMIT 100",
          [craftsman.id, name]
        ),
        pool.query("SELECT payload->>'name' AS name FROM hs_records WHERE collection='projects' AND deleted_at IS NULL AND COALESCE(payload->>'name','')<>'' ORDER BY 1 LIMIT 300"),
        pool.query("SELECT id,COALESCE(NULLIF(employee_profile->>'fullName',''),username) AS name,COALESCE(employee_profile->>'jobTitle','') AS title FROM hs_users WHERE is_active AND role<>'worker' ORDER BY 2 LIMIT 100"),
        pool.query('SELECT settings FROM hs_company_settings WHERE singleton_id=1')
      ]);
      const earned = labor.reduce((s, r) => s + number(r.days) * number(r.rate) + number(r.extra), 0);
      const paid = labor.reduce((s, r) => s + number(r.paid), 0);
      const now = localParts(new Date());
      res.json({
        company: company.rows[0]?.settings?.company || '',
        craftsman: { name, trade: craftsman.trade || '' },
        today: now.date,
        punches: punches.slice(0, 31).map(p => ({ date: p.date, in: p.in || '', out: p.out || '' })),
        pay: {
          earned, paid, balance: Math.round((earned - paid) * 100) / 100,
          rows: labor.slice(0, 60).map(r => ({ date: r.date || '', project: r.project || '', days: number(r.days), due: number(r.days) * number(r.rate) + number(r.extra), paid: number(r.paid) }))
        },
        tasks: tasks.rows.map(r => ({ task: r.payload.task || '', project: r.payload.project || '', due: r.payload.due || '', status: r.payload.status || '', priority: r.payload.priority || '', notes: r.payload.notes || '' })),
        requests: requests.slice(0, 30).map(r => ({ date: r.date || '', project: r.project || '', items: r.items || '', status: r.status || '', response: r.response || '' })),
        projects: projects.rows.map(r => r.name),
        recipients: people.rows
      });
    } catch (e) { next(e); }
  });

  app.post('/api/v1/worker/punch', ...write, async (req, res, next) => {
    let client;
    try {
      const type = req.body && req.body.type;
      if (type !== 'in' && type !== 'out') return fail(res, 400, 'invalid_punch');
      const now = localParts(new Date()), location = cleanLocation(req.body.location);
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['hs_punch:' + req.craftsman.id]);
      let row;
      if (type === 'in') {
        const id = punchId(req.craftsman.id, now.date);
        const data = { date: now.date, craftsman: req.craftsman.name, craftsmanId: req.craftsman.id, in: now.time, out: '', inLocation: location };
        const made = await client.query("INSERT INTO hs_records(collection,record_id,payload,created_by,updated_by) VALUES('workerPunches',$1,$2,$3,$3) ON CONFLICT(collection,record_id) DO UPDATE SET payload=EXCLUDED.payload,deleted_at=NULL,version=hs_records.version+1,change_seq=nextval('hs_record_change_seq'),updated_by=EXCLUDED.updated_by,updated_at=now(),created_at=now() WHERE hs_records.deleted_at IS NOT NULL RETURNING record_id", [id, data, req.user.id]);
        if (!made.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'already_checked_in'); }
        row = { id, data };
      } else {
        // Allow a night shift: close the latest open punch from the last 20 hours.
        const open = await client.query("SELECT record_id,payload FROM hs_records WHERE collection='workerPunches' AND deleted_at IS NULL AND payload->>'craftsmanId'=$1 AND COALESCE(payload->>'out','')='' AND created_at>now()-interval '20 hours' ORDER BY created_at DESC LIMIT 1 FOR UPDATE", [req.craftsman.id]);
        if (!open.rowCount) { await client.query('ROLLBACK'); return fail(res, 409, 'no_open_check_in'); }
        const data = { ...open.rows[0].payload, out: now.time, outLocation: location };
        await client.query("UPDATE hs_records SET payload=$2,version=version+1,change_seq=nextval('hs_record_change_seq'),updated_by=$3,updated_at=now() WHERE collection='workerPunches' AND record_id=$1", [open.rows[0].record_id, data, req.user.id]);
        row = { id: open.rows[0].record_id, data };
      }
      await client.query('INSERT INTO hs_audit(user_id,action,collection,record_id) VALUES($1,$2,$3,$4)', [req.user.id, 'worker_check_' + type, 'workerPunches', row.id]);
      await client.query('COMMIT');
      res.status(201).json({ punch: { date: row.data.date, in: row.data.in, out: row.data.out } });
    } catch (e) {
      if (client) { try { await client.query('ROLLBACK'); } catch (_) {} }
      next(e);
    } finally { if (client) client.release(); }
  });

  app.post('/api/v1/worker/material-requests', ...write, async (req, res, next) => {
    try {
      const items = text(req.body && req.body.items, 1000), project = text(req.body && req.body.project, 160);
      if (items.length < 2) return fail(res, 400, 'items_required');
      const count = await pool.query("SELECT count(*)::int AS n FROM hs_records WHERE collection='materialRequests' AND created_by=$1 AND created_at>now()-interval '1 day'", [req.user.id]);
      if (count.rows[0].n >= MAX_REQUESTS_PER_DAY) return fail(res, 429, 'daily_limit');
      const id = crypto.randomUUID();
      const data = { date: localParts(new Date()).date, craftsman: req.craftsman.name, craftsmanId: req.craftsman.id, project, items, status: 'جديد', response: '' };
      await pool.query("INSERT INTO hs_records(collection,record_id,payload,created_by,updated_by) VALUES('materialRequests',$1,$2,$3,$3)", [id, data, req.user.id]);
      await pool.query("INSERT INTO hs_audit(user_id,action,collection,record_id) VALUES($1,'worker_material_request','materialRequests',$2)", [req.user.id, id]);
      res.status(201).json({ ok: true });
    } catch (e) { next(e); }
  });

  app.post('/api/v1/worker/photos', ...write, async (req, res, next) => {
    try {
      const photo = decodePhoto(req.body && req.body.image);
      if (!photo) return fail(res, 400, 'invalid_image');
      if (photo.bytes.length > MAX_PHOTO_BYTES) return fail(res, 413, 'image_too_large');
      const recipient = req.body.recipientId || null;
      if (recipient) {
        if (!isUuid(recipient)) return fail(res, 400, 'invalid_recipient');
        const ok = await pool.query("SELECT 1 FROM hs_users WHERE id=$1 AND is_active AND role<>'worker'", [recipient]);
        if (!ok.rowCount) return fail(res, 400, 'invalid_recipient');
      }
      const count = await pool.query("SELECT count(*)::int AS n FROM hs_site_photos WHERE sender_id=$1 AND created_at>now()-interval '1 day'", [req.user.id]);
      if (count.rows[0].n >= MAX_PHOTOS_PER_DAY) return fail(res, 429, 'daily_limit');
      await pool.query('INSERT INTO hs_site_photos(sender_id,recipient_id,project,caption,mime,image) VALUES($1,$2,$3,$4,$5,$6)',
        [req.user.id, recipient, text(req.body.project, 160), text(req.body.caption, 500), photo.mime, photo.bytes]);
      res.status(201).json({ ok: true });
    } catch (e) { next(e); }
  });

  // Staff inbox: the admin sees every photo, others only those addressed to them.
  app.get('/api/v1/site-photos', currentSession, async (req, res, next) => {
    try {
      const q = await pool.query(
        "SELECT p.id,p.project,p.caption,p.created_at,COALESCE(NULLIF(s.employee_profile->>'fullName',''),s.username) AS sender,COALESCE(NULLIF(r.employee_profile->>'fullName',''),r.username) AS recipient FROM hs_site_photos p JOIN hs_users s ON s.id=p.sender_id LEFT JOIN hs_users r ON r.id=p.recipient_id WHERE $1::boolean OR p.recipient_id=$2 ORDER BY p.created_at DESC LIMIT 60",
        [req.user.role === 'admin', req.user.id]
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ photos: q.rows });
    } catch (e) { next(e); }
  });
  app.get('/api/v1/site-photos/:id/image', currentSession, async (req, res, next) => {
    try {
      if (!isUuid(req.params.id)) return fail(res, 404, 'not_found');
      const q = await pool.query('SELECT mime,image FROM hs_site_photos WHERE id=$1 AND ($2::boolean OR recipient_id=$3)', [req.params.id, req.user.role === 'admin', req.user.id]);
      if (!q.rowCount) return fail(res, 404, 'not_found');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.type(q.rows[0].mime).send(q.rows[0].image);
    } catch (e) { next(e); }
  });
}

module.exports = { registerWorkerRoutes, workerMayAccess, punchId, decodePhoto, localParts };
