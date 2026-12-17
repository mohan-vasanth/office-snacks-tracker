import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageForView } from '../src/viewParam.js';

test('pageForView maps "report" to Reports (existing admin Reports-link behavior, preserved)', () => {
  assert.equal(pageForView('report'), 'Reports');
});

test('pageForView maps "take-snacks" to Take Snacks (the new reminder notification deep link)', () => {
  assert.equal(pageForView('take-snacks'), 'Take Snacks');
});

test('pageForView returns null for no param, an unknown value, or null/undefined', () => {
  assert.equal(pageForView(null), null);
  assert.equal(pageForView(undefined), null);
  assert.equal(pageForView(''), null);
  assert.equal(pageForView('something-else'), null);
});
