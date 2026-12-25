'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeProjectMaterialCosts } = require('../server/project-costing');

test('same-day material issues respect actual record creation order', () => {
  const issueBeforePurchase = computeProjectMaterialCosts({
    purchases: [{
      date: '2026-12-10', createdAt: '2026-12-10T11:00:00.000Z',
      item: 'Cement', warehouse: 'Main', qty: 10, price: 100
    }],
    issues: [{
      date: '2026-12-10', createdAt: '2026-12-10T09:00:00.000Z',
      item: 'Cement', warehouse: 'Main', type: 'صرف لمشروع', project: 'P11', qty: 2
    }]
  });
  assert.equal(issueBeforePurchase.projects[0].unpricedQty, 2);
  assert.equal(issueBeforePurchase.projects[0].materialCost, 0);
  assert.equal(issueBeforePurchase.projects[0].complete, false);

  const purchaseBeforeIssue = computeProjectMaterialCosts({
    purchases: [{
      date: '2026-12-10', createdAt: '2026-12-10T09:00:00.000Z',
      item: 'Cement', warehouse: 'Main', qty: 10, price: 100
    }],
    issues: [{
      date: '2026-12-10', createdAt: '2026-12-10T11:00:00.000Z',
      item: 'Cement', warehouse: 'Main', type: 'صرف لمشروع', project: 'P12', qty: 2
    }]
  });
  assert.equal(purchaseBeforeIssue.projects[0].pricedQty, 2);
  assert.equal(purchaseBeforeIssue.projects[0].materialCost, 200);
  assert.equal(purchaseBeforeIssue.projects[0].complete, true);
});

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

test('project returns reverse the original issue cost', () => {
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

test('a project return only reverses the matching item and warehouse allocation', () => {
  const result = computeProjectMaterialCosts({
    items: [
      { name: 'Cement', warehouse: 'Main', openingQty: 5, openingCost: 100 },
      { name: 'Sand', warehouse: 'Main', openingQty: 5 }
    ],
    issues: [
      { date: '2026-12-02', item: 'Cement', warehouse: 'Main', type: 'صرف لمشروع', project: 'P7', qty: 2 },
      { date: '2026-12-02', item: 'Sand', warehouse: 'Main', type: 'صرف لمشروع', project: 'P7', qty: 3 },
      { date: '2026-12-03', item: 'Cement', warehouse: 'Main', type: 'مرتجع', project: 'P7', qty: 1 }
    ]
  });
  assert.equal(result.projects[0].pricedQty, 1);
  assert.equal(result.projects[0].unpricedQty, 3);
  assert.equal(result.projects[0].materialCost, 100);
  assert.equal(result.projects[0].returnsValue, 100);
  assert.equal(result.projects[0].complete, false);
});

test('a project return restores the original issue cost after later purchases change average cost', () => {
  const result = computeProjectMaterialCosts({
    purchases: [
      { date: '2026-12-01', item: 'Steel', warehouse: 'Main', qty: 10, price: 50 },
      { date: '2026-12-03', item: 'Steel', warehouse: 'Main', qty: 10, price: 100 }
    ],
    issues: [
      { date: '2026-12-02', item: 'Steel', warehouse: 'Main', type: 'صرف لمشروع', project: 'P8', qty: 4 },
      { date: '2026-12-04', item: 'Steel', warehouse: 'Main', type: 'مرتجع', project: 'P8', qty: 1 },
      { date: '2026-12-05', item: 'Steel', warehouse: 'Main', type: 'صرف لمشروع', project: 'P8', qty: 1 }
    ]
  });
  assert.equal(result.projects[0].returnsValue, 50);
  assert.equal(result.projects[0].pricedQty, 4);
  assert.equal(result.projects[0].materialCost, 229.41);
  assert.equal(result.projects[0].complete, true);
});

test('project costing rejects boolean and array quantities instead of coercing them', () => {
  const result = computeProjectMaterialCosts({
    purchases: [
      { date: '2026-12-01', item: 'Steel', warehouse: 'Main', qty: true, price: 50 },
      { date: '2026-12-01', item: 'Steel', warehouse: 'Main', qty: [], price: 50 }
    ],
    issues: [{ date: '2026-12-02', item: 'Steel', warehouse: 'Main', type: 'صرف لمشروع', project: 'P9', qty: 1 }]
  });
  assert.equal(result.projects[0].unpricedQty, 1);
  assert.equal(result.projects[0].materialCost, 0);
});

test('unmatched project returns are flagged and never assigned an invented cost', () => {
  const result = computeProjectMaterialCosts({
    issues: [
      { date: '2026-12-02', item: 'Steel', warehouse: 'Main', type: 'مرتجع', project: 'P10', qty: 2 }
    ]
  });
  assert.equal(result.projects[0].materialCost, 0);
  assert.equal(result.projects[0].unpricedQty, 0);
  assert.equal(result.projects[0].unmatchedReturnsQty, 2);
  assert.equal(result.projects[0].complete, false);
  assert.equal(result.complete, false);
});
