import { describe, expect, it, vi } from 'vitest';
import { lastActiveOf, noteSeen, seenIsStale } from '@/lib/admin/lastSeen';

describe('last seen', () => {
  const now = new Date('2026-12-20T12:00:00Z');

  it('uses the later of the last login and the last visit', () => {
    expect(lastActiveOf({ last_sign_in_at: '2026-12-19T09:00:00Z', app_metadata: { last_seen_at: '2026-12-20T11:55:00Z' } })).toBe(
      '2026-12-20T11:55:00.000Z'
    );
    expect(lastActiveOf({ last_sign_in_at: '2026-12-19T09:00:00Z' })).toBe('2026-12-19T09:00:00.000Z');
    expect(lastActiveOf({})).toBeNull();
  });

  it('saves at most every 10 minutes', async () => {
    expect(seenIsStale(null, now.getTime())).toBe(true);
    expect(seenIsStale('2026-12-20T11:55:00Z', now.getTime())).toBe(false);
    const updateUserById = vi.fn().mockResolvedValue({ error: null });
    const admin = { auth: { admin: { updateUserById } } };
    expect(await noteSeen(admin, { id: 'm1', app_metadata: { last_seen_at: '2026-12-20T11:55:00Z' } }, now)).toBe(false);
    expect(updateUserById).not.toHaveBeenCalled();
    expect(await noteSeen(admin, { id: 'm1', app_metadata: { last_seen_at: '2026-12-20T11:40:00Z' } }, now)).toBe(true);
    expect(updateUserById).toHaveBeenCalledWith('m1', { app_metadata: { last_seen_at: '2026-12-20T12:00:00.000Z' } });
  });
});
