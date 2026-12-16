'use strict';

const { COLLECTIONS } = require('./policy');

function validPermissions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  for (const [collection, rule] of Object.entries(value)) {
    if (!COLLECTIONS.has(collection) || !rule || typeof rule !== 'object' || Array.isArray(rule)) return false;
    if (Object.keys(rule).some(key => !['r', 'w', 'd'].includes(key))) return false;
    if (Object.values(rule).some(flag => typeof flag !== 'boolean')) return false;
    if (rule.w && !rule.r) return false;
    if (rule.d && (!rule.w || !rule.r)) return false;
  }
  return true;
}

function isUuid(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function parseLimit(value, fallback = 200, maximum = 500) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(maximum, parsed) : fallback;
}

module.exports = { validPermissions, isUuid, parseLimit };
