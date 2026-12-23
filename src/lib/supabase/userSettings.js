/**
 * Settings kept in the user_settings table rather than with the login, where Supabase copies them
 * into the sign-in cookie of every request. Until the table is there, and for a member whose
 * setting has not been moved yet, the copy with the login is read and saved as before.
 */

// The key in the table, and the one it had with the login
const LOGIN_KEY = {
  dashboard: 'dashboard',
  tax_drafts: 'uwTaxDrafts',
  notifications_read: 'notifications_read',
};

/** A setting of the signed-in member, or null. */
export async function readUserSetting(ctx, key) {
  const fromLogin = ctx?.user?.user_metadata?.[LOGIN_KEY[key]] ?? null;
  if (!ctx?.supabase || !ctx?.user) return fromLogin;
  try {
    const { data, error } = await ctx.supabase
      .from('user_settings')
      .select('value')
      .eq('user_id', ctx.user.id)
      .eq('key', key)
      .maybeSingle();
    if (error || !data) return fromLogin;
    return data.value ?? fromLogin;
  } catch {
    return fromLogin;
  }
}

// The table is not in the database (before migration 0018), as PostgREST or Postgres reports it
const isMissingTable = (error) =>
  error?.code === '42P01' ||
  error?.code === 'PGRST205' ||
  /relation .* does not exist|could not find the table/i.test(String(error?.message || ''));

/** Saves a setting of the signed-in member: { error }. */
export async function saveUserSetting(ctx, key, value) {
  const loginKey = LOGIN_KEY[key];
  let error = null;
  try {
    ({ error } = await ctx.supabase
      .from('user_settings')
      .upsert({ user_id: ctx.user.id, key, value, updated_at: new Date().toISOString() }));
  } catch (err) {
    error = err;
  }
  if (error && isMissingTable(error)) {
    // A setting that was never kept with the login (like T1 personal details) never goes there.
    if (!loginKey) return { error };
    // No table yet: keep it with the login, as before
    const fallback = await ctx.supabase.auth.updateUser({ data: { [loginKey]: value } });
    return { error: fallback.error || null };
  }
  // Any other failure is said, never hidden by saving somewhere the next read does not look
  if (error) return { error };
  // The copy with the login is out of date now: take it out, so the cookie shrinks
  if (ctx.user.user_metadata?.[loginKey] != null) {
    await ctx.supabase.auth.updateUser({ data: { [loginKey]: null } }).catch(() => null);
  }
  return { error: null };
}
