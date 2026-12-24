'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { can, allowedCollection } = require('../server/policy');

test('unknown collections are never accessible', () => {
  assert.equal(allowedCollection('drop_table'), false);
  assert.equal(can({ role: 'admin' }, 'drop_table', 'r'), false);
  assert.equal(allowedCollection('users'), false);
  assert.equal(allowedCollection('audit'), false);
  assert.equal(allowedCollection('reports'), false);
});
test('admin can access all registered collections', () => {
  const admin = { role: 'admin' };
  assert.equal(can(admin, 'users', 'r'), false, 'admin management uses dedicated endpoints, not generic records');
  assert.equal(can(admin, 'projects', 'w'), true);
  assert.equal(can(admin, 'projects', 'd'), true);
  assert.equal(can({ role: 'accountant' }, 'clientCertificates', 'w'), true);
  assert.equal(can({ role: 'accountant' }, 'subcontractCertificates', 'w'), true);
  assert.equal(can({ role: 'accountant' }, 'supplierPayments', 'w'), true, 'accountants must record supplier payments in treasury');
  assert.equal(can({ role: 'accountant' }, 'transfers', 'w'), true, 'accountants must record transfers between treasury accounts');
  assert.equal(can({ role: 'storekeeper' }, 'supplierPayments', 'w'), false, 'storekeeper role defaults must match the original ERP matrix');
  assert.equal(can({ role: 'storekeeper' }, 'accounts', 'w'), false, 'storekeeper must not gain accounting access');
});
test('non-admin users can read normal modules but not admin-only modules', () => {
  const viewer = { role: 'viewer', permissions: {} };
  assert.equal(can(viewer, 'projects', 'r'), true);
  assert.equal(can(viewer, 'users', 'r'), false);
  assert.equal(can(viewer, 'audit', 'r'), false);
});
test('role write policy matches existing ERP roles', () => {
  assert.equal(can({ role: 'accountant' }, 'clientPayments', 'w'), true);
  assert.equal(can({ role: 'accountant' }, 'payroll', 'w'), true, 'accountant payroll permission must match the current desktop ERP matrix');
  assert.equal(can({ role: 'accountant' }, 'accounts', 'w'), true, 'accountants need chart-of-accounts access for ledger posting');
  assert.equal(can({ role: 'viewer' }, 'accounts', 'w'), false);
  assert.equal(can({ role: 'accountant' }, 'employees', 'w'), false);
  assert.equal(can({ role: 'storekeeper' }, 'purchases', 'w'), true);
  assert.equal(can({ role: 'storekeeper' }, 'payroll', 'w'), false);
  assert.equal(can({ role: 'hr' }, 'attendance', 'w'), true);
  assert.equal(can({ role: 'hr' }, 'accounts', 'w'), false);
});
test('per-user overrides are honored and write/delete require read', () => {
  const user = { role: 'accountant', permissions: {
    projects: { r: true, w: false, d: false },
    employees: { r: false, w: true, d: true },
    clients: { r: true, w: true, d: true },
    clientPayments: { r: true }
  }};
  assert.equal(can(user, 'projects', 'r'), true);
  assert.equal(can(user, 'projects', 'w'), false);
  assert.equal(can(user, 'employees', 'w'), false);
  assert.equal(can(user, 'employees', 'd'), false);
  assert.equal(can(user, 'clients', 'd'), true);
  assert.equal(can(user, 'clientPayments', 'w'), false, 'partial custom rules must not inherit role write access');
});


test('role defaults hide unrelated departments at the API policy layer', () => {
  const storekeeper = { role: 'storekeeper' };
  const hr = { role: 'hr' };
  const accountant = { role: 'accountant' };
  assert.equal(can(storekeeper, 'items', 'r'), true);
  assert.equal(can(storekeeper, 'employees', 'r'), false);
  assert.equal(can(storekeeper, 'accounts', 'r'), false);
  assert.equal(can(hr, 'craftsmen', 'r'), true);
  assert.equal(can(hr, 'items', 'r'), false);
  assert.equal(can(accountant, 'accounts', 'r'), true);
  assert.equal(can(accountant, 'attendance', 'r'), false);
});

test('custom permissions can explicitly grant a module but omitted modules stay denied', () => {
  const user = { role: 'storekeeper', permissions: { projects: { r: true, w: false, d: false } } };
  assert.equal(can(user, 'projects', 'r'), true);
  assert.equal(can(user, 'projects', 'w'), false);
  assert.equal(can(user, 'employees', 'r'), false);
});

test('accounting API routes are registered exactly once', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');
  const route = "app.post('/api/v1/accounting/sources/supplier-payments/:id/post'";
  assert.equal(source.split(route).length - 1, 1);
});

test('manual journal endpoint cannot bypass dedicated business-source posting validation', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');
  const routeStart = source.indexOf("app.post('/api/v1/accounting/journals'");
  const routeEnd = source.indexOf("app.post('/api/v1/accounting/journals/:id/reverse'", routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, 'manual journal route must exist');
  const route = source.slice(routeStart, routeEnd);
  assert.match(route, /sourceCheck\.source\)return fail\(res,400,'source_posting_requires_dedicated_endpoint'\)/);
  assert.doesNotMatch(route, /source\?\.module|source\?\.recordId/);
  assert.doesNotMatch(route, /sourceCollection/);
});

test('user management API validates delegated permission scope on create and update', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');
  const createStart = source.indexOf("app.post('/api/v1/users'");
  const updateStart = source.indexOf("app.patch('/api/v1/users/:id'");
  const passwordStart = source.indexOf("app.post('/api/v1/users/:id/password'");
  assert.ok(createStart >= 0 && updateStart > createStart && passwordStart > updateStart);
  const createRoute = source.slice(createStart, updateStart);
  const updateRoute = source.slice(updateStart, passwordStart);
  assert.match(createRoute, /permissionsWithinAuthority\(req\.user, permissions, can, ROLE_READ, ROLE_WRITE\)/);
  assert.match(updateRoute, /permissionsWithinAuthority\(req\.user, permissions, can, ROLE_READ, ROLE_WRITE\)/);
});

test('health check is reachable through the Netlify /api function prefix', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');
  assert.match(source, /app\.get\(\['\/healthz', '\/api\/healthz'\], healthHandler\)/);
});

test('Vercel proxy hop is trusted for accurate rate limiting', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');
  assert.match(source, /process\.env\.VERCEL === '1' \|\| process\.env\.TRUST_PROXY === 'true'/);
  assert.match(source, /app\.set\('trust proxy', 1\)/);
});
