#!/usr/bin/env node
'use strict';
// Full database dump (users, records, accounting, photos) onto this computer.
// Works with a cloud or local PostgreSQL. Needs pg_dump/pg_restore on PATH (or PG_BIN).
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function connectionEnv(url) {
  const u = new URL(url);
  // Pass the password through the environment so it never appears in the process list.
  const env = { ...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)) };
  const ssl = u.searchParams.get('sslmode');
  if (ssl) env.PGSSLMODE = ssl;
  return env;
}
const tool = name => process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name;

function backup({ url, dir, keep = 60, now = new Date() }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'hassoun-' + now.toISOString().replace(/[:.]/g, '-') + '.dump');
  const partial = file + '.partial';
  try {
    execFileSync(tool('pg_dump'), ['--format=custom', '--no-owner', '--no-privileges', '--file', partial], { env: connectionEnv(url), stdio: ['ignore', 'ignore', 'pipe'] });
    execFileSync(tool('pg_restore'), ['--list', partial], { stdio: ['ignore', 'ignore', 'pipe'] });
    fs.renameSync(partial, file);
  } finally { fs.rmSync(partial, { force: true }); }
  // Old copies are removed only after the new one was written and verified.
  const old = fs.readdirSync(dir).filter(n => /^hassoun-.*\.dump$/.test(n)).sort().slice(0, -keep);
  for (const name of old) fs.rmSync(path.join(dir, name));
  return file;
}

if (require.main === module) {
  try {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is required');
    const file = backup({ url, dir: process.env.HS_BACKUP_DIR || path.join(__dirname, '..', 'backups') });
    console.log('Backup saved and verified: ' + file);
  } catch (error) {
    console.error('BACKUP FAILED: ' + (error.stderr ? error.stderr.toString() : error.message));
    process.exit(1);
  }
}
module.exports = { backup, connectionEnv };
