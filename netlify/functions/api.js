'use strict';

// Netlify configuration-file variables are build-only, so the build writes
// the deploy context into this private function bundle file. Only production
// builds may initialize the Express API and its database pool.
let deployContext = 'unknown';
try { deployContext = require('./deploy-context.json').context; } catch (_) {}

if (deployContext !== 'production') {
  exports.handler = async () => ({
    statusCode: 503,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify({ error: 'preview_api_disabled' })
  });
} else {
  const serverless = require('serverless-http');
  const app = require('../../server/server');
  exports.handler = serverless(app);
}
