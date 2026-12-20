'use strict';

const app = require('../../server/server');

// Vercel splat rewrites expose the captured suffix as query.path.
// Rebuild the original Express URL so the existing /api/v1 routes match.
module.exports = (req, res) => {
  const rawPath = req.query && req.query.path;
  const suffix = Array.isArray(rawPath) ? rawPath.join('/') : String(rawPath || '');
  if (!suffix) return res.status(404).json({ error: 'not_found' });
  const url = new URL(req.url, 'http://localhost');
  url.searchParams.delete('path');
  req.url = '/api/v1/' + suffix + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '');
  return app(req, res);
};
