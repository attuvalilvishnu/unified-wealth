import { NextResponse } from 'next/server';
import { noticeFundProblem } from '@/lib/admin/fundNotices';
import { refreshAll } from '@/lib/market/fundDetails';
import { createAdminClient } from '@/lib/supabase/admin';

// Every fund read one after another; a US fund's first SEC read fetches its prospectus
export const maxDuration = 300;

/**
 * Called on the 1st and 15th of each month (the Supabase schedule 'fund-details'): reads every
 * fund in fund_details with its company's reader, and tells the admin in one notice of the funds
 * it couldn't fill.
 */
export async function POST(request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured.' }, { status: 503 });
  }
  if (request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ error: 'Supabase admin client is not configured.' }, { status: 503 });
  }
  try {
    const problems = await refreshAll(admin);
    await noticeFundProblem({ admin, rows: problems });
    return NextResponse.json({ ok: true, problems: problems.map((row) => row.symbol) });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
