// Pure Web Push helpers -- no DOM/React dependency, so unit-testable directly.

// pushManager.subscribe needs the VAPID public key as a Uint8Array, not the base64url string VAPID
// tools print. Standard conversion (RFC 4648 base64url -> standard base64 -> bytes).
export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

// A shared device's browser-level push subscription can only ever belong to one employee at a
// time. If the subscription on this device was last registered for a different employee, it is
// stale and must be unsubscribed before a new one is created for the current employee -- otherwise
// the previous employee could keep receiving (or having delivered-but-undisplayed) reminders meant
// for them on a device they're no longer using. `storedOwner` is whatever was last written to
// localStorage; both values may be numbers or strings depending on the caller, so compare as strings.
export function isStaleSubscriptionOwner(storedOwner, employeeId) {
  return storedOwner != null && String(storedOwner) !== String(employeeId);
}
