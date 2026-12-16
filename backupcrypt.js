'use strict';
/* HASSOUN encrypted backups: AES-256-GCM, key derived from a password with scrypt. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FORMAT = 'HASSOUN-ENC-1';
const P = { N: 32768, r: 8, p: 1 };
const EXT = '.hbk';
const PLAIN_RE = /^(latest|hassoun_\d{4}-\d{2}-\d{2})\.json$/;
const ENC_RE = /^(latest|hassoun_\d{4}-\d{2}-\d{2})\.hbk$/;

function derive(pw, salt) {
  return crypto.scryptSync(String(pw), salt, 32, { N: P.N, r: P.r, p: P.p, maxmem: 128 * 1024 * 1024 });
}

function encrypt(text, pw) {
  if (typeof text !== 'string') throw new Error('text-required');
  if (typeof pw !== 'string' || pw.length < 10) throw new Error('weak-password');
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', derive(pw, salt), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return JSON.stringify({
    format: FORMAT, kdf: 'scrypt', N: P.N, r: P.r, p: P.p,
    salt: salt.toString('base64'), iv: iv.toString('base64'),
    tag: c.getAuthTag().toString('base64'), data: data.toString('base64')
  });
}

function decrypt(envText, pw) {
  let e;
  try { e = JSON.parse(envText); } catch (_) { throw new Error('bad-format'); }
  if (!e || e.format !== FORMAT || e.N !== P.N || e.r !== P.r || e.p !== P.p) throw new Error('bad-format');
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', derive(pw, Buffer.from(e.salt, 'base64')), Buffer.from(e.iv, 'base64'));
    d.setAuthTag(Buffer.from(e.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(e.data, 'base64')), d.final()]).toString('utf8');
  } catch (_) { throw new Error('wrong-password-or-tampered'); }
}

function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
}

function writeEncrypted(dir, text, pw, day, keep) {
  const env = encrypt(text, pw);
  writeAtomic(path.join(dir, 'latest' + EXT), env);
  writeAtomic(path.join(dir, 'hassoun_' + day + EXT), env);
  const daily = fs.readdirSync(dir).filter(f => /^hassoun_\d{4}-\d{2}-\d{2}\.hbk$/.test(f)).sort();
  while (daily.length > (keep || 30)) fs.unlinkSync(path.join(dir, daily.shift()));
  return true;
}

function readLatest(dir, pw) {
  return decrypt(fs.readFileSync(path.join(dir, 'latest' + EXT), 'utf8'), pw);
}

function latestInfo(dir) {
  return { plain: fs.existsSync(path.join(dir, 'latest.json')), enc: fs.existsSync(path.join(dir, 'latest' + EXT)) };
}

/* Encrypt existing plaintext backups; a plaintext file is deleted only after its encrypted copy is verified. */
function convertDir(dir, pw) {
  let n = 0;
  for (const f of fs.readdirSync(dir).filter(x => PLAIN_RE.test(x))) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const out = path.join(dir, f.replace(/\.json$/, EXT));
    writeAtomic(out, encrypt(text, pw));
    if (decrypt(fs.readFileSync(out, 'utf8'), pw) !== text) throw new Error('verify-failed:' + f);
    fs.unlinkSync(path.join(dir, f));
    n++;
  }
  return n;
}

/* Change the password: everything is decrypted and re-verified in memory before any file is touched. */
function rekeyDir(dir, oldPw, newPw) {
  const staged = [];
  for (const f of fs.readdirSync(dir).filter(x => ENC_RE.test(x))) {
    const text = decrypt(fs.readFileSync(path.join(dir, f), 'utf8'), oldPw);
    const env = encrypt(text, newPw);
    if (decrypt(env, newPw) !== text) throw new Error('verify-failed:' + f);
    staged.push([path.join(dir, f), env]);
  }
  staged.forEach(([file, env]) => writeAtomic(file, env));
  return staged.length;
}

module.exports = { encrypt, decrypt, writeEncrypted, readLatest, latestInfo, convertDir, rekeyDir, EXT };
