'use strict';

// Netlify configuration-file variables are build-only, so the build writes
// the deploy context into this private function bundle file. Production is
// enabled normally; Deploy Previews require an explicit opt-in and a separate
// staging DATABASE_URL. Branch deploys remain disabled.
let deployContext = 'unknown';
try { deployContext = require('./deploy-context.json').context; } catch (_) {}

const stagingPreviewEnabled =
  deployContext === 'deploy-preview' &&
  process.env.HS_ENABLE_PREVIEW_API === 'true';

if (deployContext !== 'production' && !stagingPreviewEnabled) {
  exports.handler = async () => ({
    statusCode: 503,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify({ error: 'preview_api_disabled' })
  });
} else {
  const serverless = require('serverless-http');
  const app = require('../../server/server');
  exports.handler = serverless(app, { binary: ['image/*'] });
}
