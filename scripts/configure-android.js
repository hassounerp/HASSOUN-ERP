#!/usr/bin/env node
'use strict';
// The Android app opens the company server itself, so login cookies and the
// same-origin API work exactly as in the browser and no token is stored in the app.
const fs = require('node:fs');
const path = require('node:path');

function configure(config, serverUrl) {
  let url;
  try { url = new URL(String(serverUrl || '').trim()); } catch (_) { throw new Error('HS_SERVER_URL must be the https address of the HASSOUN ERP server'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('HS_SERVER_URL must be a plain https origin, for example https://erp.example.com');
  }
  return { ...config, server: { ...config.server, url: url.origin, errorPath: 'offline.html' } };
}

if (require.main === module) {
  const file = path.join(__dirname, '..', 'capacitor.config.json');
  try {
    const next = configure(JSON.parse(fs.readFileSync(file, 'utf8')), process.env.HS_SERVER_URL);
    fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
    console.log('Android app will connect to ' + next.server.url);
  } catch (error) { console.error(error.message); process.exit(1); }
}
module.exports = { configure };
