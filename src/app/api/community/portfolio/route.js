import { NextResponse } from 'next/server';
import { getLatestUsdToCadRate } from '@/lib/currency/fx';
import { buildPercentageOnlyPortfolio } from '@/lib/community/publicPortfolio';
import { mapAccountRow, mapHoldingRow, mapManualHoldingRow } from '@/lib/portfolio/snapshots';
import { SAMPLE_ACCOUNTS, SAMPLE_FX_RATE, SAMPLE_HOLDINGS } from '@/lib/sample/portfolioSample';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';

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

    const [acctRes, holdRes, manualRes, fxRate] = await Promise.all([
      admin.from('investment_accounts').select('*').eq('user_id', targetUserId),
      admin.from('holdings').select('*').eq('user_id', targetUserId),
      admin.from('manual_holdings').select('*').eq('user_id', targetUserId),
      getLatestUsdToCadRate({ supabase: admin }).catch(() => null),
    ]);

    if (acctRes.error) throw acctRes.error;
    if (holdRes.error) throw holdRes.error;

    const accounts = (acctRes.data || []).map((row) => mapAccountRow(row));
    const accountMap = new Map(accounts.map((a) => [a.id, a]));
    const holdings = [
      ...(holdRes.data || []).map((row) => mapHoldingRow(row, accountMap)),
      ...(manualRes?.data || []).map((row) => mapManualHoldingRow(row)),
    ];

    const portfolio = buildPercentageOnlyPortfolio({
      holdings,
      accounts,
      fxRate,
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
