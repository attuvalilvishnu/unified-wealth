import { unstable_rethrow } from 'next/navigation';
import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { isAdmin } from '@/lib/admin/access';
import {
  fetchLiveQuotesBatch,
  LIVE_QUOTE_MAX_AGE_MS,
  QUOTE_MAX_AGE_MS,
} from '@/lib/market/instrumentMarketData';

export async function GET(request) {
  try {
    const { user } = await getAuthenticatedContext();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const raw = searchParams.get('symbols') || '';
    const symbols = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (symbols.length === 0) {
      return NextResponse.json({ quotes: {} });
    }

    // Live prices (kept 8 seconds, for the dashboard's 10-second refresh) for the admin alone;
    // the rest get prices kept up to 2 minutes, so the price service is asked little
    const quotes = await fetchLiveQuotesBatch(symbols, {
      maxAgeMs: isAdmin(user) ? LIVE_QUOTE_MAX_AGE_MS : QUOTE_MAX_AGE_MS,
    });
    return NextResponse.json({ quotes });
  } catch (err) {
    // Lets Next.js finish its own work (e.g. stopping at the build-time prerender) instead of logging it as an error
    unstable_rethrow(err);
    console.error('[api/instruments/quotes] GET error:', err);
    return NextResponse.json({ quotes: {} });
  }
}
