'use strict';
/* HASSOUN SQLite mirror store (EXPERIMENTAL, off by default).
   Additive second copy of the data snapshot; the JSON store remains the primary source.
   The store logic is engine-independent; engines are adapters:
   open(file) -> { exec(sql), run(sql, params), all(sql, params), flush(), close() } */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEEP = 20;
const sha = t => crypto.createHash('sha256').update(t, 'utf8').digest('hex');

function nodeSqliteAdapter() {
  const { DatabaseSync } = require('node:sqlite');
  return {
    open(file) {
      const d = new DatabaseSync(file);
      return {
        exec: s => { d.exec(s); },
        run: (s, p) => { d.prepare(s).run(...(p || [])); },
        all: (s, p) => d.prepare(s).all(...(p || [])),
        flush() {}, close() { d.close(); }
      };
    }
  };
}

async function sqlJsAdapter() {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs({ locateFile: f => path.join(path.dirname(require.resolve('sql.js')), f) });
  return {
    open(file) {
      let db = null;
      for (const cand of [file, file + '.old']) {
        let bytes;
        try { bytes = fs.readFileSync(cand); } catch (_) { continue; }
        try {
          const t = new SQL.Database(bytes);
          const r = t.exec('PRAGMA integrity_check');
          if (r[0] && String(r[0].values[0][0]) === 'ok') { db = t; break; }
          t.close();
        } catch (_) {}
        try { fs.writeFileSync(cand + '.corrupt-' + Date.now(), bytes); } catch (_) {}
      }
      if (!db) db = new SQL.Database();
      return {
        exec: s => { db.exec(s); },
        run: (s, p) => { db.run(s, p || []); },
        all: (s, p) => { const st = db.prepare(s); st.bind(p || []); const out = []; while (st.step()) out.push(st.getAsObject()); st.free(); return out; },
        flush() {
          const tmp = file + '.tmp', old = file + '.old';
          fs.writeFileSync(tmp, Buffer.from(db.export()));
          if (fs.existsSync(file)) { try { fs.unlinkSync(old); } catch (_) {} fs.renameSync(file, old); }
          try { fs.renameSync(tmp, file); } catch (e) { if (!fs.existsSync(file) && fs.existsSync(old)) fs.renameSync(old, file); throw e; }
        },
        close() { db.close(); }
      };
    }
  };
}

function createStore(dir, adapter, opts) {
  const file = path.join(dir, 'hassoun.sqlite');
  const keep = (opts && opts.keep) || KEEP;
  let db = null;
  const log = m => { try { fs.appendFileSync(path.join(dir, 'sqlite-errors.log'), new Date().toISOString() + ' ' + m + '\n'); } catch (_) {} };

  function open() {
    fs.mkdirSync(dir, { recursive: true });
    db = adapter.open(file);
    db.exec('CREATE TABLE IF NOT EXISTS snapshots(id INTEGER PRIMARY KEY AUTOINCREMENT, saved_at TEXT NOT NULL, sha256 TEXT NOT NULL, payload TEXT NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT)');
    db.run("INSERT OR IGNORE INTO meta(key,value) VALUES('schema','1')");
    db.flush();
  }
  const count = () => Number(db.all('SELECT COUNT(*) AS n FROM snapshots')[0].n);
  function latestValid() {
    for (const r of db.all('SELECT id, sha256, payload FROM snapshots ORDER BY id DESC')) if (sha(r.payload) === r.sha256) return r;
    return null;
  }
  function save(payload) {
    if (typeof payload !== 'string' || payload.length < 2) return false;
    try { JSON.parse(payload); } catch (_) { return false; }
    const h = sha(payload);
    const last = db.all('SELECT sha256, payload FROM snapshots ORDER BY id DESC LIMIT 1')[0];
    if (last && last.sha256 === h && sha(last.payload) === h) return true;
    try {
      db.exec('BEGIN');
      db.run('INSERT INTO snapshots(saved_at, sha256, payload) VALUES(?,?,?)', [new Date().toISOString(), h, payload]);
      db.run('DELETE FROM snapshots WHERE id NOT IN (SELECT id FROM snapshots ORDER BY id DESC LIMIT ?)', [keep]);
      db.exec('COMMIT');
      db.flush();
      return true;
    } catch (e) { try { db.exec('ROLLBACK'); } catch (_) {} log('save failed: ' + e.message); return false; }
  }
  function load() { const r = latestValid(); return r ? r.payload : null; }
  function migrateFromJson(payload) {
    if (count() > 0) return 'skipped-existing';
    if (!save(payload)) return 'failed';
    return load() === payload ? 'migrated' : 'failed';
  }
  function status() {
    const ic = db.all('PRAGMA integrity_check')[0];
    return { snapshots: count(), integrity: ic ? String(Object.values(ic)[0]) : 'unknown', latestValid: !!latestValid() };
  }
  return { open, save, load, count, migrateFromJson, status, close() { db.close(); }, _db: () => db };
}

module.exports = { createStore, nodeSqliteAdapter, sqlJsAdapter, sha };
