import { unstable_rethrow } from 'next/navigation';
import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { fetchInstrumentProfiles } from '@/lib/market/instrumentMarketData';

/** What each security is, to group a list by: `?symbols=A,B` → { profiles: { A: {...} } }. */
export async function GET(request) {
  try {
    const { user } = await getAuthenticatedContext();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const symbols = (new URL(request.url).searchParams.get('symbols') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!symbols.length) return NextResponse.json({ profiles: {} });
    const profiles = await fetchInstrumentProfiles(symbols);
    return NextResponse.json(
      { profiles },
      { headers: { 'Cache-Control': 'private, max-age=3600' } }
    );
  } catch (err) {
    unstable_rethrow(err);
    console.error('[api/instruments/profiles] GET error:', err);
    return NextResponse.json({ profiles: {} });
  }
}
