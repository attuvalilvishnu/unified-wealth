import { NextResponse } from 'next/server';
import { isAdmin } from '@/lib/admin/access';
import { EDITABLE, addFund, listFundDetails, refreshAll, removeFund, saveManualValues } from '@/lib/market/fundDetails';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/validation/rateLimit';

// Every fund read one after another; a US fund's first SEC read fetches its prospectus
export const maxDuration = 300;

const SYMBOL = /^[A-Z0-9][A-Z0-9.\-^=]{0,19}$/;

/** The admin only, within the rate limit: the admin client, or the answer to send instead. */
async function adminOnly() {
  const ctx = await getAuthenticatedContext();
  if (!isAdmin(ctx.user)) return { res: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  const rl = checkRateLimit(`admin-fund-details:${ctx.user.id}`, { limit: 10, windowMs: 60_000 });
  if (!rl.allowed) return { res: NextResponse.json({ error: 'Please wait a moment.' }, { status: 429 }) };
  const admin = createAdminClient();
  if (!admin) return { res: NextResponse.json({ error: 'Cannot save right now.' }, { status: 503 }) };
  return { admin, userId: ctx.user.id };
}

/**
 * The admin's fund details actions: `{ symbol, issuer }` adds the fund (from the search) or reads
 * it again now; `{ all: true }` reads every auto-read fund now. Answers with the whole list.
 */
export async function POST(request) {
  const { admin, res } = await adminOnly();
  if (res) return res;
  const body = await request.json().catch(() => ({}));
  try {
    if (body?.all === true) {
      await refreshAll(admin, { autoOnly: true });
    } else {
      const symbol = String(body?.symbol || '').trim().toUpperCase();
      if (!SYMBOL.test(symbol)) return NextResponse.json({ error: 'Symbol is required.' }, { status: 400 });
      const issuerName = typeof body?.issuer === 'string' ? body.issuer.slice(0, 80) : null;
      await addFund(admin, symbol, { issuerName, force: true });
    }
    return NextResponse.json({ rows: await listFundDetails(admin) });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/** The admin deletes a fund from the table: `{ symbol }`. Answers with the whole list. */
export async function DELETE(request) {
  const { admin, res } = await adminOnly();
  if (res) return res;
  const body = await request.json().catch(() => ({}));
  const symbol = String(body?.symbol || '').trim().toUpperCase();
  if (!SYMBOL.test(symbol)) return NextResponse.json({ error: 'Symbol is required.' }, { status: 400 });
  try {
    await removeFund(admin, symbol);
    return NextResponse.json({ rows: await listFundDetails(admin) });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/**
 * The admin's checked values for a fund: `{ symbol, values }`, values being some of EDITABLE (an
 * empty one clears it). Kept with the day they were checked.
 */
export async function PATCH(request) {
  const { admin, userId, res } = await adminOnly();
  if (res) return res;
  const body = await request.json().catch(() => ({}));
  const symbol = String(body?.symbol || '').trim().toUpperCase();
  if (!SYMBOL.test(symbol)) return NextResponse.json({ error: 'Symbol is required.' }, { status: 400 });
  const values = Object.fromEntries(Object.entries(body?.values || {}).filter(([key]) => EDITABLE.includes(key)));
  if (Object.keys(values).length === 0) return NextResponse.json({ error: 'Nothing to save.' }, { status: 400 });
  try {
    await saveManualValues(admin, symbol, values, { by: userId });
    return NextResponse.json({ rows: await listFundDetails(admin) });
  } catch (err) {
    // The checks' plain messages go back to the admin as they are
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
