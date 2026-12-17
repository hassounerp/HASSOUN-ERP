'use strict';

const serverless = require('serverless-http');
const app = require('../../server/server');

// Keep the Express API on the same origin as the published PWA so secure
// session cookies and the existing /api/* client requests continue to work.
exports.handler = serverless(app);
