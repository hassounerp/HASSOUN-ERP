'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const { normalizeDatabaseUrl } = require('./postgres-connection');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const pool = new Pool({ connectionString: normalizeDatabaseUrl(process.env.DATABASE_URL), ssl: process.env.PGSSL === 'disable' ? false : undefined });
(async () => {
  const client = await pool.connect();
  try {
    await client.query('CREATE TABLE IF NOT EXISTS hs_schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const dir = path.join(__dirname, 'migrations');
    const names = fs.readdirSync(dir).filter(name => /^\d+_[a-z0-9_-]+\.sql$/i.test(name)).sort();
    for (const name of names) {
      const done = await client.query('SELECT 1 FROM hs_schema_migrations WHERE name=$1', [name]);
      if (done.rowCount) { console.log(name + ' already applied'); continue; }
      await client.query('BEGIN');
      await client.query(fs.readFileSync(path.join(dir, name), 'utf8'));
      await client.query('INSERT INTO hs_schema_migrations(name) VALUES($1)', [name]);
      await client.query('COMMIT');
      console.log('Applied ' + name);
    }
  } catch (e) { try { await client.query('ROLLBACK'); } catch (_) {} throw e; }
  finally { client.release(); await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
