// Server-side mirror of frontend/src/reminders.js's BREAK_SCHEDULE / nextDueStep. Deliberately
// duplicated, not imported: Supabase bundles each Edge Function from only its own directory, so a
// cross-package import from frontend/src is not reliably deployable. Keep both files' minute
// tables and suppression rules (holiday / already-submitted) in sync if the schedule ever changes.

export interface ScheduleStep {
  minute: number;
  kind: 'open' | 'reminder' | 'final' | 'closed';
  message: string;
}

export const BREAK_SCHEDULE: Record<'MORNING' | 'EVENING', { closeLabel: string; steps: ScheduleStep[] }> = {
  MORNING: {
    closeLabel: '12:00 PM',
    steps: [
      { minute: 660, kind: 'open', message: 'Morning snack entry is now open — log it before 12:00 PM.' },
      { minute: 690, kind: 'reminder', message: "You haven't logged your morning snack yet — entry closes at 12:00 PM." },
      { minute: 710, kind: 'final', message: 'Last call — morning snack entry closes at 12:00 PM.' },
      { minute: 720, kind: 'closed', message: 'The morning snack entry window has closed.' },
    ],
  },
  EVENING: {
    closeLabel: '5:00 PM',
    steps: [
      { minute: 990, kind: 'open', message: 'Evening snack entry is now open — log it before 5:00 PM.' },
      { minute: 1005, kind: 'reminder', message: "You haven't logged your evening snack yet — entry closes at 5:00 PM." },
      { minute: 1015, kind: 'final', message: 'Last call — evening snack entry closes at 5:00 PM.' },
      { minute: 1020, kind: 'closed', message: 'The evening snack entry window has closed.' },
    ],
  },
};

// The function runs once a minute, so "due" means "exactly now" -- no catch-up window is needed
// the way the frontend's polling hook needs one (that hook can miss a minute while the tab is
// closed; this scheduler cannot, since it is itself the clock).
export function stepDueNow(breakType: 'MORNING' | 'EVENING', nowMinutes: number): ScheduleStep | null {
  return BREAK_SCHEDULE[breakType].steps.find((s) => s.minute === nowMinutes) ?? null;
}

export function minutesSinceMidnight(date: Date, timeZone = 'Asia/Kolkata'): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  const [h, m] = parts.split(':').map(Number);
  return h * 60 + m;
}

export function kolkataDay(date: Date, timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(date);
}
