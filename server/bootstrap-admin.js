'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { Pool } = require('pg');
const scrypt = promisify(crypto.scrypt);

(async () => {
  const { DATABASE_URL } = process.env;
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

  const pool = new Pool({ connectionString: DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Prevent two bootstrap processes from both observing an empty user table.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('hs_initial_admin_bootstrap'))");
    const count = await client.query("SELECT count(*)::int AS n, count(*) FILTER (WHERE role='admin' AND is_active=true)::int AS active_admins FROM hs_users");
    if (count.rows[0].n !== 0) {
      if (count.rows[0].active_admins < 1) throw new Error('Existing users found without an active administrator; manual recovery required');
      await client.query('ROLLBACK');
      console.log('An active administrator already exists; bootstrap skipped.');
      return;
    }
    const username = (process.env.HS_ADMIN_USERNAME || '').trim();
    const password = process.env.HS_ADMIN_PASSWORD || '';
    if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(username)) throw new Error('Set HS_ADMIN_USERNAME to a valid 3-40 character username');
    if (password.length < 16 || password.length > 200) throw new Error('HS_ADMIN_PASSWORD must be between 16 and 200 characters');
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(password, salt, 64);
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
