'use strict';

const LEGACY_SSL_MODES = new Set(['prefer', 'require', 'verify-ca']);

function normalizeDatabaseUrl(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('DATABASE_URL is required');
  let parsed;
  try {
    parsed = new URL(value);
  } catch (_) {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('DATABASE_URL must use the postgres or postgresql protocol');
  }
  const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
  // pg-connection-string v2 currently treats these as verify-full. Make that
  // security behavior explicit so a future major upgrade cannot weaken TLS.
  if (LEGACY_SSL_MODES.has(sslMode)) parsed.searchParams.set('sslmode', 'verify-full');
  return parsed.toString();
}

module.exports = { normalizeDatabaseUrl };
