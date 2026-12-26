'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

test('ERP inline scripts parse without syntax errors', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .map(match => match[1])
    .filter(source => source.trim());
  assert.ok(scripts.length > 0, 'expected at least one inline script');
  scripts.forEach((source, index) => {
    assert.doesNotThrow(() => new vm.Script(source, { filename: 'app/index.html:inline-' + index }));
  });
});


test('3D company world exposes an adaptive quality control and parses cleanly', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'app', 'hsworld.js'), 'utf8');
  assert.doesNotThrow(() => new vm.Script(source, { filename: 'app/hsworld.js' }));
  assert.match(source, /data-a="quality"/);
  assert.match(source, /applyQuality\(quality==='high'\?'balanced':'high'\)/);
  assert.match(source, /sun\.shadow\.mapSize\.setScalar/);
  assert.match(source, /renderer\.setPixelRatio\(Math\.min\(devicePixelRatio\|\|1,ratio\)\)/);
});
