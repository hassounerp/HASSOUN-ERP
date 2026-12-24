'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validPermissions, isUuid, parseLimit, validateCompanySettings, validateEmployeeProfile } = require('../server/validation');

test('permission overrides accept only known collections and boolean flags', () => {
  assert.equal(validPermissions({ clients: { r: true, w: true, d: true } }), true);
  assert.equal(validPermissions({ projects: { r: true, w: false } }), true);
  assert.equal(validPermissions({ clients: { w: true } }), false);
  assert.equal(validPermissions({ clients: { r: true, d: true } }), false);
  assert.equal(validPermissions({ clients: { r: 'yes' } }), false);
  assert.equal(validPermissions({ unknown: { r: true } }), false);
  assert.equal(validPermissions({ clients: { r: true, admin: true } }), false);
  assert.equal(validPermissions([]), false);
});

test('UUID validation rejects malformed route identifiers', () => {
  assert.equal(isUuid('8d8a6e52-5e52-4f11-8a51-ef2b12a0d6c1'), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(isUuid(null), false);
});

test('pagination limit is bounded and integer-only', () => {
  assert.equal(parseLimit('25'), 25);
  assert.equal(parseLimit('9999'), 500);
  assert.equal(parseLimit('1.5'), 200);
  assert.equal(parseLimit('-2'), 200);
  assert.equal(parseLimit('nope'), 200);
});

test('company settings accept bounded business fields and safe image data URLs', () => {
  const result = validateCompanySettings({ company: 'HASSOUN', email: 'info@example.com', logo: 'data:image/png;base64,aGVsbG8=' });
  assert.equal(result.ok, true);
  assert.equal(result.settings.company, 'HASSOUN');
  assert.equal(result.settings.logo, 'data:image/png;base64,aGVsbG8=');
  assert.equal(validateCompanySettings({ email: 'not-an-email' }).ok, false);
  assert.equal(validateCompanySettings({ company: 'x'.repeat(161) }).ok, false);
  assert.equal(validateCompanySettings({ logo: 'https://example.com/logo.png' }).ok, false);
  assert.equal(validateCompanySettings({ unexpected: true }).ok, false);
});

test('employee profile validation accepts bounded Arabic data and normal phone formats', () => {
  const result = validateEmployeeProfile({ fullName: 'حسن أحمد', department: 'المخازن', jobTitle: 'أمين مخزن', phone: '+20 100-123-4567', employeeCode: 'EMP-001' });
  assert.equal(result.ok, true);
  assert.equal(result.profile.fullName, 'حسن أحمد');
  assert.equal(result.profile.phone, '+20 100-123-4567');
});
test('employee profile validation rejects unknown fields, non-text values and invalid phone formats', () => {
  assert.equal(validateEmployeeProfile({ fullName: 'Hassan', isAdmin: true }).ok, false);
  assert.equal(validateEmployeeProfile({ fullName: 123 }).ok, false);
  assert.equal(validateEmployeeProfile({ phone: 'call-me-now' }).error, 'invalid_employee_phone');
  assert.equal(validateEmployeeProfile({ fullName: 'x'.repeat(161) }).ok, false);
  assert.equal(validateEmployeeProfile(null).ok, false);
});
test('employee profile validation normalizes omitted fields to empty strings', () => {
  assert.deepEqual(validateEmployeeProfile({ fullName: '  Hassan  ' }), {
    ok: true,
    profile: { fullName: 'Hassan', department: '', jobTitle: '', phone: '', employeeCode: '' }
  });
});
