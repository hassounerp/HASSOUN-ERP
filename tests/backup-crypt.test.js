#!/usr/bin/env node
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const bc = require('../backupcrypt');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hbk-'));
const PW = 'correct horse battery', MARK = 'SECRET-CLIENT-NAME-12345';
const text = JSON.stringify({ db: JSON.stringify({ clients: [{ name: MARK }] }), users: '[]', audit: '[]' });

// round trip + randomness
const e1 = bc.encrypt(text, PW), e2 = bc.encrypt(text, PW);
assert.strictEqual(bc.decrypt(e1, PW), text, 'round trip');
assert.notStrictEqual(e1, e2, 'fresh salt/iv each time');
assert(!e1.includes(MARK), 'plaintext must not appear in the envelope');
// wrong password / tamper / weak password / bad format
assert.throws(() => bc.decrypt(e1, 'wrong password!!'), /wrong-password-or-tampered/);
const t = JSON.parse(e1); t.data = Buffer.from('xxxx' + Buffer.from(t.data, 'base64').toString('latin1').slice(4), 'latin1').toString('base64');
assert.throws(() => bc.decrypt(JSON.stringify(t), PW), /wrong-password-or-tampered/);
const t2 = JSON.parse(e1); t2.tag = Buffer.alloc(16).toString('base64');
assert.throws(() => bc.decrypt(JSON.stringify(t2), PW), /wrong-password-or-tampered/);
assert.throws(() => bc.encrypt(text, 'short'), /weak-password/);
assert.throws(() => bc.decrypt('not json', PW), /bad-format/);
const t3 = JSON.parse(e1); t3.N = 1 << 20;
assert.throws(() => bc.decrypt(JSON.stringify(t3), PW), /bad-format/, 'tampered KDF params rejected');

// writeEncrypted + readLatest + prune to 30
for (let i = 1; i <= 33; i++) bc.writeEncrypted(tmp, text, PW, '2026-10-' + String(i).padStart(2, '0'), 30);
assert.strictEqual(fs.readdirSync(tmp).filter(f => /^hassoun_.*\.hbk$/.test(f)).length, 30, 'prunes to 30 daily files');
assert.strictEqual(bc.readLatest(tmp, PW), text);
assert(!fs.readFileSync(path.join(tmp, 'latest.hbk'), 'utf8').includes(MARK));
fs.rmSync(tmp, { recursive: true });

// convertDir: plaintext -> encrypted, plaintext removed only after verification
const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'hbk-'));
fs.writeFileSync(path.join(d2, 'latest.json'), text); fs.writeFileSync(path.join(d2, 'hassoun_2026-10-01.json'), text); fs.writeFileSync(path.join(d2, 'notes.txt'), 'keep me');
assert.strictEqual(bc.convertDir(d2, PW), 2);
assert.deepStrictEqual(fs.readdirSync(d2).sort(), ['hassoun_2026-10-01.hbk', 'latest.hbk', 'notes.txt']);
assert.strictEqual(bc.readLatest(d2, PW), text);
assert.deepStrictEqual(bc.latestInfo(d2), { plain: false, enc: true });

// rekeyDir: new password works, old no longer does; wrong old password changes nothing
const before = fs.readFileSync(path.join(d2, 'latest.hbk'), 'utf8');
assert.throws(() => bc.rekeyDir(d2, 'not the password', 'brand new password'), /wrong-password-or-tampered/);
assert.strictEqual(fs.readFileSync(path.join(d2, 'latest.hbk'), 'utf8'), before, 'failed rekey leaves files untouched');
assert.strictEqual(bc.rekeyDir(d2, PW, 'brand new password'), 2);
assert.strictEqual(bc.readLatest(d2, 'brand new password'), text);
assert.throws(() => bc.readLatest(d2, PW));

// manual recovery tool
const out = path.join(d2, 'restored.json');
cp.execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'decrypt-backup.js'), path.join(d2, 'latest.hbk'), out], { env: Object.assign({}, process.env, { HS_PASS: 'brand new password' }) });
assert.strictEqual(fs.readFileSync(out, 'utf8'), text);
fs.rmSync(d2, { recursive: true });
console.log('Backup crypto tests passed: round trip, wrong password, tamper, KDF params, prune, convert, rekey, recovery tool.');
