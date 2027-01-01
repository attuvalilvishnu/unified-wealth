import { NextResponse } from 'next/server';
import { isAdmin } from '@/lib/admin/access';
import { noticeFundAsk, noticeFundProblem } from '@/lib/admin/fundNotices';
import { addFund, getFundDetails, needsAdmin } from '@/lib/market/fundDetails';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/validation/rateLimit';

const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
const SYMBOL = /^[A-Z0-9][A-Z0-9.\-^=]{0,19}$/;
const cleanSymbol = (value) => {
  const symbol = String(value || '').trim().toUpperCase();
  return SYMBOL.test(symbol) ? symbol : null;
};

/** The fund's row status, and whether this member asked: `?symbol=EEQT.TO`. */
export async function GET(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !ctx.user) return unauthorized();
  const symbol = cleanSymbol(new URL(request.url).searchParams.get('symbol'));
  if (!symbol) return NextResponse.json({ error: 'Symbol is required.' }, { status: 400 });
  const admin = createAdminClient();
  const row = admin ? await getFundDetails(admin, symbol).catch(() => null) : null;
  return NextResponse.json({ status: row?.status || null, asked: Boolean(row?.asked_by?.includes(ctx.user.id)) });
}

/**
 * A fund page found missing details (by itself), or the member tapped Ask: the fund is added to
 * fund_details if new and tried at once with its company's reader. `{ symbol, asked, issuer }`,
 * `issuer` being Yahoo's name for the fund company, to pick the reader.
 */
export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !ctx.user) return unauthorized();
  const rl = checkRateLimit(`fund-details:${ctx.user.id}`, { limit: 10, windowMs: 60_000 });
  if (!rl.allowed) return NextResponse.json({ error: 'Please wait a moment.' }, { status: 429 });
  const body = await request.json().catch(() => ({}));
  const symbol = cleanSymbol(body?.symbol);
  if (!symbol) return NextResponse.json({ error: 'Symbol is required.' }, { status: 400 });
  const asked = body?.asked === true;
  const issuerName = typeof body?.issuer === 'string' ? body.issuer.slice(0, 80) : null;
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: 'Cannot save right now.' }, { status: 503 });
  try {
    const before = await getFundDetails(admin, symbol);
    const alreadyAsked = Boolean(before?.asked_by?.includes(ctx.user.id));
    const row = await addFund(admin, symbol, { askedBy: asked ? ctx.user.id : null, issuerName });
    // A new fund the readers couldn't fill: the admin hears of it once
    if (!before && needsAdmin(row)) await noticeFundProblem({ admin, rows: [row] });
    if (asked && !alreadyAsked && row.status !== 'ok' && !isAdmin(ctx.user)) {
      await noticeFundAsk({ admin, user: ctx.user, symbol });
    }
    return NextResponse.json({ status: row.status, asked: asked || alreadyAsked });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
