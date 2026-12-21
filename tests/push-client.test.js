import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensurePush } from '@/lib/push/client';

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
