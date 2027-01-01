import { NextResponse } from 'next/server';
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
    if (!row || Object.keys(row.data || {}).length === 0) return null;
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

  return NextResponse.json(
    {
      ...marketData,
      profile,
      fundDetails,
    },
    {
      headers: {
        'Cache-Control': 'private, max-age=300',
      },
    }
  );
}
