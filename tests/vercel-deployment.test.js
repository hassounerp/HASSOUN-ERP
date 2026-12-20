'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const handler = fs.readFileSync(path.join(root, 'api', '[...path].js'), 'utf8');

test('Vercel serves the PWA from app and routes API through a catch-all Node function', () => {
  assert.equal(config.outputDirectory, 'app');
  assert.ok(config.functions['api/[...path].js']);
  assert.match(handler, /require\(['"]\.\.\/server\/server['"]\)/);
});

test('Vercel config does not run database migrations during deployment', () => {
  assert.equal(Object.hasOwn(config, 'buildCommand'), false);
  assert.equal(Object.hasOwn(config, 'builds'), false);
});
