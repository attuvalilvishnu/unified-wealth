import { describe, expect, it, vi } from 'vitest';
import { readUserSetting, saveUserSetting } from '@/lib/supabase/userSettings';

// A fake Supabase client: a user_settings table (or none) and the login's metadata
function fakeCtx({ rows = null, metadata = {}, upsertError = null } = {}) {
  const updateUser = vi.fn(async () => ({ error: null }));
  const upsert = vi.fn(async () => ({ error: upsertError }));
  const from = vi.fn(() => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () =>
        rows === null ? { data: null, error: { message: 'relation "user_settings" does not exist' } } : { data: rows, error: null },
      upsert,
    };
    return query;
  });
  return { ctx: { user: { id: 'u1', user_metadata: metadata }, supabase: { from, auth: { updateUser } } }, updateUser, upsert };
}

describe('settings kept out of the sign-in cookie', () => {
  it('reads the table, and the login copy when the table or row is missing', async () => {
    expect(await readUserSetting(fakeCtx({ rows: { value: { a: 1 } } }).ctx, 'dashboard')).toEqual({ a: 1 });
    expect(await readUserSetting(fakeCtx({ metadata: { uwTaxDrafts: { 2025: {} } } }).ctx, 'tax_drafts')).toEqual({ 2025: {} });
    expect(await readUserSetting(fakeCtx().ctx, 'notifications_read')).toBeNull();
  });

  it('saves to the table and takes the old copy out of the login', async () => {
    const { ctx, upsert, updateUser } = fakeCtx({ rows: {}, metadata: { dashboard: { old: true } } });
    expect(await saveUserSetting(ctx, 'dashboard', { new: true })).toEqual({ error: null });
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'u1', key: 'dashboard', value: { new: true } }));
    expect(updateUser).toHaveBeenCalledWith({ data: { dashboard: null } });
  });

  it('keeps saving with the login until the table is there', async () => {
    const { ctx, updateUser } = fakeCtx({
      upsertError: { code: 'PGRST205', message: "Could not find the table 'public.user_settings'" },
    });
    expect(await saveUserSetting(ctx, 'tax_drafts', { 2026: {} })).toEqual({ error: null });
    expect(updateUser).toHaveBeenCalledWith({ data: { uwTaxDrafts: { 2026: {} } } });
  });

  it('says when the table refuses the save, instead of saving with the login', async () => {
    const refused = { code: '42501', message: 'permission denied for table user_settings' };
    const { ctx, updateUser } = fakeCtx({ upsertError: refused });
    expect(await saveUserSetting(ctx, 'tax_drafts', { 2026: {} })).toEqual({ error: refused });
    expect(updateUser).not.toHaveBeenCalled();
  });
});

import {
  MOVED_SETTINGS,
  readMovedSettingRows,
  saveMovedSettings,
  withMovedSettings,
} from '@/lib/supabase/userSettings';

// A fake client for the moved choices: the rows saved, and what goes to the login
function fakeClient({ upsertError = null } = {}) {
  const calls = { upsert: [], deleted: [], login: [] };
  const query = (rows) => {
    const q = {
      select: () => q,
      in: () => q,
      eq: () => q,
      then: (resolve) => resolve({ data: rows, error: null }),
      upsert: async (value) => {
        calls.upsert.push(value);
        return { error: upsertError };
      },
      delete: () => {
        const d = {
          eq: () => d,
          in: async (_, keys) => {
            calls.deleted.push(keys);
            return { error: null };
          },
        };
        return d;
      },
    };
    return q;
  };
  const client = {
    from: () => query([{ user_id: 'u1', key: 'watchlist', value: ['VFV.TO'] }]),
    auth: {
      updateUser: async ({ data }) => {
        calls.login.push(data);
        return { error: null };
      },
    },
  };
  return { client, calls };
}

describe('choices moved out of the login', () => {
  it('puts the table’s over what is left with the login', () => {
    const user = withMovedSettings({ id: 'u1', user_metadata: { watchlist: ['OLD'], full_name: 'A' } }, [
      { key: 'watchlist', value: ['NEW'] },
      { key: 'not_moved', value: 1 },
    ]);
    expect(user.user_metadata).toEqual({ watchlist: ['NEW'], full_name: 'A' });
    expect(user.login_metadata).toEqual({ watchlist: ['OLD'], full_name: 'A' });
  });

  it('reads several members’ rows at once', async () => {
    const { client } = fakeClient();
    const rows = await readMovedSettingRows(client, ['u1', 'u2']);
    expect(rows.get('u1')).toEqual([{ user_id: 'u1', key: 'watchlist', value: ['VFV.TO'] }]);
    expect(rows.get('u2')).toEqual([]);
  });

  it('saves to the table, removes a null, and takes an old copy out of the login', async () => {
    const { client, calls } = fakeClient();
    const user = withMovedSettings({ id: 'u1', user_metadata: { target_mix: [1] } }, []);
    expect(
      await saveMovedSettings({ client, user }, { account_nicknames: { a: 'Mine' }, target_mix: null })
    ).toEqual({ error: null });
    expect(calls.upsert[0]).toEqual([
      expect.objectContaining({ user_id: 'u1', key: 'account_nicknames', value: { a: 'Mine' } }),
    ]);
    expect(calls.deleted).toEqual([['target_mix']]);
    expect(calls.login).toEqual([{ target_mix: null }]);
    expect(user.user_metadata.account_nicknames).toEqual({ a: 'Mine' });
  });

  it('keeps saving with the login until the table takes the name', async () => {
    const { client, calls } = fakeClient({
      upsertError: { code: '23514', message: 'violates check constraint "user_settings_key_check"' },
    });
    const user = { id: 'u1', user_metadata: {} };
    expect(await saveMovedSettings({ client, user }, { watchlist: ['X'] })).toEqual({ error: null });
    expect(calls.login).toEqual([{ watchlist: ['X'] }]);
  });

  it('are each in the migration', async () => {
    const fs = await import('node:fs');
    const sql = fs.readFileSync('supabase/migrations/0025_move_login_settings.sql', 'utf8');
    // Added after the move, never kept with the login: allowed by a later migration instead
    const later = {
      swing_paper: 'supabase/migrations/0028_swing_paper.sql',
      show_mutual_funds: 'supabase/migrations/0033_show_mutual_funds_setting.sql',
      watchlist_custom: 'supabase/migrations/0035_watchlist_custom_setting.sql',
    };
    for (const key of MOVED_SETTINGS) {
      if (later[key]) expect(fs.readFileSync(later[key], 'utf8')).toContain(`'${key}'`);
      else expect(sql.split(`'${key}'`).length).toBeGreaterThanOrEqual(4);
    }
  });
});
