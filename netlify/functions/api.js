'use strict';

// Preview builds are deliberately frontend-only by default. This prevents a
// Netlify deploy preview from accidentally reading or writing the production DB.
if (process.env.HS_DISABLE_API === 'true') {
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
