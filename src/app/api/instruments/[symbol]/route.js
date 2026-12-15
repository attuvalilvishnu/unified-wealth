import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';
import { fetchInstrumentMarketData } from '@/lib/market/instrumentMarketData';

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

  const [marketData, profile] = await Promise.all([
    fetchInstrumentMarketData(decodedSymbol),
    Promise.resolve(getInstrumentCatalogProfile(decodedSymbol)),
  ]);

  return NextResponse.json(
    {
      ...marketData,
      profile,
    },
    {
      headers: {
        'Cache-Control': 'private, max-age=300',
      },
    }
  );
}
