// Pure holiday-matching/copy helpers shared by the Dashboard and Take Snacks banners, so the same
// logic is defined once and is unit-testable without a JSX/React toolchain.

// Finds the admin-entered holiday (if any) for an exact calendar day (e.g. '2026-12-19').
// Works for any day an admin explicitly added -- weekday (including Saturday/Sunday) is irrelevant.
export function pickHoliday(holidays, day) {
  return (holidays || []).find(h => h.day === day) || null;
}

// Builds the banner headline, e.g. "Today is a company holiday – Office Leave" or
// "19 Dec 2026 is a festival holiday – Pongal". whenLabel is a caller-formatted date/"Today" string.
export function holidayHeadline(holiday, whenLabel) {
  if (!holiday) return null;
  const typeLabel = (holiday.type || 'Company').toLowerCase();
  return `${whenLabel} is a ${typeLabel} holiday – ${holiday.name}`;
}

// Strictly-future holidays (day > afterDay), earliest first, capped to `count`. Used to show
// upcoming holidays even on a day that isn't itself a holiday -- the "today" banner (pickHoliday)
// already covers afterDay itself, so this intentionally excludes it to avoid showing it twice.
export function upcomingHolidays(holidays, afterDay, count = 3) {
  return (holidays || [])
    .filter(h => h.day > afterDay)
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
    .slice(0, count);
}
