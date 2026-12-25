'use strict';

function canManageUsers(user) {
  return !!user && user.role !== 'worker' && (user.role === 'admin' || user.can_manage_users === true);
}
function canCreateRole(user, role) {
  if (!['admin','accountant','storekeeper','hr','viewer','worker'].includes(role)) return false;
  if (!user) return false;
  if (user.role === 'admin') return true;
  // Delegated managers may create only their own department role, a read-only
  // viewer, or a worker account. Enforce this on the server, not just in UI.
  return user.can_manage_users === true && ['viewer', 'worker', user.role].includes(role) && user.role !== 'worker';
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

// A delegated manager may grant only permissions they already hold within
// their own role's explicit department scope. Wildcard viewer reads are not
// delegable because a viewer has no single department boundary.
function permissionsWithinAuthority(user, permissions, canAccess, roleRead, roleWrite) {
  if (!user || !permissions || typeof permissions !== 'object' || Array.isArray(permissions)) return false;
  if (user.role === 'admin') return true;
  if (typeof canAccess !== 'function' || !roleRead || !roleWrite) return false;
  const reads = roleRead[user.role] || [];
  const writes = roleWrite[user.role] || [];
  for (const [collection, rule] of Object.entries(permissions)) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return false;
    const roleCanRead = reads.includes(collection);
    const roleCanWrite = writes.includes(collection);
    if (rule.r && (!roleCanRead || !canAccess(user, collection, 'r'))) return false;
    if (rule.w && (!roleCanWrite || !canAccess(user, collection, 'w'))) return false;
    if (rule.d && (!roleCanWrite || !canAccess(user, collection, 'd'))) return false;
  }
  return true;
}

module.exports = { canManageUsers, canCreateRole, canManageTarget, canGrantUserManager, permissionsWithinAuthority };
