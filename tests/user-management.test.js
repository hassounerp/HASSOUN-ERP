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
