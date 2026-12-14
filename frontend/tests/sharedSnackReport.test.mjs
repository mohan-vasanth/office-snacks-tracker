import test from 'node:test';
import assert from 'node:assert/strict';
import { physicalQuantity, formatQty } from '../src/sharedSnackReport.js';

// Mirrors the Map-based "combine by snack" aggregation used in App.jsx (Reports' snackTotals /
// breakListText) and supabaseData.js (summarizeBreak): sum each record's physicalQuantity() and
// its already-divided amount, grouped by snackId.
function combineBySnack(records) {
  const totals = new Map();
  for (const r of records) {
    const item = totals.get(r.snackId) || { name: r.snackName, qty: 0, amount: 0 };
    item.qty += physicalQuantity(r);
    item.amount += Number(r.amount);
    totals.set(r.snackId, item);
  }
  return [...totals.values()];
}

const rec = (snackId, name, quantity, unitPrice, sharedCount, employeeName) => ({
  snackId, snackName: name, quantity, unitPrice,
  sharedCount, employeeName,
  amount: (unitPrice * quantity) / (sharedCount || 1),
});

test('physicalQuantity: non-shared record contributes its full quantity', () => {
  assert.equal(physicalQuantity({ quantity: 1, sharedCount: 1 }), 1);
  assert.equal(physicalQuantity({ quantity: 3 }), 3); // sharedCount missing -> defaults to 1 (legacy rows)
});
test('physicalQuantity: shared record contributes its fair share', () => {
  assert.equal(physicalQuantity({ quantity: 1, sharedCount: 3 }), 1 / 3);
  assert.equal(physicalQuantity({ quantity: 2, sharedCount: 3 }), 2 / 3);
});
test('physicalQuantity: a bad/zero sharedCount falls back to 1 rather than dividing by zero', () => {
  assert.equal(physicalQuantity({ quantity: 4, sharedCount: 0 }), 4);
  assert.equal(physicalQuantity({ quantity: 4, sharedCount: -1 }), 4);
});

test('formatQty: whole numbers print without decimals; fractions round to 2dp', () => {
  assert.equal(formatQty(1), '1');
  assert.equal(formatQty(2), '2');
  assert.equal(formatQty(1 / 3 + 1 / 3 + 1 / 3), '1'); // floating noise rounds away
  assert.equal(formatQty(2 / 3), '0.67');
});

// --- Scenario tests from the task, at the combined (cross-employee) report layer -------------

test('1) one employee buys one Cup Cake for 35: combined Qty 1, Price 35', () => {
  const [cake] = combineBySnack([rec(1, 'Cup Cake', 1, 35, 1, 'Saran')]);
  assert.equal(formatQty(cake.qty), '1');
  assert.equal(cake.amount, 35);
});

test('2) three employees share one Cup Cake for 35 (shared by 3): combined Qty 1, Price 35', () => {
  const records = [
    rec(1, 'Cup Cake', 1, 35, 3, 'Saran'),
    rec(1, 'Cup Cake', 1, 35, 3, 'Mohan'),
    rec(1, 'Cup Cake', 1, 35, 3, 'Bharath'),
  ];
  // each individual record's own cost is still exactly 1/3 of 35
  for (const r of records) assert.equal(r.amount, 35 / 3);
  const [cake] = combineBySnack(records);
  assert.equal(formatQty(cake.qty), '1');
  assert.ok(Math.abs(cake.amount - 35) < 1e-9);
});

test('3) three employees independently buy one Cup Cake each: combined Qty 3, Price 105', () => {
  const records = [
    rec(1, 'Cup Cake', 1, 35, 1, 'Saran'),
    rec(1, 'Cup Cake', 1, 35, 1, 'Mohan'),
    rec(1, 'Cup Cake', 1, 35, 1, 'Bharath'),
  ];
  const [cake] = combineBySnack(records);
  assert.equal(formatQty(cake.qty), '3');
  assert.equal(cake.amount, 105);
});

test('4) two separate 3-way-shared Cup Cakes are both counted (combined Qty 2, Price 70)', () => {
  const groupA = ['Saran', 'Mohan', 'Bharath'].map(name => rec(1, 'Cup Cake', 1, 35, 3, name));
  const groupB = ['Divya', 'Kavi', 'Ilan'].map(name => rec(1, 'Cup Cake', 1, 35, 3, name));
  const [cake] = combineBySnack([...groupA, ...groupB]);
  assert.equal(formatQty(cake.qty), '2');
  assert.ok(Math.abs(cake.amount - 70) < 1e-9);
});

test('5) shared snacks with different quantities: 3 people split 2 Cup Cakes (combined Qty 2, Price 70)', () => {
  const records = ['Saran', 'Mohan', 'Bharath'].map(name => rec(1, 'Cup Cake', 2, 35, 3, name));
  const [cake] = combineBySnack(records);
  assert.equal(formatQty(cake.qty), '2');
  assert.ok(Math.abs(cake.amount - 70) < 1e-9);
});

test('6) shared snacks with different employee counts combine correctly (a 2-way and a 3-way group)', () => {
  const twoWay = ['Saran', 'Mohan'].map(name => rec(1, 'Cup Cake', 1, 35, 2, name));
  const threeWay = ['Divya', 'Kavi', 'Ilan'].map(name => rec(1, 'Cup Cake', 1, 35, 3, name));
  const [cake] = combineBySnack([...twoWay, ...threeWay]);
  assert.equal(formatQty(cake.qty), '2'); // one cake per group
  assert.ok(Math.abs(cake.amount - 70) < 1e-9);
});

test('7) legacy records without shared_count behave exactly as before (quantity unchanged)', () => {
  const legacy = { snackId: 1, snackName: 'Tea', quantity: 2, unitPrice: 10, amount: 20 }; // no sharedCount field at all
  assert.equal(physicalQuantity(legacy), 2);
  const [tea] = combineBySnack([legacy]);
  assert.equal(formatQty(tea.qty), '2');
  assert.equal(tea.amount, 20);
});

test('individual employee cost is untouched by combining: each sharer still owes unitPrice*quantity/sharedCount', () => {
  const r = rec(1, 'Cup Cake', 1, 35, 3, 'Saran');
  assert.ok(Math.abs(r.amount - 11.666666666666666) < 1e-9);
});
