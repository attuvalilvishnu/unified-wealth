import { NextResponse } from 'next/server';
import { normalizeBrokerageLabels } from '@/lib/portfolio/brokerageLabels';
import { normalizeHiddenBrokerages } from '@/lib/portfolio/hiddenBrokerages';
import { loadCachedWealthsimpleRates } from '@/lib/market/cachedWealthsimpleRates';
import { normalizePlan, ratesKeyOf } from '@/lib/portfolio/wealthsimplePlan';
import { withAlert } from '@/lib/push/alertKinds';
import { normalizeLowCashTime } from '@/lib/push/alertSchedule';
import { normalizeTargetMix } from '@/lib/portfolio/targetMix';
import { readDashboards } from '@/lib/portfolio/dashboardLayout';
import { readRecurringStatus } from '@/lib/portfolio/recurringPurchases';
import { readPriceAlerts } from '@/lib/portfolio/priceAlerts';
import { MAX_WATCHED, normalizeMyList, readWatchlist } from '@/lib/portfolio/watchlist';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { readUserSetting, saveUserSetting } from '@/lib/supabase/userSettings';
import { isPlanKey, withCalculatorPlan } from '@/lib/portfolio/calculatorPlan';
import { withSavedMix } from '@/lib/portfolio/savedMixes';
import { saveMovedSettings } from '@/lib/supabase/userSettings';

export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // The Dashboard layouts too, so a page left open can get what another device saved.
  return NextResponse.json({
    profile: ctx.profile,
    dashboard: readDashboards((await readUserSetting(ctx, 'dashboard')) || null),
  });
}

export async function PATCH(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  // Kept with the login rather than in `profiles`, and saved on its own.
  if (body.wealthsimplePlan !== undefined) {
    const plan = normalizePlan({ plan: body.wealthsimplePlan, setOn: new Date().toISOString() });
    if (body.wealthsimplePlan !== null && !plan) {
      return NextResponse.json({ error: 'Unknown Wealthsimple plan' }, { status: 400 });
    }
    if (plan) {
      const { plans, live } = await loadCachedWealthsimpleRates();
      if (live) plan.ratesKey = ratesKeyOf(plan.plan, plans);
    }
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { wealthsimple_plan: plan });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your plan' }, { status: 500 });
    }
    return NextResponse.json({ wealthsimplePlan: plan });
  }

  // A Calculator plan, kept with the login so it is the same on every device.
  // `plan: null` removes it.
  if (body.calculatorPlan !== undefined) {
    const { key, plan } = body.calculatorPlan || {};
    if (!isPlanKey(key)) {
      return NextResponse.json({ error: 'Unknown plan' }, { status: 400 });
    }
    const plans = withCalculatorPlan(ctx.user.user_metadata?.calculator_plans, key, plan);
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { calculator_plans: plans });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your plan' }, { status: 500 });
    }
    return NextResponse.json({ calculatorPlan: plans[key] || null });
  }

  // A mix saved from Compare mixes, kept with the login for My plan to use.
  // `{ mix }` saves it (one of the same name is replaced); `{ removeId }` takes one out.
  if (body.savedMix !== undefined) {
    const list = withSavedMix(ctx.user.user_metadata?.saved_mixes, {
      mix: body.savedMix?.mix || null,
      removeId: typeof body.savedMix?.removeId === 'string' ? body.savedMix.removeId : null,
    });
    if (!list) return NextResponse.json({ error: 'That mix could not be saved' }, { status: 400 });
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { saved_mixes: list });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your mix' }, { status: 500 });
    }
    return NextResponse.json({ savedMixes: list });
  }

  // Also kept with the login and saved on its own.
  if (typeof body.showAiButton === 'boolean') {
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { show_ai_button: body.showAiButton });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your choice' }, { status: 500 });
    }
    return NextResponse.json({ showAiButton: body.showAiButton });
  }

  // Saved on its own: whether mutual funds show in stock lists.
  if (typeof body.showMutualFunds === 'boolean') {
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { show_mutual_funds: body.showMutualFunds });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your choice' }, { status: 500 });
    }
    return NextResponse.json({ showMutualFunds: body.showMutualFunds });
  }

  // Also kept with the login and saved on its own.
  if (typeof body.marketAlerts === 'boolean') {
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { market_alerts: body.marketAlerts });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your choice' }, { status: 500 });
    }
    return NextResponse.json({ marketAlerts: body.marketAlerts });
  }

  // Also kept with the login and saved on its own.
  if (body.pushAlert !== undefined) {
    const off = withAlert(ctx.user, body.pushAlert?.kind, body.pushAlert?.on);
    if (!off) return NextResponse.json({ error: 'Unknown notification' }, { status: 400 });
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { push_off: off });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your choice' }, { status: 500 });
    }
    return NextResponse.json({ pushOff: off });
  }

  // Also kept with the login and saved on its own.
  if (body.lowCashTime !== undefined) {
    // Null follows the default the admin sets.
    const lowCashTime = normalizeLowCashTime(body.lowCashTime);
    if (lowCashTime === null && body.lowCashTime !== null) {
      return NextResponse.json({ error: 'Pick a time from the list' }, { status: 400 });
    }
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { low_cash_time: lowCashTime });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your choice' }, { status: 500 });
    }
    return NextResponse.json({ lowCashTime });
  }

  // Kept in user_settings, out of the sign-in cookie, and saved on its own.
  if (body.dashboard !== undefined) {
    const dashboard = readDashboards(body.dashboard);
    const { error } = await saveUserSetting(ctx, 'dashboard', dashboard);
    if (error) {
      return NextResponse.json({ error: 'Failed to save your layout' }, { status: 500 });
    }
    return NextResponse.json({ dashboard });
  }

  // The tax page's drafts, one per tax year: kept in user_settings too.
  if (body.taxDrafts !== undefined) {
    const drafts = body.taxDrafts;
    const valid =
      drafts && typeof drafts === 'object' && !Array.isArray(drafts) &&
      Object.keys(drafts).every((year) => /^20[0-9]{2}$/.test(year)) &&
      JSON.stringify(drafts).length <= 50000;
    if (!valid) {
      return NextResponse.json({ error: 'Invalid tax drafts' }, { status: 400 });
    }
    const { error } = await saveUserSetting(ctx, 'tax_drafts', drafts);
    if (error) {
      return NextResponse.json({ error: 'Failed to save your tax numbers' }, { status: 500 });
    }
    return NextResponse.json({ taxDrafts: drafts });
  }

  // Also kept with the login: one symbol put on the watchlist, or taken off with its price alerts.
  if (body.watch !== undefined) {
    const symbol = String(body.watch?.symbol || '').trim().toUpperCase();
    if (!/^[A-Z0-9.\-^=]{1,20}$/.test(symbol)) {
      return NextResponse.json({ error: 'Unknown symbol' }, { status: 400 });
    }
    const watchlist = readWatchlist(ctx.user).filter((item) => item !== symbol);
    const isOn = body.watch.on === true;
    if (isOn) watchlist.push(symbol);
    if (isOn && watchlist.length > MAX_WATCHED) {
      return NextResponse.json(
        { error: `You can follow ${MAX_WATCHED} investments. Remove one first.` },
        { status: 400 }
      );
    }
    const priceAlerts = readPriceAlerts(ctx.user).filter((alert) => isOn || alert.symbol !== symbol);
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { watchlist, price_alerts: priceAlerts });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your watchlist' }, { status: 500 });
    }
    return NextResponse.json({ watchlist, priceAlerts });
  }

  // My list on the Watchlist: the symbols the member put on it, in their order
  if (body.myList !== undefined) {
    const myList = normalizeMyList(body.myList);
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { watchlist_custom: myList });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your list' }, { status: 500 });
    }
    return NextResponse.json({ myList });
  }

  // Also kept with the login: the member's own names for their brokerages, all at once.
  if (body.brokerageLabels !== undefined) {
    const brokerageLabels = normalizeBrokerageLabels(body.brokerageLabels);
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { brokerage_labels: brokerageLabels });
    if (error) {
      return NextResponse.json({ error: 'Failed to save the names' }, { status: 500 });
    }
    return NextResponse.json({ brokerageLabels });
  }

  // Also kept with the login: the brokerages left out of every page, by real name
  if (body.hiddenBrokerages !== undefined) {
    const hiddenBrokerages = normalizeHiddenBrokerages(body.hiddenBrokerages);
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { hidden_brokerages: hiddenBrokerages });
    if (error) {
      return NextResponse.json({ error: 'Failed to save the hidden brokerages' }, { status: 500 });
    }
    return NextResponse.json({ hiddenBrokerages });
  }

  // Also kept with the login and saved on its own. An empty list removes it.
  // Recurring buys the member marked paused, or said still run after a missed turn.
  if (body.recurringStatus !== undefined) {
    const recurringStatus = readRecurringStatus(body.recurringStatus);
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { recurring_status: recurringStatus });
    if (error) {
      return NextResponse.json({ error: 'Failed to save the recurring buy' }, { status: 500 });
    }
    return NextResponse.json({ recurringStatus });
  }

  if (body.targetMix !== undefined) {
    const mix = normalizeTargetMix(body.targetMix);
    if (!mix) {
      return NextResponse.json(
        { error: 'Give each investment a share, together at most 100%.' },
        { status: 400 }
      );
    }
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { target_mix: mix });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your target' }, { status: 500 });
    }
    return NextResponse.json({ targetMix: mix });
  }

  const updates = {};
  if (typeof body.displayName === 'string') {
    updates.display_name = body.displayName.trim().slice(0, 80);
  }
  if (body.preferredCurrency === 'CAD' || body.preferredCurrency === 'USD') {
    updates.preferred_currency = body.preferredCurrency;
  }
  if (body.themePreference === 'dark' || body.themePreference === 'light') {
    updates.theme_preference = body.themePreference;
  }
  if (typeof body.sharePortfolioPct === 'boolean') {
    updates.share_portfolio_pct = body.sharePortfolioPct;
  }
  if (Array.isArray(body.favoriteAccounts)) {
    updates.favorite_accounts = Array.from(
      new Set(
        body.favoriteAccounts
          .filter((id) => typeof id === 'string')
          .map((id) => id.trim())
          .filter(Boolean)
      )
    ).slice(0, 200);
  }
  if (body.craRoomOverrides && typeof body.craRoomOverrides === 'object' && !Array.isArray(body.craRoomOverrides)) {
    const cleaned = {};
    for (const [yr, map] of Object.entries(body.craRoomOverrides)) {
      if (!/^\d{4}$/.test(yr) || !map || typeof map !== 'object' || Array.isArray(map)) continue;
      const yearBucket = {};
      for (const [acctType, amt] of Object.entries(map)) {
        if (!['TFSA', 'FHSA', 'RRSP', 'RESP'].includes(acctType)) continue;
        const num = Number(amt);
        if (Number.isFinite(num) && num >= 0) {
          yearBucket[acctType] = num;
        }
      }
      if (Object.keys(yearBucket).length > 0) {
        cleaned[yr] = yearBucket;
      }
    }
    updates.cra_room_overrides = cleaned;
  }

  // Kept with the login, and on for everyone who has not turned it off: whether a linked spouse's
  // Tax page shows this member's own figures (income, refund).
  if (typeof body.shareFinancesWithSpouse === 'boolean') {
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { share_finances_with_spouse: body.shareFinancesWithSpouse });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your choice' }, { status: 500 });
    }
    if (Object.keys(updates).length === 0 && typeof body.sharePortfolioValue !== 'boolean') {
      return NextResponse.json({ shareFinancesWithSpouse: body.shareFinancesWithSpouse });
    }
  }

  // Also kept with the login, so it is off for everyone who has not turned it on.
  if (typeof body.sharePortfolioValue === 'boolean') {
    const { error } = await saveMovedSettings({ client: ctx.supabase, user: ctx.user }, { share_portfolio_value: body.sharePortfolioValue });
    if (error) {
      return NextResponse.json({ error: 'Failed to save your sharing choice' }, { status: 500 });
    }
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ sharePortfolioValue: body.sharePortfolioValue });
    }
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No valid fields provided' }, { status: 400 });
  }

  const { data, error } = await ctx.supabase
    .from('profiles')
    .update(updates)
    .eq('id', ctx.user.id)
    .select('id, email, display_name, preferred_currency, theme_preference, cra_room_overrides, favorite_accounts, share_portfolio_pct')
    .single();

  if (error) {
    return NextResponse.json({ error: 'Failed to update profile' }, { status: 500 });
  }

  return NextResponse.json({ profile: data });
}
