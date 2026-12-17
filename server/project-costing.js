'use strict';

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1e12 ? n : null;
}
function key(item, warehouse) {
  return String(item || '').trim() + '\u0000' + String(warehouse || 'غير محدد').trim();
}

/**
 * Weighted-average material costing for project issues.
 * Opening stock without an explicit openingCost is tracked as unknown-cost stock,
 * never silently priced at zero or at the item's selling price.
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
    if (!projects.has(k)) projects.set(k, { project: k, materialCost: 0, pricedQty: 0, unpricedQty: 0, issueCount: 0, returnsValue: 0 });
    return projects.get(k);
  };

  for (const item of items) {
    const qty = num(item.openingQty || 0);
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
  ].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) ||
    (a.kind === b.kind ? 0 : a.kind === 'purchase' ? -1 : 1));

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
    const hasProject = String(event.project || '').trim();
    const isProjectIssue = event.type === 'صرف لمشروع' && hasProject;
    const average = s.knownQty > 0 ? s.knownValue / s.knownQty : null;
    if (isReturn) {
      s.qty += qty;
      if (event.type === 'مرتجع' && hasProject) {
        const p = projectFor(event.project);
        // A return reverses previously issued project quantity: unpriced first,
        // then priced. It must reduce, not increase, the project's net quantities.
        const unpricedReturned = Math.min(qty, p.unpricedQty);
        const pricedReturned = Math.min(Math.max(0, qty - unpricedReturned), p.pricedQty);
        const unmatchedReturned = Math.max(0, qty - unpricedReturned - pricedReturned);
        p.unpricedQty = Math.max(0, p.unpricedQty - unpricedReturned) + unmatchedReturned;
        p.pricedQty = Math.max(0, p.pricedQty - pricedReturned);
        const value = average === null ? 0 : pricedReturned * average;
        p.materialCost = Number((p.materialCost - value).toFixed(8));
        p.returnsValue += value;
        s.unknownQty += unpricedReturned + unmatchedReturned;
        if (pricedReturned > 0 && average !== null) {
          s.knownQty += pricedReturned;
          s.knownValue += pricedReturned * average;
        }
      } else if (average === null || s.unknownQty > 1e-9) {
        s.unknownQty += qty;
      } else {
        s.knownQty += qty;
        s.knownValue += qty * average;
      }
      continue;
    }
    // Conservatively consume unpriced opening stock first. Any remaining quantity
    // is costed using the known stock's moving weighted-average unit cost.
    const unknownConsumed = Math.min(qty, s.unknownQty);
    const knownConsumed = Math.min(Math.max(0, qty - unknownConsumed), s.knownQty);
    if (isProjectIssue) {
      const p = projectFor(event.project);
      p.issueCount += 1;
      p.unpricedQty += unknownConsumed;
      if (average !== null && knownConsumed > 0) {
        const value = knownConsumed * average;
        p.materialCost += value;
        p.pricedQty += knownConsumed;
      }
    }
    s.unknownQty -= unknownConsumed;
    s.knownQty -= knownConsumed;
    if (average !== null) s.knownValue = Math.max(0, s.knownValue - knownConsumed * average);
    s.qty -= qty;
  }

  const rows = [...projects.values()].map(p => ({
    ...p,
    materialCost: Number(p.materialCost.toFixed(2)),
    returnsValue: Number(p.returnsValue.toFixed(2)),
    complete: p.unpricedQty <= 1e-9
  })).sort((a, b) => a.project.localeCompare(b.project, 'ar'));
  return { projects: rows, complete: rows.every(p => p.complete), method: 'moving_weighted_average', warning: 'التكلفة تقديرية وفق متوسط التكلفة المتحرك. الكميات التي لا يتوفر لها سعر تكلفة تظهر منفصلة ولا تُسعّر بصفر.' };
}

module.exports = { computeProjectMaterialCosts };
