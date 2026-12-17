'use strict';

const serverless = require('serverless-http');
const app = require('../../server/server');

// Keep the API on the published PWA origin so secure session cookies remain
// same-origin on desktop and mobile browsers.
exports.handler = serverless(app);
