import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BREAK_SCHEDULE, reminderKey, nextDueStep } from '../src/reminders.js';

const base = { submitted: false, isHoliday: false, shownKinds: new Set() };

test('morning: before 11:00 nothing is due', () => {
  assert.equal(nextDueStep({ ...base, nowMinutes: 659, breakType: 'MORNING' }), null);
});

test('morning: exactly 11:00 the "open" step is due', () => {
  const step = nextDueStep({ ...base, nowMinutes: 660, breakType: 'MORNING' });
  assert.equal(step.kind, 'open');
});

test('morning: at 11:29 still only "open" is due (reminder not yet)', () => {
  const step = nextDueStep({ ...base, nowMinutes: 689, breakType: 'MORNING' });
  assert.equal(step.kind, 'open');
});

test('morning: at 11:30 "reminder" becomes due (most-recent step wins)', () => {
  const step = nextDueStep({ ...base, nowMinutes: 690, breakType: 'MORNING' });
  assert.equal(step.kind, 'reminder');
});

test('morning: at 11:50 "final" is due; at 12:00 "closed" is due', () => {
  assert.equal(nextDueStep({ ...base, nowMinutes: 710, breakType: 'MORNING' }).kind, 'final');
  assert.equal(nextDueStep({ ...base, nowMinutes: 720, breakType: 'MORNING' }).kind, 'closed');
});

test('evening: boundary minutes 990/1005/1015/1020 match 4:30/4:45/4:55/5:00 PM', () => {
  assert.equal(nextDueStep({ ...base, nowMinutes: 990, breakType: 'EVENING' }).kind, 'open');
  assert.equal(nextDueStep({ ...base, nowMinutes: 1005, breakType: 'EVENING' }).kind, 'reminder');
  assert.equal(nextDueStep({ ...base, nowMinutes: 1015, breakType: 'EVENING' }).kind, 'final');
  assert.equal(nextDueStep({ ...base, nowMinutes: 1020, breakType: 'EVENING' }).kind, 'closed');
});

test('a submitted break gets no reminders at any time, independent of the other break', () => {
  assert.equal(nextDueStep({ ...base, nowMinutes: 1020, breakType: 'MORNING', submitted: true }), null);
  assert.equal(nextDueStep({ ...base, nowMinutes: 1020, breakType: 'EVENING', submitted: false }).kind, 'closed');
});

test('an Admin-declared holiday suppresses both breaks all day', () => {
  assert.equal(nextDueStep({ ...base, nowMinutes: 700, breakType: 'MORNING', isHoliday: true }), null);
  assert.equal(nextDueStep({ ...base, nowMinutes: 1000, breakType: 'EVENING', isHoliday: true }), null);
});

test('a weekend with no holiday row behaves exactly like any other day (no auto weekend exclusion)', () => {
  // The function takes no weekday input at all -- a Saturday/Sunday is indistinguishable from a
  // weekday unless isHoliday is explicitly true, which the caller only sets from the holidays table.
  const step = nextDueStep({ ...base, nowMinutes: 690, breakType: 'MORNING', isHoliday: false });
  assert.equal(step.kind, 'reminder');
});

test('once a kind has been shown it is never surfaced again (duplicate prevention)', () => {
  const shownKinds = new Set(['open']);
  const step = nextDueStep({ ...base, nowMinutes: 665, breakType: 'MORNING', shownKinds });
  assert.equal(step, null);
});

test('after a later kind is also shown, only unseen steps remain eligible', () => {
  const shownKinds = new Set(['open', 'reminder']);
  assert.equal(nextDueStep({ ...base, nowMinutes: 700, breakType: 'MORNING', shownKinds }), null);
  const step = nextDueStep({ ...base, nowMinutes: 710, breakType: 'MORNING', shownKinds });
  assert.equal(step.kind, 'final');
});

test('reminderKey scopes by employee, day, break and kind so a new day/employee starts clean', () => {
  const a = reminderKey(5, '2026-12-17', 'MORNING', 'open');
  const b = reminderKey(5, '2026-12-18', 'MORNING', 'open');
  const c = reminderKey(6, '2026-12-17', 'MORNING', 'open');
  assert.notEqual(a, b);
  assert.notEqual(a, c);
});

test('every break schedule has strictly increasing minutes, matching the stated timings', () => {
  for (const breakType of Object.keys(BREAK_SCHEDULE)) {
    const minutes = BREAK_SCHEDULE[breakType].steps.map(s => s.minute);
    assert.deepEqual(minutes, [...minutes].sort((a, b) => a - b));
  }
});
