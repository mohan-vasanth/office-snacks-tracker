import { useCallback, useEffect } from 'react';
import { api } from './supabaseData';
import { urlBase64ToUint8Array, isStaleSubscriptionOwner } from './push.js';
import { shouldAutoRecoverSubscription } from './notificationPermission.js';

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY?.trim();

// Device-scoped (not per-day): tracks which employee this browser's current push subscription
// belongs to, so a shared device that changes hands without an explicit logout (session expiry,
// browser closed without clicking Logout) can still be detected and corrected on the next subscribe.
const SUBSCRIPTION_OWNER_KEY = 'pushSubscriptionOwner';

// Registers this browser/device for real Web Push, so reminders can reach the employee even with
// the tab/browser closed. Purely additive to Phase 1's foreground Notification permission: calling
// subscribe() after Notification.requestPermission() grants adds a push subscription on top.
export function usePushSubscription({ employeeId }) {
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;

  const subscribe = useCallback(async () => {
    if (!supported || !employeeId || !VAPID_PUBLIC_KEY) return { ok: false, reason: 'unsupported' };
    try {
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      let storedOwner = null;
      try { storedOwner = window.localStorage.getItem(SUBSCRIPTION_OWNER_KEY); } catch {}
      // A subscription already on this device, but registered for a different employee, is stale:
      // unsubscribe it first so the old push endpoint goes dead immediately. We can't delete the
      // previous employee's row from here (RLS rightly forbids it), but once the endpoint itself is
      // unsubscribed, any future delivery to it 404s/410s, and the Edge Function's existing
      // invalid-subscription cleanup (supabase/functions/send-reminders/index.ts) removes that row
      // on its own next attempt -- no migration or server change needed to close the gap.
      if (subscription && isStaleSubscriptionOwner(storedOwner, employeeId)) {
        try { await subscription.unsubscribe(); } catch {}
        subscription = null;
      }
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
        });
      }
      const json = subscription.toJSON();
      // Upsert keyed by (employee_id, endpoint): re-registering the same device keeps one row, never
      // a duplicate -- whether this is a brand-new subscription or recovering an existing valid one.
      await api('/push-subscriptions', {
        method: 'POST',
        body: JSON.stringify({
          employeeId,
          endpoint: json.endpoint,
          p256dh: json.keys?.p256dh,
          auth: json.keys?.auth,
          userAgent: navigator.userAgent,
        }),
      });
      try { window.localStorage.setItem(SUBSCRIPTION_OWNER_KEY, String(employeeId)); } catch {}
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: err.message || 'subscribe-failed' };
    }
  }, [supported, employeeId]);

  // On login/app load, silently recover an existing-but-missing subscription -- but only when
  // permission was already granted earlier (never prompts) and only for a non-admin employee
  // (shouldAutoRecoverSubscription returns false for a null employeeId, i.e. an admin account).
  useEffect(() => {
    if (!supported) return;
    const permission = typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'unsupported';
    if (!shouldAutoRecoverSubscription(permission, employeeId)) return;
    subscribe();
  }, [supported, employeeId, subscribe]);

  // Unsubscribes this browser/device entirely: removes the stored row (while still authenticated,
  // so RLS still allows deleting this employee's own row) and the browser-level push subscription
  // itself. Called on logout so a shared device's next login (a different employee) gets a brand
  // new subscription/endpoint -- never silently inherits the previous employee's subscription.
  const unsubscribe = useCallback(async () => {
    if (!supported) return;
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (!subscription) return;
      try {
        const rows = await api('/push-subscriptions');
        const match = (rows || []).find((r) => r.endpoint === subscription.endpoint);
        if (match) await api(`/push-subscriptions/${match.id}`, { method: 'DELETE' });
      } catch {}
      await subscription.unsubscribe();
    } catch {}
    try { window.localStorage.removeItem(SUBSCRIPTION_OWNER_KEY); } catch {}
  }, [supported]);

  return { supported, subscribe, unsubscribe };
}
