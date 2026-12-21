import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensurePush, resaveExistingPush } from '@/lib/push/client';

describe('Turning on notifications in a browser that refuses', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('explains why, and still counts the other devices of the user', async () => {
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'AAAA');
    const pushManager = {
      getSubscription: async () => null,
      subscribe: async () => {
        throw new DOMException('Registration failed - permission denied', 'NotAllowedError');
      },
    };
    vi.stubGlobal('PushManager', class {});
    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.stubGlobal('navigator', {
      serviceWorker: {
        register: async () => {},
        ready: Promise.resolve({ pushManager }),
        getRegistration: async () => ({ pushManager }),
      },
    });
    for (const hasSubscription of [true, false]) {
      vi.stubGlobal('fetch', async () => Response.json({ hasSubscription }));
      expect(await ensurePush()).toEqual({
        here: false,
        anywhere: hasSubscription,
        reason: expect.stringContaining('does not allow notifications'),
      });
    }
  });
});

describe('A device that thinks it is subscribed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const device = (subscription, permission = 'granted') => {
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'AAAA');
    const pushManager = { getSubscription: async () => subscription };
    vi.stubGlobal('PushManager', class {});
    vi.stubGlobal('Notification', { permission });
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ pushManager }) } });
  };

  it('gives the server its address again, so it is not lost', async () => {
    const json = { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: 'p', auth: 'a' } };
    device({ toJSON: () => json });
    const fetchMock = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await resaveExistingPush()).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith('/api/push/subscribe', expect.objectContaining({ method: 'POST', body: JSON.stringify(json) }));
  });

  it('does nothing when the device is not subscribed or not allowed', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    device(null);
    expect(await resaveExistingPush()).toBe(false);
    device({ toJSON: () => ({}) }, 'denied');
    expect(await resaveExistingPush()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
