// Maps the app's safe ?view= URL parameter to a page name, so a notification click (or any other
// deep link) can open the right page on load. Keep in sync with the ?view values public/sw.js's
// notificationclick handler constructs, and with the existing ?view=report behavior (admin Reports
// link) -- both are handled here so neither can drift out of sync with the other.
export function pageForView(view) {
  if (view === 'report') return 'Reports';
  if (view === 'take-snacks') return 'Take Snacks';
  return null;
}
