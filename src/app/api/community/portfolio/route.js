import { NextResponse } from 'next/server';
import { buildPercentageOnlyPortfolio } from '@/lib/community/publicPortfolio';
import { getFundProfiles } from '@/lib/market/fundProfiles';
import { fetchLiveQuotesBatch } from '@/lib/market/instrumentMarketData';
import { quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';
import {
  SAMPLE_ACCOUNTS,
  SAMPLE_FX_RATE,
  SAMPLE_HOLDINGS,
  SAMPLE_TRANSACTIONS,
} from '@/lib/sample/portfolioSample';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { loadMovedSettings } from '@/lib/supabase/userSettings';

/** Off unless the owner turned it on in Settings; also off when the setting cannot be read. */
async function sharesTotals(admin, userId) {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error || !data?.user) return false;
  const user = await loadMovedSettings(admin, data.user);
  return user.user_metadata?.share_portfolio_value === true;
}

export async function GET(request) {
  const ctx = await getAuthenticatedContext();
  const url = new URL(request.url);
  const targetUserId = url.searchParams.get('userId')?.trim() || '';

  if (!targetUserId) {
    return NextResponse.json({ error: 'userId is required.' }, { status: 400 });
  }

  if (!ctx.configured) {
    const pctPortfolio = buildPercentageOnlyPortfolio({
      holdings: SAMPLE_HOLDINGS,
      accounts: SAMPLE_ACCOUNTS,
      transactions: SAMPLE_TRANSACTIONS,
      quotes: Object.fromEntries(
        SAMPLE_HOLDINGS.map((h) => [
          quoteSymbolOf(h),
          {
            price: h.currentPrice,
            currency: h.currency,
            dayChangePct: 0.6,
            marketTime: new Date().toISOString(),
          },
        ])
      ),
      fxRate: SAMPLE_FX_RATE,
    });
    return NextResponse.json({
      userId: targetUserId,
      displayName: 'Alex M.',
      shareEnabled: true,
      portfolio: pctPortfolio,
    });
  }

  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ error: 'Admin client unavailable.' }, { status: 503 });
  }

  try {
    const { data: targetProfile, error: profileError } = await admin
      .from('profiles')
      .select('id, display_name, email, share_portfolio_pct')
      .eq('id', targetUserId)
      .maybeSingle();

    if (profileError) {
      throw profileError;
    }

    if (!targetProfile) {
      return NextResponse.json({ error: 'User not found.' }, { status: 404 });
    }

    if (targetProfile.share_portfolio_pct === false) {
      return NextResponse.json({
        userId: targetProfile.id,
        displayName:
          targetProfile.display_name || targetProfile.email?.split('@')[0] || 'Investor',
        shareEnabled: false,
        portfolio: null,
      });
    }

    // The same data the owner's own pages use; only percentages leave the server, plus the two
    // totals when the owner allows it.
    const [{ accounts, holdings, transactions, fxRate }, includeTotals] = await Promise.all([
      loadPortalPortfolioData({
        configured: true,
        supabase: admin,
        user: { id: targetUserId },
      }),
      sharesTotals(admin, targetUserId).catch(() => false),
    ]);
    const [quotes, fundProfiles] = await Promise.all([
      fetchLiveQuotesBatch([...new Set(holdings.map(quoteSymbolOf).filter(Boolean))]).catch(() => ({})),
      getFundProfiles(holdings.map((h) => h.ticker)).catch(() => ({})),
    ]);
    const portfolio = buildPercentageOnlyPortfolio({
      holdings,
      accounts,
      transactions,
      quotes,
      fxRate,
      includeTotals,
      fundProfiles,
    });

    return NextResponse.json({
      userId: targetProfile.id,
      displayName:
        targetProfile.display_name || targetProfile.email?.split('@')[0] || 'Investor',
      shareEnabled: true,
      portfolio,
    });
  } catch (err) {
    console.error('[api/community/portfolio] GET error:', err);
    return NextResponse.json(
      { error: err?.message || 'Could not load portfolio allocation.' },
      { status: 500 }
    );
  }
}
