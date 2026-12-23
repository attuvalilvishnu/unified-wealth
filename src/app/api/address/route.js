import { NextResponse } from 'next/server';
import { addressLookupConfigured, suggestAddresses } from '@/lib/address/geoapify';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/validation/rateLimit';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

/** Address suggestions for the T1 details form: `?q=` the text typed so far. Never logged. */
export async function GET(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!addressLookupConfigured()) return NextResponse.json({ results: [], configured: false }, noStore);
  const rl = checkRateLimit(`address:${ctx.user.id}`, { limit: 40, windowMs: 60_000 });
  if (!rl.allowed) return NextResponse.json({ results: [] }, { status: 429 });
  const q = new URL(request.url).searchParams.get('q') || '';
  try {
    return NextResponse.json({ results: await suggestAddresses(q), configured: true }, noStore);
  } catch {
    // Typing it by hand still works.
    return NextResponse.json({ results: [], configured: true }, noStore);
  }
}
