import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import { loadPortalPortfolioData } from '@/lib/portfolio/repository';

export async function GET(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const currencyParam = searchParams.get('currency')?.toUpperCase();
  const displayCurrency =
    currencyParam === 'USD' || currencyParam === 'CAD'
      ? currencyParam
      : ctx.profile?.preferred_currency || 'CAD';

  const data = await loadPortalPortfolioData(ctx, {
    transactions: false,
    contributionEntries: false,
  });
  const summary = buildPortfolioSummary({
    holdings: data.holdings,
    accounts: data.accounts,
    snapshots: data.snapshots,
    fxRate: data.fxRate,
    displayCurrency,
  });

  return NextResponse.json({
    ...data,
    summary,
  });
}
