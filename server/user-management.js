'use strict';

function canManageUsers(user) {
  return !!user && (user.role === 'admin' || user.can_manage_users === true);
}
function canCreateRole(user, role) {
  if (!['admin','accountant','storekeeper','hr','viewer'].includes(role)) return false;
  return !!user && (user.role === 'admin' || (user.can_manage_users === true && role !== 'admin'));
}
function canManageTarget(user, target) {
  if (!user || !target) return false;
  if (user.role === 'admin') return true;
  return user.can_manage_users === true &&
    target.created_by === user.id &&
    target.role !== 'admin';
}
function canGrantUserManager(user) {
  return !!user && user.role === 'admin';
}
module.exports = { canManageUsers, canCreateRole, canManageTarget, canGrantUserManager };
