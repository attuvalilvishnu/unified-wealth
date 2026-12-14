import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const [{ data: connections, error: connErr }, { data: accounts, error: acctErr }] =
    await Promise.all([
      ctx.supabase
        .from('brokerage_connections')
        .select('*')
        .eq('user_id', ctx.user.id)
        .order('created_at', { ascending: false }),
      ctx.supabase
        .from('investment_accounts')
        .select('*')
        .eq('user_id', ctx.user.id)
        .order('brokerage_name', { ascending: true }),
    ]);

  if (connErr || acctErr) {
    return NextResponse.json({ error: 'Failed to load brokerage connections.' }, { status: 500 });
  }

  return NextResponse.json({
    connections: connections || [],
    accounts: accounts || [],
  });
}
