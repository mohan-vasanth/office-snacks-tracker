import { useEffect, useRef, useState, useCallback } from 'react';
import { api } from './supabaseData';
import { BREAK_SCHEDULE, reminderKey, nextDueStep } from './reminders.js';
export { NOTIFICATION_BLOCKED_MESSAGE, bellClickAction, shouldAutoRecoverSubscription } from './notificationPermission.js';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const nowMinutes = () => {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).split(':');
  return Number(h) * 60 + Number(m);
};

function shownKindsFor(day, employeeId, breakType) {
  const shown = new Set();
  for (const step of BREAK_SCHEDULE[breakType].steps) {
    if (localStorage.getItem(reminderKey(employeeId, day, breakType, step.kind))) shown.add(step.kind);
  }
  return shown;
}

// Reminds the current employee ("own" user accounts only, never Admin) to log their Morning/Evening
// snack before each window closes -- in-app always, plus an opt-in foreground Notification. Polling +
// localStorage (keyed by employee+day+break+step) make this safe across refreshes and multiple tabs:
// a step is marked shown the instant it is surfaced, so a concurrent tab's own tick sees it as done.
export function useSnackReminders({ employeeId, enabled }) {
  const [banner, setBanner] = useState(null);
  const dismissedKey = useRef(null);

  const check = useCallback(async () => {
    if (!enabled || !employeeId) return;
    const day = today();
    let records, noSnacks, holidays;
    try {
      [records, noSnacks, holidays] = await Promise.all([
        api(`/records?date=${day}`), api(`/no-snacks?date=${day}`), api('/holidays').catch(() => []),
      ]);
    } catch { return; }
    const isHoliday = (holidays || []).some(h => h.day === day);
    const submittedFor = (breakType) =>
      (records || []).some(r => r.breakType === breakType && String(r.employeeId) === String(employeeId)) ||
      (noSnacks || []).some(n => n.breakType === breakType && String(n.employeeId) === String(employeeId));
    for (const breakType of ['MORNING', 'EVENING']) {
      const step = nextDueStep({ nowMinutes: nowMinutes(), breakType, submitted: submittedFor(breakType), isHoliday, shownKinds: shownKindsFor(day, employeeId, breakType) });
      if (!step) continue;
      const key = reminderKey(employeeId, day, breakType, step.kind);
      if (localStorage.getItem(key)) continue;
      localStorage.setItem(key, '1');
      if (dismissedKey.current === key) continue;
      setBanner({ key, breakType, message: step.message });
      if (typeof window !== 'undefined' && window.Notification?.permission === 'granted') {
        try { new Notification('Office Snacks Tracker', { body: step.message, tag: key }); } catch {}
      }
    }
  }, [employeeId, enabled]);

  useEffect(() => {
    if (!enabled || !employeeId) { setBanner(null); return; }
    check();
    const timer = setInterval(check, 30000);
    return () => clearInterval(timer);
  }, [enabled, employeeId, check]);

  const dismiss = useCallback(() => { dismissedKey.current = banner?.key || null; setBanner(null); }, [banner]);
  return { banner, dismiss };
}

export function useNotificationPermission() {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [permission, setPermission] = useState(supported ? window.Notification.permission : 'unsupported');
  const request = useCallback(async () => {
    if (!supported) return;
    const result = await window.Notification.requestPermission();
    setPermission(result);
  }, [supported]);
  return { permission, supported, request };
}
