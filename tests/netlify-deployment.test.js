'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('Netlify publishes the app and routes API requests to the serverless function', () => {
  const config = read('netlify.toml');
  assert.match(config, /publish = "app"/);
  assert.match(config, /npm run server:migrate/);
  assert.match(config, /from = "\/api\/\*"/);
  assert.ok(config.includes('to = "/.netlify/functions/api/:splat"'));
});

test('server exports Express for Netlify and still listens when run directly', () => {
  const source = read('server/server.js');
  assert.match(source, /if \(require\.main === module\)/);
  assert.match(source, /module\.exports = app/);
  assert.match(source, /DEPLOY_PRIME_URL/);
  assert.match(source, /HS_BOOTSTRAP_TOKEN/);
});

test('Netlify function wraps the same central Express application', () => {
  const source = read('netlify/functions/api.js');
  assert.match(source, /require\('serverless-http'\)/);
  assert.match(source, /require\('\.\.\/\.\.\/server\/server'\)/);
  assert.match(source, /exports\.handler = serverless\(app\)/);
});
