'use strict';

const ADMIN_ONLY = new Set(['users', 'audit', 'settings', 'backup']);
const ROLE_WRITE = {
  admin: ['*'],
  accountant: ['clients','projects','projectItems','clientPayments','clientCertificates','expenses','subcontracts','subPayments','subcontractCertificates','supplierPayments','transfers','cheques','payroll','accounts','shopSales','shopReceipts'],
  storekeeper: ['suppliers','items','purchases','issues','equipment','equipmentMoves','materialRequests','shopSales','shopReceipts'],
  hr: ['craftsmen','labor','employees','attendance','payroll','workerPunches','materialRequests'],
  viewer: [],
  worker: []
};
// Default visibility is least-privilege. Custom per-user permissions can grant
// additional read/write/delete access explicitly from the admin screen.
const ROLE_READ = {
  admin: ['*'],
  accountant: ['clients','projects','projectItems','clientPayments','clientCertificates','expenses','subcontracts','subPayments','subcontractCertificates','supplierPayments','transfers','cheques','payroll','accounts','suppliers','items','shopSales','shopReceipts'],
  storekeeper: ['suppliers','items','purchases','issues','equipment','equipmentMoves','materialRequests','shopSales','shopReceipts'],
  hr: ['craftsmen','labor','employees','attendance','payroll','workerPunches','materialRequests'],
  viewer: ['*'],
  worker: []
};
const COLLECTIONS = new Set([
  'clients','projects','projectItems','clientPayments','suppliers','items','purchases','issues',
  'craftsmen','labor','employees','attendance','payroll','expenses','subcontracts','subPayments',
  'cheques','equipment','equipmentMoves','supplierPayments','clientCertificates','subcontractCertificates','accounts','transfers','quotations',
  'boq','changeOrders','tasks','siteDiary','projectControl','quality','safety','documents','maintenance','workerPunches','materialRequests','shopSales','shopReceipts'
]);

function allowedCollection(name) {
  return typeof name === 'string' && COLLECTIONS.has(name);
}
function can(user, collection, action) {
  if (!user || user.role === 'worker' || !allowedCollection(collection)) return false;
  if (user.role === 'admin') return true;
  if (ADMIN_ONLY.has(collection)) return false;
  const override = user.permissions && user.permissions[collection];
  // An explicit per-user rule is authoritative; unspecified flags are denied.
  if (override && typeof override === 'object' && !Array.isArray(override)) {
    if (action === 'r') return !!override.r;
    if (action === 'w') return !!override.w && !!override.r;
    if (action === 'd') return !!override.d && !!override.w && !!override.r;
    return false;
  }
  const reads = ROLE_READ[user.role] || [];
  const canRead = reads.includes('*') || reads.includes(collection);
  if (action === 'r') return canRead;
  if (!canRead) return false;
  const writes = ROLE_WRITE[user.role] || [];
  const canWrite = writes.includes('*') || writes.includes(collection);
  return action === 'w' ? canWrite : action === 'd' ? canWrite : false;
}
module.exports = { ADMIN_ONLY, ROLE_READ, ROLE_WRITE, COLLECTIONS, allowedCollection, can };
