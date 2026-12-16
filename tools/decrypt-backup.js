#!/usr/bin/env node
'use strict';
// Usage: node tools/decrypt-backup.js latest.hbk [output.json]   (password via HS_PASS env var or prompt)
const fs = require('fs'), readline = require('readline');
const { decrypt } = require('../backupcrypt');
const [, , input, output] = process.argv;
if (!input) { console.error('usage: node tools/decrypt-backup.js <file.hbk> [output.json]'); process.exit(2); }
function run(pw) {
  try {
    const text = decrypt(fs.readFileSync(input, 'utf8'), pw);
    if (output) { fs.writeFileSync(output, text, 'utf8'); console.log('Decrypted to ' + output); } else process.stdout.write(text);
  } catch (e) { console.error('Failed: ' + e.message); process.exit(1); }
}
if (process.env.HS_PASS) run(process.env.HS_PASS);
else { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question('Backup password: ', p => { rl.close(); run(p); }); }
