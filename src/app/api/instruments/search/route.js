import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { searchSymbols } from '@/lib/market/symbolSearch';

export async function GET(request) {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const q = (new URL(request.url).searchParams.get('q') || '').trim().slice(0, 60);
  if (!q) return NextResponse.json({ results: [] });
  const results = await searchSymbols(q);
  return NextResponse.json(
    { results },
    { headers: { 'Cache-Control': results ? 'private, max-age=300' : 'no-store' } },
  );
}
