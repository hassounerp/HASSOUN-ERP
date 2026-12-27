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


test('central connection status is visible, accessible, and tracks online/offline transitions', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'app', 'hassoun-identity.css'), 'utf8');
  assert.match(html, /id="centralConnectionState"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /function setCentralConnectionState\(state,label\)/);
  assert.match(html, /addEventListener\('offline'/);
  assert.match(html, /addEventListener\('online'/);
  assert.match(html, /setCentralConnectionState\('online','متصل · تمت المزامنة'\)/);
  assert.match(css, /\.hs-connection\[data-state="offline"\]/);
  assert.match(css, /\.hs-connection\[data-state="warning"\]/);
});


test('unified HASSOUN design system is loaded after the existing theme and covers responsive accessible presentation', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'app', 'hassoun-design-system.css'), 'utf8');
  assert.ok(html.includes('href="hassoun-design-system.css"'));
  assert.ok(html.indexOf('href="hassoun-design-system.css"') > html.indexOf('href="hs3d.css"'));
  assert.equal((html.match(/href="hs3d\\.css"/g) || []).length, 1);
  assert.ok(html.indexOf('href="hassoun-design-system.css"') < html.indexOf('</head>'));
  assert.ok(css.includes('--hs-canvas:#101114'));
  assert.ok(css.includes('--hs-accent:#d21f32'));
  assert.ok(css.includes('@media(max-width:760px)'));
  assert.ok(css.includes('@media(prefers-reduced-motion:reduce)'));
  assert.ok(css.includes(':focus-visible'));
  assert.ok(css.includes('@media print'));
});
