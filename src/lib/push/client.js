/**
 * Client-side Web Push helpers shared between SettingsView and PushPromptBanner.
 */

export function isPushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY)
  );
}

export async function getExistingPushSubscription() {
  if (!isPushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/sw.js');
  return reg?.pushManager?.getSubscription() || null;
}

/**
 * Sends this device's subscription to the server again. A device can think it is subscribed while
 * the server lost or never got its address (then nothing arrives): this mends that. Saving the
 * same one twice only updates it. Returns whether this device is subscribed.
 */
export async function resaveExistingPush() {
  if (!isPushSupported() || Notification.permission !== 'granted') return false;
  const sub = await getExistingPushSubscription();
  if (!sub) return false;
  await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sub.toJSON()),
  });
  return true;
}

function urlBase64ToUint8Array(base64String) {
  const pad = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

/**
 * Registers the service worker, requests Notification permission if needed,
 * subscribes to PushManager, and saves the subscription to /api/push/subscribe.
 * @returns {Promise<{ ok: boolean, permission: NotificationPermission, reason?: string }>}
 */
export async function subscribeToPush() {
  if (!isPushSupported()) {
    return { ok: false, permission: 'denied', reason: 'Push notifications are not supported on this browser.' };
  }

  await navigator.serviceWorker.register('/sw.js');
  const reg = await navigator.serviceWorker.ready;

  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') {
    return {
      ok: false,
      permission: perm,
      reason: 'Notification permission was denied in browser settings.',
    };
  }

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY),
      });
    } catch {
      // Private windows and browsers inside other apps refuse here, whatever the permission says.
      return {
        ok: false,
        permission: perm,
        reason: 'This browser does not allow notifications. Turn them on in the app on your phone.',
      };
    }
  }

  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sub.toJSON()),
  });

  if (!res.ok) {
    throw new Error('Failed to save push subscription.');
  }

  return { ok: true, permission: 'granted' };
}

/**
 * Turns on notifications here if possible: { here, anywhere, reason }. `anywhere` also counts
 * the user's other devices, so a browser that refuses does not stop alerts for a phone.
 */
export async function ensurePush() {
  let reason = '';
  try {
    if (await getExistingPushSubscription()) return { here: true, anywhere: true, reason };
    const result = await subscribeToPush();
    if (result.ok) return { here: true, anywhere: true, reason };
    reason = result.reason;
  } catch (err) {
    reason = err?.message || 'Could not turn on notifications here.';
  }
  const elsewhere = await fetch('/api/push/subscribe', { cache: 'no-store' })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  return { here: false, anywhere: elsewhere?.hasSubscription === true, reason };
}

export async function unsubscribeFromPush() {
  const existing = await getExistingPushSubscription();
  if (!existing) return;

  await fetch('/api/push/subscribe', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: existing.endpoint }),
  });
  await existing.unsubscribe();
}
