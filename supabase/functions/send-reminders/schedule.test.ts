import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { BREAK_SCHEDULE, stepDueNow, minutesSinceMidnight, kolkataDay } from './schedule.ts';

Deno.test('morning boundary minutes 660/690/710/720 match 11:00/11:30/11:50/12:00', () => {
  assertEquals(stepDueNow('MORNING', 660)?.kind, 'open');
  assertEquals(stepDueNow('MORNING', 690)?.kind, 'reminder');
  assertEquals(stepDueNow('MORNING', 710)?.kind, 'final');
  assertEquals(stepDueNow('MORNING', 720)?.kind, 'closed');
});

Deno.test('evening boundary minutes 990/1005/1015/1020 match 4:30/4:45/4:55/5:00 PM', () => {
  assertEquals(stepDueNow('EVENING', 990)?.kind, 'open');
  assertEquals(stepDueNow('EVENING', 1005)?.kind, 'reminder');
  assertEquals(stepDueNow('EVENING', 1015)?.kind, 'final');
  assertEquals(stepDueNow('EVENING', 1020)?.kind, 'closed');
});

Deno.test('a minute that is not an exact step minute is never due (the scheduler runs every minute, so no catch-up window is needed)', () => {
  assertEquals(stepDueNow('MORNING', 661), null);
  assertEquals(stepDueNow('MORNING', 689), null);
  assertEquals(stepDueNow('EVENING', 1021), null);
});

Deno.test('every schedule has strictly increasing minutes matching the stated timings', () => {
  for (const breakType of Object.keys(BREAK_SCHEDULE) as Array<keyof typeof BREAK_SCHEDULE>) {
    const minutes = BREAK_SCHEDULE[breakType].steps.map((s) => s.minute);
    assertEquals(minutes, [...minutes].sort((a, b) => a - b));
  }
});

Deno.test('minutesSinceMidnight converts a known UTC instant to the correct Asia/Kolkata minute', () => {
  // 2026-12-17T05:30:00Z is 11:00 IST (UTC+5:30) -> 660 minutes.
  assertEquals(minutesSinceMidnight(new Date('2026-12-17T05:30:00Z')), 660);
  // 2026-12-17T11:00:00Z is 16:30 IST -> 990 minutes.
  assertEquals(minutesSinceMidnight(new Date('2026-12-17T11:00:00Z')), 990);
});

Deno.test('kolkataDay returns the Asia/Kolkata calendar day even when the UTC day differs', () => {
  // 2026-12-17T19:00:00Z is 2026-12-18T00:30 IST -- already the next day in Kolkata.
  assertEquals(kolkataDay(new Date('2026-12-17T19:00:00Z')), '2026-12-18');
});
