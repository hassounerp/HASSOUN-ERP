'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');

test('reports page exposes project profitability with centrally sourced material costs', () => {
  assert.match(html, /projectProfitabilityBody/);
  assert.match(html, /\/api\/v1\/projects\/material-costs/);
  assert.match(html, /loadProjectProfitability/);
  assert.match(html, /كمية بلا تكلفة/);
});
