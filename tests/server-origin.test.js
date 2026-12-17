'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isAllowedOrigin } = require('../server/origin');

test('allows the packaged Electron origin and exact same-origin hosted PWA', () => {
  assert.equal(isAllowedOrigin('app://hassoun-erp', 'https://erp.example.com', 'app://hassoun-erp', true), true);
  assert.equal(isAllowedOrigin('https://erp.example.com', 'https://erp.example.com', 'app://hassoun-erp', true), true);
});

test('rejects cross-site, sibling, and downgraded origins', () => {
  const requestOrigin = 'https://erp.example.com';
  const appOrigin = 'app://hassoun-erp';
  assert.equal(isAllowedOrigin('https://evil.example.com', requestOrigin, appOrigin, true), false);
  assert.equal(isAllowedOrigin('https://sub.erp.example.com', requestOrigin, appOrigin, true), false);
  assert.equal(isAllowedOrigin('http://erp.example.com', requestOrigin, appOrigin, true), false);
});

test('requires Origin in production but permits origin-less local development requests', () => {
  assert.equal(isAllowedOrigin(undefined, 'http://localhost:3000', 'app://hassoun-erp', true), false);
  assert.equal(isAllowedOrigin(undefined, 'http://localhost:3000', 'app://hassoun-erp', false), true);
});
