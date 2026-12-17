import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickHoliday, holidayHeadline, upcomingHolidays } from '../src/holidays.js';

test('pickHoliday matches an admin-added Saturday exactly', () => {
  const holidays = [{ id: 1, day: '2026-12-19', name: 'Office Leave', type: null }];
  assert.deepEqual(pickHoliday(holidays, '2026-12-19'), holidays[0]);
});

test('pickHoliday matches an admin-added Sunday exactly', () => {
  const holidays = [{ id: 2, day: '2026-12-20', name: 'Office Leave', type: null }];
  assert.deepEqual(pickHoliday(holidays, '2026-12-20'), holidays[1 - 1]);
});

test('pickHoliday has no weekday logic -- a weekday holiday also matches', () => {
  const holidays = [{ id: 3, day: '2026-12-25', name: 'Christmas', type: 'Festival' }];
  assert.deepEqual(pickHoliday(holidays, '2026-12-25'), holidays[0]);
});

test('pickHoliday returns null for a day with no holiday', () => {
  const holidays = [{ id: 1, day: '2026-12-19', name: 'Office Leave', type: null }];
  assert.equal(pickHoliday(holidays, '2026-12-21'), null);
});

test('pickHoliday returns null for an empty or missing list', () => {
  assert.equal(pickHoliday([], '2026-12-19'), null);
  assert.equal(pickHoliday(undefined, '2026-12-19'), null);
});

test('holidayHeadline uses "Company" when no type is set, matching the required example', () => {
  const holiday = { day: '2026-12-19', name: 'Office Leave', type: null };
  assert.equal(holidayHeadline(holiday, 'Today'), 'Today is a company holiday – Office Leave');
});

test('holidayHeadline lowercases a custom type', () => {
  const holiday = { day: '2027-01-14', name: 'Pongal', type: 'Festival' };
  assert.equal(holidayHeadline(holiday, 'Today'), 'Today is a festival holiday – Pongal');
});

test('holidayHeadline uses the caller-supplied label for a non-today date', () => {
  const holiday = { day: '2026-12-20', name: 'Office Leave', type: null };
  assert.equal(holidayHeadline(holiday, '20 Dec 2026'), '20 Dec 2026 is a company holiday – Office Leave');
});

test('holidayHeadline returns null when there is no holiday', () => {
  assert.equal(holidayHeadline(null, 'Today'), null);
});

test('edit is reflected immediately: changing the stored name changes the next lookup+headline', () => {
  const holidays = [{ id: 1, day: '2026-12-19', name: 'Office Leave', type: null }];
  holidays[0] = { ...holidays[0], name: 'Founders Day' };
  const found = pickHoliday(holidays, '2026-12-19');
  assert.equal(holidayHeadline(found, 'Today'), 'Today is a company holiday – Founders Day');
});

test('delete is reflected immediately: removing the row makes the day holiday-free', () => {
  let holidays = [{ id: 1, day: '2026-12-19', name: 'Office Leave', type: null }];
  holidays = holidays.filter(h => h.id !== 1);
  assert.equal(pickHoliday(holidays, '2026-12-19'), null);
});

test('add is reflected immediately: a freshly appended row is found on the next lookup', () => {
  let holidays = [];
  holidays = [...holidays, { id: 4, day: '2027-01-26', name: 'Republic Day', type: 'National' }];
  assert.equal(pickHoliday(holidays, '2027-01-26').name, 'Republic Day');
});

test('upcomingHolidays returns only strictly-future holidays, earliest first', () => {
  const holidays = [
    { id: 1, day: '2026-12-25', name: 'Christmas', type: 'Festival' },
    { id: 2, day: '2026-12-19', name: 'Office Leave', type: null },
    { id: 3, day: '2026-12-20', name: 'Office Leave', type: null },
    { id: 4, day: '2026-12-10', name: 'Past Holiday', type: null },
  ];
  const result = upcomingHolidays(holidays, '2026-12-17');
  assert.deepEqual(result.map(h => h.day), ['2026-12-19', '2026-12-20', '2026-12-25']);
});

test('upcomingHolidays excludes today itself (that is the "today" banner\'s job)', () => {
  const holidays = [{ id: 1, day: '2026-12-17', name: 'Office Leave', type: null }];
  assert.deepEqual(upcomingHolidays(holidays, '2026-12-17'), []);
});

test('upcomingHolidays excludes past holidays entirely', () => {
  const holidays = [{ id: 1, day: '2026-01-01', name: "New Year's Day", type: null }];
  assert.deepEqual(upcomingHolidays(holidays, '2026-12-17'), []);
});

test('upcomingHolidays respects the count cap', () => {
  const holidays = [
    { id: 1, day: '2027-01-01', name: 'A', type: null },
    { id: 2, day: '2027-01-14', name: 'B', type: null },
    { id: 3, day: '2027-01-26', name: 'C', type: null },
    { id: 4, day: '2027-03-29', name: 'D', type: null },
  ];
  assert.equal(upcomingHolidays(holidays, '2026-12-17', 2).length, 2);
});

test('upcomingHolidays reflects edit/delete immediately: an edited date re-sorts, a deleted row disappears', () => {
  let holidays = [
    { id: 1, day: '2026-12-19', name: 'Office Leave', type: null },
    { id: 2, day: '2026-12-20', name: 'Office Leave', type: null },
  ];
  holidays = holidays.map(h => (h.id === 1 ? { ...h, day: '2026-12-21' } : h));
  assert.deepEqual(upcomingHolidays(holidays, '2026-12-17').map(h => h.day), ['2026-12-20', '2026-12-21']);
  holidays = holidays.filter(h => h.id !== 2);
  assert.deepEqual(upcomingHolidays(holidays, '2026-12-17').map(h => h.day), ['2026-12-21']);
});
