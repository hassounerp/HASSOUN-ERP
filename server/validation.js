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

function validateEmployeeProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'invalid_employee_profile' };
  const limits = { fullName: 160, department: 100, jobTitle: 120, phone: 30, employeeCode: 40 };
  if (Object.keys(value).some(key => !Object.prototype.hasOwnProperty.call(limits, key))) {
    return { ok: false, error: 'invalid_employee_profile' };
  }
  const profile = {};
  for (const [key, max] of Object.entries(limits)) {
    const field = value[key] === undefined || value[key] === null ? '' : value[key];
    if (typeof field !== 'string' || field.length > max) return { ok: false, error: 'invalid_employee_profile' };
    profile[key] = field.trim();
  }
  if (profile.phone && !/^[+0-9()\-\s]{6,30}$/.test(profile.phone)) {
    return { ok: false, error: 'invalid_employee_phone' };
  }
  return { ok: true, profile };
}

function isUuid(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function parseLimit(value, fallback = 200, maximum = 500) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(maximum, parsed) : fallback;
}


const COMPANY_SETTING_LIMITS = {
  company: 160, tagline: 250, rep: 120, phone: 50,
  address: 300, email: 254, tax: 80, commercial: 80
};

function validateCompanySettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'invalid_company_settings' };
  const allowed = new Set([...Object.keys(COMPANY_SETTING_LIMITS), 'logo']);
  if (Object.keys(value).some(key => !allowed.has(key))) return { ok: false, error: 'unknown_company_setting' };
  const settings = {};
  for (const [key, max] of Object.entries(COMPANY_SETTING_LIMITS)) {
    const field = value[key] === undefined || value[key] === null ? '' : value[key];
    if (typeof field !== 'string' || field.length > max) return { ok: false, error: 'invalid_company_setting:' + key };
    settings[key] = field.trim();
  }
  if (settings.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(settings.email)) return { ok: false, error: 'invalid_company_email' };
  const logo = value.logo === undefined || value.logo === null || value.logo === '' ? null : value.logo;
  if (logo !== null && (typeof logo !== 'string' || logo.length > 2 * 1024 * 1024 ||
      !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(logo))) {
    return { ok: false, error: 'invalid_company_logo' };
  }
  settings.logo = logo;
  return { ok: true, settings };
}

module.exports = { validPermissions, isUuid, parseLimit, validateCompanySettings, validateEmployeeProfile };
