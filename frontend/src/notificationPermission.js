// Pure notification-permission helpers -- no DOM/React/network dependency, so unit-testable
// directly (unlike useSnackReminders.js, which imports supabaseData and can't be loaded by a plain
// Node test runner).

export const NOTIFICATION_BLOCKED_MESSAGE =
  "Notifications are blocked for this site. To get snack reminders even when the app is closed, open your browser's site settings for this page, allow Notifications, then click the bell again.";

// Pure decision for the bell button's click handler, so "never re-request a denied/already-decided
// permission" is a single testable rule instead of logic buried in a JSX onClick.
//   'granted'      -> just (re)subscribe to push; no permission prompt needed.
//   'default'      -> this click IS the user gesture -- request permission once, then subscribe.
//   'denied'       -> never call requestPermission again; show the explanation only.
//   anything else  -> unsupported browser; nothing to do.
export function bellClickAction(permission) {
  if (permission === 'granted') return 'subscribe';
  if (permission === 'default') return 'request-then-subscribe';
  if (permission === 'denied') return 'explain-denied';
  return 'noop';
}

// Whether login/app-load should silently recover a push subscription -- only when permission was
// already granted earlier (never prompts) and the account is a non-admin employee.
export function shouldAutoRecoverSubscription(permission, employeeId) {
  return permission === 'granted' && employeeId != null;
}
