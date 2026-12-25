'use strict';

function num(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1e12 ? n : null;
}
function key(item, warehouse) {
  return String(item || '').trim() + '\u0000' + String(warehouse || 'غير محدد').trim();
}
function projectItemKey(project, item, warehouse) {
  return JSON.stringify([String(project || '').trim(), String(item || '').trim(), String(warehouse || 'غير محدد').trim()]);
}

/**
 * Weighted-average material costing for project issues.
 * Project returns reverse only the matching project's matching item/warehouse
 * allocation, at the cost originally assigned to those issued units.
 * Opening stock without an explicit openingCost remains unknown-cost stock.
 */
function computeProjectMaterialCosts({ items = [], purchases = [], issues = [] } = {}) {
  const stock = new Map();
  const stateFor = (item, warehouse) => {
    const k = key(item, warehouse);
    if (!stock.has(k)) stock.set(k, { qty: 0, knownQty: 0, knownValue: 0, unknownQty: 0 });
    return stock.get(k);
  };
  const projects = new Map();
  const projectFor = name => {
    const k = String(name || '').trim();
    if (!projects.has(k)) projects.set(k, {
      project: k, materialCost: 0, pricedQty: 0, unpricedQty: 0,
      issueCount: 0, returnsValue: 0, unmatchedReturnsQty: 0
    });
    return projects.get(k);
  };
  const allocations = new Map();
  const allocationFor = (project, item, warehouse) => {
    const k = projectItemKey(project, item, warehouse);
    if (!allocations.has(k)) allocations.set(k, { pricedQty: 0, pricedValue: 0, unpricedQty: 0 });
    return allocations.get(k);
  };

  for (const item of items) {
    const qty = num(item.openingQty === undefined || item.openingQty === '' ? 0 : item.openingQty);
    if (!item.name || qty === null || qty === 0) continue;
    const s = stateFor(item.name, item.warehouse);
    const cost = item.openingCost === '' || item.openingCost === undefined || item.openingCost === null ? null : num(item.openingCost);
    s.qty += qty;
    if (cost === null) s.unknownQty += qty;
    else { s.knownQty += qty; s.knownValue += qty * cost; }
  }

  const events = [
    ...purchases.map(r => ({ ...r, kind: 'purchase' })),
    ...issues.map(r => ({ ...r, kind: 'issue' }))
  ].sort((a, b) => {
    const byDate = String(a.date || '').localeCompare(String(b.date || ''));
    if (byDate) return byDate;
    const aCreated = Date.parse(a.createdAt || '') || 0;
    const bCreated = Date.parse(b.createdAt || '') || 0;
    if (aCreated && bCreated && aCreated !== bCreated) return aCreated - bCreated;
    // Legacy/test rows without creation timestamps retain deterministic purchase-first ordering.
    return a.kind === b.kind ? 0 : a.kind === 'purchase' ? -1 : 1;
  });

  for (const event of events) {
    const qty = num(event.qty);
    if (!event.item || qty === null || qty <= 0) continue;
    const s = stateFor(event.item, event.warehouse);
    if (event.kind === 'purchase') {
      const price = num(event.price);
      s.qty += qty;
      if (price === null) s.unknownQty += qty;
      else { s.knownQty += qty; s.knownValue += qty * price; }
      continue;
    }

    const isReturn = event.type === 'مرتجع' || event.type === 'تسوية إضافة';
    const projectName = String(event.project || '').trim();
    const isProjectIssue = event.type === 'صرف لمشروع' && projectName;
    if (isReturn) {
      s.qty += qty;
      if (event.type === 'مرتجع' && projectName) {
        const p = projectFor(projectName);
        const allocation = allocationFor(projectName, event.item, event.warehouse);
        const unpricedReturned = Math.min(qty, allocation.unpricedQty);
        const pricedReturned = Math.min(Math.max(0, qty - unpricedReturned), allocation.pricedQty);
        const unmatchedReturned = Math.max(0, qty - unpricedReturned - pricedReturned);
        const returnUnitCost = allocation.pricedQty > 0 ? allocation.pricedValue / allocation.pricedQty : 0;
        const value = pricedReturned * returnUnitCost;

        allocation.unpricedQty = Math.max(0, allocation.unpricedQty - unpricedReturned);
        allocation.pricedQty = Math.max(0, allocation.pricedQty - pricedReturned);
        allocation.pricedValue = Math.max(0, allocation.pricedValue - value);
        p.unpricedQty = Math.max(0, p.unpricedQty - unpricedReturned);
        p.pricedQty = Math.max(0, p.pricedQty - pricedReturned);
        p.materialCost = Math.max(0, p.materialCost - value);
        p.returnsValue += value;
        p.unmatchedReturnsQty += unmatchedReturned;

        // Put returned units back at their original issue cost. Any unmatched
        // return is kept as unknown-cost stock rather than inventing a value.
        s.unknownQty += unpricedReturned + unmatchedReturned;
        if (pricedReturned > 0) {
          s.knownQty += pricedReturned;
          s.knownValue += value;
        }
      } else {
        const average = s.knownQty > 0 ? s.knownValue / s.knownQty : null;
        if (average === null || s.unknownQty > 1e-9) s.unknownQty += qty;
        else {
          s.knownQty += qty;
          s.knownValue += qty * average;
        }
      }
      continue;
    }

    // Consume unknown-cost stock first; quantities not represented in the
    // historical stock ledger are also flagged as unpriced, never costed at zero.
    const unknownConsumed = Math.min(qty, s.unknownQty);
    const knownConsumed = Math.min(Math.max(0, qty - unknownConsumed), s.knownQty);
    const shortage = Math.max(0, qty - unknownConsumed - knownConsumed);
    const knownAverage = s.knownQty > 0 ? s.knownValue / s.knownQty : null;
    if (isProjectIssue) {
      const p = projectFor(projectName);
      const allocation = allocationFor(projectName, event.item, event.warehouse);
      p.issueCount += 1;
      const unpriced = unknownConsumed + shortage;
      p.unpricedQty += unpriced;
      allocation.unpricedQty += unpriced;
      if (knownConsumed > 0 && knownAverage !== null) {
        const value = knownConsumed * knownAverage;
        p.materialCost += value;
        p.pricedQty += knownConsumed;
        allocation.pricedQty += knownConsumed;
        allocation.pricedValue += value;
      }
    }
    s.unknownQty -= unknownConsumed;
    s.knownQty -= knownConsumed;
    if (s.knownQty <= 1e-9) s.knownValue = 0;
    else if (knownConsumed > 0 && knownAverage !== null) {
      s.knownValue = Math.max(0, s.knownValue - knownConsumed * knownAverage);
    }
    s.qty -= qty;
  }

  const rows = [...projects.values()].map(p => ({
    ...p,
    materialCost: Number(p.materialCost.toFixed(2)),
    returnsValue: Number(p.returnsValue.toFixed(2)),
    complete: p.unpricedQty <= 1e-9 && p.unmatchedReturnsQty <= 1e-9
  })).sort((a, b) => a.project.localeCompare(b.project, 'ar'));
  return {
    projects: rows,
    complete: rows.every(p => p.complete),
    method: 'moving_weighted_average',
    warning: 'التكلفة تقديرية وفق متوسط التكلفة المتحرك. الكميات التي لا يتوفر لها سعر تكلفة تظهر منفصلة ولا تُسعّر بصفر.'
  };
}

module.exports = { computeProjectMaterialCosts };
