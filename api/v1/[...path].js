'use strict';

// Explicit nested API catch-all for Vercel. The root api catch-all handles
// one-segment endpoints such as /api/healthz; this route guarantees that
// /api/v1/* endpoints are mapped to the same Express application as well.
module.exports = require('../../server/server');
