'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { Pool } = require('pg');
const scrypt = promisify(crypto.scrypt);
(async () => {
  const { DATABASE_URL, HS_ADMIN_USERNAME, HS_ADMIN_PASSWORD } = process.env;
  if (!DATABASE_URL || !HS_ADMIN_USERNAME || !HS_ADMIN_PASSWORD) throw new Error('Set DATABASE_URL, HS_ADMIN_USERNAME and HS_ADMIN_PASSWORD');
  if (HS_ADMIN_PASSWORD.length < 16) throw new Error('Initial admin password must be at least 16 characters');
  const pool = new Pool({ connectionString: DATABASE_URL });
  try {
    const count = await pool.query("SELECT count(*)::int AS n FROM hs_users");
    if (count.rows[0].n !== 0) throw new Error('Admin bootstrap is only allowed when hs_users is empty');
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(HS_ADMIN_PASSWORD, salt, 64);
    await pool.query("INSERT INTO hs_users(username,password_salt,password_hash,role) VALUES($1,$2,$3,'admin')", [HS_ADMIN_USERNAME,salt,hash]);
    console.log('Initial administrator created. Remove bootstrap credentials from your environment now.');
  } finally { await pool.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
