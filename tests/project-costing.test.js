'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeProjectMaterialCosts } = require('../server/project-costing');

test('project issues use moving weighted-average purchase cost', () => {
  const result = computeProjectMaterialCosts({
    items: [{ name: 'Cement', warehouse: 'Main', openingQty: 10, openingCost: 100 }],
    purchases: [{ date: '2026-12-01', item: 'Cement', warehouse: 'Main', qty: 10, price: 200 }],
    issues: [{ date: '2026-12-02', item: 'Cement', warehouse: 'Main', type: 'صرف لمشروع', project: 'P1', qty: 5 }]
  });
  assert.equal(result.projects[0].materialCost, 750);
  assert.equal(result.projects[0].pricedQty, 5);
  assert.equal(result.projects[0].complete, true);
});

test('opening stock without opening cost is flagged, never priced as zero', () => {
  const result = computeProjectMaterialCosts({
    items: [{ name: 'Sand', warehouse: 'Yard', openingQty: 4 }],
    issues: [{ date: '2026-12-02', item: 'Sand', warehouse: 'Yard', type: 'صرف لمشروع', project: 'P2', qty: 3 }]
  });
  assert.equal(result.projects[0].materialCost, 0);
  assert.equal(result.projects[0].unpricedQty, 3);
  assert.equal(result.projects[0].complete, false);
  assert.equal(result.complete, false);
});

test('project returns reverse material cost using current moving average', () => {
  const result = computeProjectMaterialCosts({
    purchases: [{ date: '2026-12-01', item: 'Steel', warehouse: 'Main', qty: 10, price: 50 }],
    issues: [
      { date: '2026-12-02', item: 'Steel', warehouse: 'Main', type: 'صرف لمشروع', project: 'P3', qty: 4 },
      { date: '2026-12-03', item: 'Steel', warehouse: 'Main', type: 'مرتجع', project: 'P3', qty: 1 }
    ]
  });
  assert.equal(result.projects[0].materialCost, 150);
  assert.equal(result.projects[0].returnsValue, 50);
  assert.equal(result.projects[0].complete, true);
});

test('known purchases are not presented as fully costed while unknown opening stock remains', () => {
  const result = computeProjectMaterialCosts({
    items: [{ name: 'Brick', warehouse: 'Main', openingQty: 5 }],
    purchases: [{ date: '2026-12-01', item: 'Brick', warehouse: 'Main', qty: 5, price: 20 }],
    issues: [{ date: '2026-12-02', item: 'Brick', warehouse: 'Main', type: 'صرف لمشروع', project: 'P4', qty: 2 }]
  });
  assert.equal(result.projects[0].materialCost, 0);
  assert.equal(result.projects[0].unpricedQty, 2);
  assert.equal(result.projects[0].complete, false);
});

test('partially unknown stock reports known and unknown issued quantities separately', () => {
  const result = computeProjectMaterialCosts({
    items: [{ name: 'Brick', warehouse: 'Main', openingQty: 5 }],
    purchases: [{ date: '2026-12-01', item: 'Brick', warehouse: 'Main', qty: 5, price: 20 }],
    issues: [{ date: '2026-12-02', item: 'Brick', warehouse: 'Main', type: 'صرف لمشروع', project: 'P5', qty: 7 }]
  });
  assert.equal(result.projects[0].unpricedQty, 5);
  assert.equal(result.projects[0].pricedQty, 2);
  assert.equal(result.projects[0].materialCost, 40);
  assert.equal(result.projects[0].complete, false);
});

test('project returns reverse net priced and unpriced quantities', () => {
  const result = computeProjectMaterialCosts({
    items: [{ name: 'Brick', warehouse: 'Main', openingQty: 5 }],
    purchases: [{ date: '2026-12-01', item: 'Brick', warehouse: 'Main', qty: 5, price: 20 }],
    issues: [
      { date: '2026-12-02', item: 'Brick', warehouse: 'Main', type: 'صرف لمشروع', project: 'P6', qty: 7 },
      { date: '2026-12-03', item: 'Brick', warehouse: 'Main', type: 'مرتجع', project: 'P6', qty: 6 }
    ]
  });
  assert.equal(result.projects[0].unpricedQty, 0);
  assert.equal(result.projects[0].pricedQty, 1);
  assert.equal(result.projects[0].materialCost, 20);
  assert.equal(result.projects[0].returnsValue, 20);
  assert.equal(result.projects[0].complete, true);
});
