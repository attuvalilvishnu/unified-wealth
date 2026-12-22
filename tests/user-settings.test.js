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
