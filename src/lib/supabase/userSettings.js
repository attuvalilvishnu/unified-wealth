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

/**
 * Choices that were saved with the login, each now its own user_settings row under the same name.
 * A signed-in member's are put back into user.user_metadata when the login is read, so the code
 * that reads them there is unchanged; saving goes to the table only.
 */
export const MOVED_SETTINGS = [
  'account_nicknames',
  'account_uses',
  'brokerage_labels',
  'calculator_plans',
  'cleared_chats',
  'hidden_brokerages',
  'low_cash_time',
  'market_alerts',
  'price_alerts',
  'push_off',
  'recurring_status',
  'saved_mixes',
  'share_finances_with_spouse',
  'share_portfolio_value',
  'show_ai_button',
  'show_mutual_funds',
  'swing_paper',
  'target_mix',
  'watchlist',
  'watchlist_custom',
  'wealthsimple_plan',
];
const MOVED = new Set(MOVED_SETTINGS);

/** The member, with the choices of their user_settings rows over any left with the login. */
export function withMovedSettings(user, rows = []) {
  if (!user) return user;
  const moved = Object.fromEntries(
    (rows || []).filter((row) => MOVED.has(row?.key)).map((row) => [row.key, row.value])
  );
  // What is still with the login, so saving can take an out-of-date copy out of it
  const login = user.login_metadata || user.user_metadata || {};
  return { ...user, login_metadata: login, user_metadata: { ...login, ...moved } };
}

/** The moved choices' rows of these members (with an admin client, of anyone): userId → rows. */
export async function readMovedSettingRows(client, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  const byUser = new Map(ids.map((id) => [id, []]));
  if (!client || ids.length === 0) return byUser;
  try {
    const { data, error } = await client
      .from('user_settings')
      .select('user_id, key, value')
      .in('user_id', ids)
      .in('key', MOVED_SETTINGS);
    if (error) return byUser;
    for (const row of data || []) byUser.get(row.user_id)?.push(row);
  } catch {
    // Read as they are with the login
  }
  return byUser;
}

/** One member with their moved choices, read with this client. */
export async function loadMovedSettings(client, user) {
  if (!user?.id) return user;
  const rows = (await readMovedSettingRows(client, [user.id])).get(user.id);
  return withMovedSettings(user, rows);
}

// Not allowed in the table yet (before migration 0025 adds the names): kept with the login instead
const isNotAllowedYet = (error) =>
  isMissingTable(error) ||
  error?.code === '23514' ||
  /user_settings_key_check/i.test(String(error?.message || ''));

/**
 * Saves choices of a member, as { name: value } (null removes one): to user_settings, with any
 * copy left with the login taken out, so the sign-in cookie stays small. `client` is the member's
 * own (or an admin one, with `admin` true). The member's user_metadata is updated in place.
 */
export async function saveMovedSettings({ client, user, admin = false }, values) {
  const entries = Object.entries(values || {}).filter(([key]) => MOVED.has(key));
  if (!client || !user?.id || entries.length === 0) return { error: null };
  const now = new Date().toISOString();
  const upserts = entries
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => ({ user_id: user.id, key, value, updated_at: now }));
  const removed = entries
    .filter(([, value]) => value === null || value === undefined)
    .map(([key]) => key);

  let error = null;
  try {
    if (upserts.length > 0) ({ error } = await client.from('user_settings').upsert(upserts));
    if (!error && removed.length > 0) {
      ({ error } = await client
        .from('user_settings')
        .delete()
        .eq('user_id', user.id)
        .in('key', removed));
    }
  } catch (err) {
    error = err;
  }

  const loginUpdate = (data) =>
    admin
      ? client.auth.admin.updateUserById(user.id, { user_metadata: data })
      : client.auth.updateUser({ data });

  if (error && isNotAllowedYet(error)) {
    // No row for it yet: kept with the login, as before
    const fallback = await loginUpdate(Object.fromEntries(entries));
    if (fallback.error) return { error: fallback.error };
  } else if (error) {
    return { error };
  } else {
    // A copy left with the login is out of date: taken out (the login keeps a null)
    const login = user.login_metadata || user.user_metadata || {};
    const stale = entries.filter(([key]) => login[key] != null);
    if (stale.length > 0) {
      await Promise.resolve(loginUpdate(Object.fromEntries(stale.map(([key]) => [key, null])))).catch(
        () => null
      );
    }
  }
  user.user_metadata = { ...(user.user_metadata || {}), ...Object.fromEntries(entries) };
  if (user.login_metadata && !error) {
    user.login_metadata = {
      ...user.login_metadata,
      ...Object.fromEntries(entries.map(([key]) => [key, null])),
    };
  }
  return { error: null };
}
