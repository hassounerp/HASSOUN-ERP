'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const atomicWriteFile = require('../atomic-file');

test('atomically replaces an existing file without losing its contents', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-atomic-'));
  const file = path.join(dir, 'config.json');
  try {
    atomicWriteFile(file, '{"value":1}', { encoding: 'utf8', mode: 0o600 });
    atomicWriteFile(file, '{"value":2}', { encoding: 'utf8', mode: 0o600 });
    assert.equal(fs.readFileSync(file, 'utf8'), '{"value":2}');
    assert.equal(fs.existsSync(file + '.old'), false);
    assert.equal(fs.existsSync(file + '.tmp'), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('restores the previous file when the replacement rename fails', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-atomic-'));
  const file = path.join(dir, 'session.bin');
  try {
    fs.writeFileSync(file, 'previous');
    let failed = false;
    const failingFs = Object.create(fs);
    failingFs.renameSync = (from, to) => {
      if (!failed && from === file + '.tmp' && to === file) {
        failed = true;
        const error = new Error('simulated replacement failure');
        error.code = 'EPERM';
        throw error;
      }
      return fs.renameSync(from, to);
    };
    assert.throws(() => atomicWriteFile(file, 'next', { fsImpl: failingFs }), /simulated replacement failure/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'previous');
    assert.equal(fs.existsSync(file + '.old'), false);
    assert.equal(fs.existsSync(file + '.tmp'), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('recovers a backup left by an interrupted previous replacement', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-atomic-'));
  const file = path.join(dir, 'session.bin');
  try {
    fs.writeFileSync(file + '.old', 'recoverable');
    atomicWriteFile(file, 'new');
    assert.equal(fs.readFileSync(file, 'utf8'), 'new');
    assert.equal(fs.existsSync(file + '.old'), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
