import { unstable_rethrow } from 'next/navigation';
import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { getFundProfiles } from '@/lib/market/fundProfiles';

/**
 * What each security is, to group a list by, and its sector mix, top holdings and yield (live
 * sources only, see fundProfiles): `?symbols=A,B` → { profiles: { A: {...} } }.
 */
export async function GET(request) {
  try {
    const { user } = await getAuthenticatedContext();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const symbols = (new URL(request.url).searchParams.get('symbols') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!symbols.length) return NextResponse.json({ profiles: {} });
    const profiles = await getFundProfiles(symbols);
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
