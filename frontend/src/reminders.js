// Pure snack-entry reminder schedule/decision logic -- no DOM, no timers, no timezone lookups, so
// it is fully deterministic to unit-test. "minute" is minutes since midnight in Asia/Kolkata.

export const BREAK_SCHEDULE = {
  MORNING: { closeLabel: '12:00 PM', steps: [
    { minute: 660, kind: 'open', message: 'Morning snack entry is now open — log it before 12:00 PM.' },
    { minute: 690, kind: 'reminder', message: "You haven't logged your morning snack yet — entry closes at 12:00 PM." },
    { minute: 710, kind: 'final', message: 'Last call — morning snack entry closes at 12:00 PM.' },
    { minute: 720, kind: 'closed', message: 'The morning snack entry window has closed.' },
  ] },
  EVENING: { closeLabel: '5:00 PM', steps: [
    { minute: 990, kind: 'open', message: 'Evening snack entry is now open — log it before 5:00 PM.' },
    { minute: 1005, kind: 'reminder', message: "You haven't logged your evening snack yet — entry closes at 5:00 PM." },
    { minute: 1015, kind: 'final', message: 'Last call — evening snack entry closes at 5:00 PM.' },
    { minute: 1020, kind: 'closed', message: 'The evening snack entry window has closed.' },
  ] },
};

// Scopes a reminder's "already shown" state to one employee, one day, one break and one step, so a
// new day / a different logged-in employee always starts with a clean slate.
export function reminderKey(employeeId, day, breakType, kind) {
  return `snackReminder:${employeeId}:${day}:${breakType}:${kind}`;
}

// Picks the single most-recent due-but-unshown step for a break, or null.
// submitted/isHoliday both suppress every step for that break -- reminders only ever nag someone
// who truly hasn't recorded anything yet, and never fire on an Admin-declared holiday.
export function nextDueStep({ nowMinutes, breakType, submitted, isHoliday, shownKinds }) {
  if (submitted || isHoliday) return null;
  const schedule = BREAK_SCHEDULE[breakType];
  if (!schedule) return null;
  const shown = shownKinds instanceof Set ? shownKinds : new Set(shownKinds || []);
  let due = null;
  for (const step of schedule.steps) {
    if (step.minute <= nowMinutes && !shown.has(step.kind)) due = step;
  }
  return due;
}
