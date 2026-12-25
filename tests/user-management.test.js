'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { canManageUsers, canCreateRole, canManageTarget, canGrantUserManager } = require('../server/user-management');

test('only admins and explicitly delegated managers can manage central users', () => {
  assert.equal(canManageUsers({ role: 'admin' }), true);
  assert.equal(canManageUsers({ role: 'accountant', can_manage_users: true }), true);
  assert.equal(canManageUsers({ role: 'accountant', can_manage_users: false }), false);
});
test('delegated managers cannot create or promote administrators', () => {
  const manager = { id: 'm1', role: 'hr', can_manage_users: true };
  assert.equal(canCreateRole(manager, 'hr'), true);
  assert.equal(canCreateRole(manager, 'viewer'), true);
  assert.equal(canCreateRole(manager, 'worker'), true);
  assert.equal(canCreateRole(manager, 'accountant'), false);
  assert.equal(canCreateRole(manager, 'storekeeper'), false);
  assert.equal(canCreateRole(manager, 'admin'), false);
  assert.equal(canCreateRole({ role: 'admin' }, 'admin'), true);
});
test('delegated managers can manage only non-admin users they created', () => {
  const manager = { id: 'm1', role: 'hr', can_manage_users: true };
  assert.equal(canManageTarget(manager, { id: 'u1', role: 'viewer', created_by: 'm1' }), true);
  assert.equal(canManageTarget(manager, { id: 'u2', role: 'viewer', created_by: 'm2' }), false);
  assert.equal(canManageTarget(manager, { id: 'u3', role: 'admin', created_by: 'm1' }), false);
  assert.equal(canManageTarget({ role: 'admin' }, { id: 'u3', role: 'admin' }), true);
});
test('only the primary administrator can grant user-management delegation', () => {
  assert.equal(canGrantUserManager({ role: 'admin' }), true);
  assert.equal(canGrantUserManager({ role: 'hr', can_manage_users: true }), false);
});

test('delegated managers cannot grant permissions outside their own department', () => {
  const { permissionsWithinAuthority } = require('../server/user-management');
  const { can, ROLE_READ, ROLE_WRITE } = require('../server/policy');
  const manager = { id: 'm1', role: 'hr', can_manage_users: true };
  assert.equal(permissionsWithinAuthority(manager, { attendance: { r: true, w: true } }, can, ROLE_READ, ROLE_WRITE), true);
  assert.equal(permissionsWithinAuthority(manager, { items: { r: true } }, can, ROLE_READ, ROLE_WRITE), false);
  assert.equal(permissionsWithinAuthority(manager, { attendance: { r: true }, users: { r: true } }, can, ROLE_READ, ROLE_WRITE), false);
  assert.equal(permissionsWithinAuthority({ role: 'admin' }, { items: { r: true, w: true } }, can, ROLE_READ, ROLE_WRITE), true);
  assert.equal(permissionsWithinAuthority({ role: 'viewer' }, { clients: { r: true } }, can, ROLE_READ, ROLE_WRITE), false);
});
