'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

function validateBootstrapInput(usernameInput, password) {
  const username = typeof usernameInput === 'string' ? usernameInput.trim() : '';
  if (!/^[\\p{L}\\p{N}_.-]{3,40}$/u.test(username)) {
    return { ok: false, error: 'invalid_username' };
  }
  if (typeof password !== 'string' || password.length < 16 || password.length > 200) {
    return { ok: false, error: 'password_must_be_16_chars' };
  }
  return { ok: true, username };
}

async function createInitialAdmin(pool, username, password) {
  const checked = validateBootstrapInput(username, password);
  if (!checked.ok) throw Object.assign(new Error(checked.error), { code: 'INVALID_BOOTSTRAP_INPUT' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('hs_initial_admin_bootstrap'))");
    const count = await client.query('SELECT count(*)::int AS n FROM hs_users');
    if (count.rows[0].n !== 0) {
      await client.query('ROLLBACK');
      throw Object.assign(new Error('initial_admin_already_exists'), { code: 'ADMIN_ALREADY_EXISTS' });
    }
    const salt = crypto.randomBytes(16);
    const hash = await scrypt(password, salt, 64);
    const inserted = await client.query(
      "INSERT INTO hs_users(username,password_salt,password_hash,role) VALUES($1,$2,$3,'admin') RETURNING id,username",
      [checked.username, salt, hash]
    );
    await client.query(
      "INSERT INTO hs_audit(user_id,action,details) VALUES($1,'initial_admin_bootstrap',$2)",
      [inserted.rows[0].id, { username: checked.username }]
    );
    await client.query('COMMIT');
    return inserted.rows[0];
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { validateBootstrapInput, createInitialAdmin };
