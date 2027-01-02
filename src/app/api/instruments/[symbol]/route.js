import { NextResponse } from 'next/server';
import { fullHoldingsSource } from '@/lib/market/fundHoldings';
import { checkedDividendYield } from '@/lib/market/dividendFrequency';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';
import { fetchInstrumentMarketData } from '@/lib/market/instrumentMarketData';
import { getFundDetails } from '@/lib/market/fundDetails';
import { createAdminClient } from '@/lib/supabase/admin';

/** The fund's row in fund_details (what Yahoo doesn't give), or null. Never throws. */
async function fundDetailsOf(symbol) {
  try {
    const admin = createAdminClient();
    if (!admin) return null;
    const row =
      (await getFundDetails(admin, symbol)) ||
      (!/\.[A-Z]+$/.test(symbol) ? await getFundDetails(admin, `${symbol}.TO`) : null);
    // Only notes kept with the values (the company's name, which were read): nothing to show
    const NOTES = ['issuer', 'autoFields', 'secFees', 'secProspectus'];
    if (!row || Object.keys(row.data || {}).every((key) => NOTES.includes(key))) return null;
    return { data: row.data, sourceLabel: row.source_label, sourceDate: row.source_date, status: row.status };
  } catch {
    return null;
  }
}

export async function GET(_request, { params }) {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { symbol } = await params;
  const decodedSymbol = decodeURIComponent(symbol || '').trim();
  if (!decodedSymbol) {
    return NextResponse.json({ error: 'Symbol is required.' }, { status: 400 });
  }

  const [marketData, profile, fundDetails] = await Promise.all([
    fetchInstrumentMarketData(decodedSymbol),
    Promise.resolve(getInstrumentCatalogProfile(decodedSymbol)),
    fundDetailsOf(decodedSymbol.toUpperCase()),
  ]);

  // No yield from Yahoo yet (a new fund with one payment): the payments' own yield, with how often
  // it pays from the fund company's reader (Evolve's page says EEQT pays monthly)
  const payout = fundDetails?.data?.dividendFrequency;
  const fundamentals = marketData?.fundamentals;
  let shown = marketData;
  if (fundamentals && fundamentals.dividendYieldPct == null && payout) {
    const worked = checkedDividendYield(
      null,
      marketData.dividends,
      Number(marketData.quote?.price),
      Date.now(),
      payout === 'Annual' ? 'Yearly' : payout
    );
    if (worked != null) {
      shown = { ...marketData, fundamentals: { ...fundamentals, dividendYieldPct: worked, dividendYieldEstimated: true } };
    }
  }

  return NextResponse.json(
    {
      ...shown,
      profile,
      fundDetails,
      // Whether a fuller list of holdings than the top 10 can be read for it ("Show more")
      hasFullList: Boolean(fullHoldingsSource(decodedSymbol)),
    },
    {
      headers: {
        'Cache-Control': 'private, max-age=300',
      },
    }
  );
}
