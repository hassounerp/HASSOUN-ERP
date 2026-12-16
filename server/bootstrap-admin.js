'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { Pool } = require('pg');
const scrypt = promisify(crypto.scrypt);

(async () => {
  const { DATABASE_URL, HS_ADMIN_USERNAME, HS_ADMIN_PASSWORD } = process.env;
  if (!DATABASE_URL || !HS_ADMIN_USERNAME || !HS_ADMIN_PASSWORD) {
    throw new Error('Set DATABASE_URL, HS_ADMIN_USERNAME and HS_ADMIN_PASSWORD');
  }
  const username = HS_ADMIN_USERNAME.trim();
  if (!/^[\\p{L}\\p{N}_.-]{3,40}$/u.test(username)) {
    throw new Error('Initial administrator username must be 3-40 letters, numbers, dots, underscores or hyphens');
  }
  if (HS_ADMIN_PASSWORD.length < 16 || HS_ADMIN_PASSWORD.length > 200) {
    throw new Error('Initial admin password must be between 16 and 200 characters');
  }

  const pool = new Pool({ connectionString: DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Prevent two bootstrap processes from both observing an empty user table.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('hs_initial_admin_bootstrap'))");
    const count = await client.query("SELECT count(*)::int AS n FROM hs_users");
    if (count.rows[0].n !== 0) {
      await client.query('ROLLBACK');
      throw new Error('Admin bootstrap is only allowed when hs_users is empty');
    }
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(HS_ADMIN_PASSWORD, salt, 64);
    const inserted = await client.query(
      "INSERT INTO hs_users(username,password_salt,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id",
      [username, salt, hash]
    );
    await client.query(
      "INSERT INTO hs_audit(user_id,action,details) VALUES($1,'initial_admin_bootstrap',$2)",
      [inserted.rows[0].id, { username }]
    );
    await client.query('COMMIT');
    console.log('Initial administrator created. Remove bootstrap credentials from your environment now.');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
})().catch(error => {
  console.error(error.message);
  process.exit(1);
});
