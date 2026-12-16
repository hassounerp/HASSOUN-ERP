'use strict';

const ADMIN_ONLY = new Set(['users', 'audit', 'settings', 'backup']);
const ROLE_WRITE = {
  admin: ['*'],
  accountant: ['clients','projects','projectItems','clientPayments','expenses','subcontracts','subPayments','cheques','payroll','supplierPayments','accounts','transfers'],
  storekeeper: ['suppliers','items','purchases','issues','equipment','equipmentMoves','supplierPayments'],
  hr: ['craftsmen','labor','employees','attendance','payroll'],
  viewer: []
};
const COLLECTIONS = new Set([
  'clients','projects','projectItems','clientPayments','suppliers','items','purchases','issues',
  'craftsmen','labor','employees','attendance','payroll','expenses','subcontracts','subPayments',
  'cheques','equipment','equipmentMoves','reports','settings','users','audit','profit','stock',
  'alerts','supplierPayments','health','balances','accounts','transfers','treasury','quotations',
  'boq','changeOrders','tasks','siteDiary','projectControl','quality','safety','documents','maintenance'
]);

function allowedCollection(name) {
  return typeof name === 'string' && COLLECTIONS.has(name);
}
function can(user, collection, action) {
  if (!user || !allowedCollection(collection)) return false;
  if (user.role === 'admin') return true;
  if (ADMIN_ONLY.has(collection)) return false;
  const override = user.permissions && user.permissions[collection];
  if (override && Object.prototype.hasOwnProperty.call(override, action)) {
    if (action === 'd') return !!override.d && !!override.w && !!override.r;
    if (action === 'w') return !!override.w && !!override.r;
    return !!override.r;
  }
  if (action === 'r') return true;
  const writes = ROLE_WRITE[user.role] || [];
  const canWrite = writes.includes('*') || writes.includes(collection);
  return action === 'w' ? canWrite : action === 'd' ? canWrite : false;
}
module.exports = { ADMIN_ONLY, ROLE_WRITE, COLLECTIONS, allowedCollection, can };
