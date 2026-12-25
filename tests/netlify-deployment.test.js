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
  assert.ok(config.includes('[context.production]'));
  assert.ok(config.includes('[context.deploy-preview]'));
  assert.ok(config.includes('deploy-context.json'));
  assert.match(config, /command = ".*npm install --omit=dev/);
  assert.ok(config.includes('PG_POOL_MAX = "3"'));
  assert.ok(config.indexOf('[context.production]') < config.indexOf('[context.deploy-preview]'));
  const previewConfig = config.slice(config.indexOf('[context.deploy-preview]'), config.indexOf('[context.branch-deploy]'));
  assert.ok(previewConfig.includes('deploy-context.json'));
  assert.ok(previewConfig.includes('npm install --omit=dev'));
  assert.ok(!previewConfig.includes('server:migrate'));
  assert.ok(!config.slice(config.indexOf('[context.deploy-preview]'), config.indexOf('[functions]')).includes('server:migrate'));
  assert.match(config, /from = "\/api\/\*"/);
  assert.ok(config.includes('to = "/.netlify/functions/api/:splat"'));
});

test('server exports Express for Netlify and still listens when run directly', () => {
  const source = read('server/server.js');
  assert.match(source, /if \(require\.main === module\)/);
  assert.match(source, /module\.exports = app/);
  assert.match(source, /process\.env\.DEPLOY_PRIME_URL/);
  assert.match(source, /HS_BOOTSTRAP_TOKEN/);
});

test('Netlify production API is enabled and previews require explicit staging opt-in', () => {
  const source = read('netlify/functions/api.js');
  assert.match(source, /deployContext !== 'production'/);
  assert.match(source, /deployContext === 'deploy-preview'/);
  assert.match(source, /HS_ENABLE_PREVIEW_API === 'true'/);
  assert.match(source, /!stagingPreviewEnabled/);
  assert.match(source, /preview_api_disabled/);
  assert.match(source, /require\('serverless-http'\)/);
  assert.match(source, /require\('\.\.\/\.\.\/server\/server'\)/);
  assert.match(source, /exports\.handler = serverless\(app, \{ binary: \['image\/\*'\] \}\)/);
});
