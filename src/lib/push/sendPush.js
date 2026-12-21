import * as webpush from 'web-push';
import { createAdminClient } from '@/lib/supabase/admin';
import { alertsOff } from './alertKinds';

let vapidConfigured = false;

function ensureVapid() {
  if (vapidConfigured) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return false;

  webpush.setVapidDetails('mailto:support@unifiedwealth.app', publicKey, privateKey);
  vapidConfigured = true;
  return true;
}

/**
 * Sends a Web Push notification to all registered devices of a given user.
 * With a `kind` (see ALERT_KINDS) nothing is sent when the user turned that kind off.
 * `delivery` holds web-push options, such as `urgency` and `TTL`.
 * Silently cleans up expired (404 / 410) subscriptions.
 */
export async function sendPushToUser({
  userId,
  kind = null,
  title = 'UnifiedWealth',
  body = '',
  url = '/community',
  delivery = undefined,
}) {
  if (!userId || !ensureVapid()) return { sent: 0 };
  const admin = createAdminClient();
  if (!admin) return { sent: 0 };

  if (kind) {
    const { data } = await admin.auth.admin.getUserById(userId);
    if (alertsOff(data?.user).includes(kind)) return { sent: 0 };
  }

  const { data: subs } = await admin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', userId);

  if (!Array.isArray(subs) || subs.length === 0) return { sent: 0 };

  const payload = JSON.stringify({ title, body, url });
  let sent = 0;

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
          delivery
        );
        sent += 1;
      } catch (err) {
        const status = err?.statusCode;
        if (status === 404 || status === 410) {
          await admin.from('push_subscriptions').delete().eq('id', sub.id);
        }
      }
    })
  );

  return { sent };
}
