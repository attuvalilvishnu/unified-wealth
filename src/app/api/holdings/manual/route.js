import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { recordPortfolioSnapshot } from '@/lib/portfolio/snapshots';
import { checkRateLimit } from '@/lib/validation/rateLimit';

const VALID_ASSET_TYPES = new Set([
  'Equity',
  'ETF',
  'Bond',
  'Cash',
  'Crypto',
  'Real Estate',
  'Other',
]);

export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rl = checkRateLimit(`manual-holdings:${ctx.user.id}`, { limit: 30, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  const { data, error } = await ctx.supabase
    .from('manual_holdings')
    .select('*')
    .eq('user_id', ctx.user.id)
    .order('created_at', { ascending: false });

  if (error) {
    return NextResponse.json({ error: 'Failed to fetch manual holdings.' }, { status: 500 });
  }

  return NextResponse.json({ holdings: data || [] });
}

export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rl = checkRateLimit(`manual-holdings:${ctx.user.id}`, { limit: 30, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const ticker = typeof body.ticker === 'string' ? body.ticker.trim().toUpperCase() : '';
  const quantity = Number(body.quantity);
  const currency = body.currency === 'USD' ? 'USD' : body.currency === 'CAD' ? 'CAD' : null;
  const assetType = VALID_ASSET_TYPES.has(body.assetType) ? body.assetType : 'Other';

  if (!ticker || ticker.length > 24) {
    return NextResponse.json({ error: 'Valid ticker symbol is required.' }, { status: 400 });
  }
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return NextResponse.json({ error: 'Quantity must be greater than 0.' }, { status: 400 });
  }
  if (!currency) {
    return NextResponse.json({ error: 'Currency must be CAD or USD.' }, { status: 400 });
  }

  const averageCost =
    body.averageCost !== null && body.averageCost !== undefined && body.averageCost !== ''
      ? Number(body.averageCost)
      : null;
  const currentPrice =
    body.currentPrice !== null && body.currentPrice !== undefined && body.currentPrice !== ''
      ? Number(body.currentPrice)
      : null;

  if (averageCost !== null && (!Number.isFinite(averageCost) || averageCost < 0)) {
    return NextResponse.json({ error: 'Invalid average cost.' }, { status: 400 });
  }
  if (currentPrice !== null && (!Number.isFinite(currentPrice) || currentPrice < 0)) {
    return NextResponse.json({ error: 'Invalid current price.' }, { status: 400 });
  }

  const { data, error } = await ctx.supabase
    .from('manual_holdings')
    .insert({
      user_id: ctx.user.id,
      brokerage: (body.brokerage || 'Manual').trim().slice(0, 60),
      account_name: (body.accountName || 'Manual Account').trim().slice(0, 80),
      account_type: (body.accountType || 'Investment').trim().slice(0, 40),
      ticker,
      security_name: (body.securityName || ticker).trim().slice(0, 120),
      asset_type: assetType,
      quantity,
      average_cost: averageCost,
      current_price: currentPrice,
      currency,
    })
    .select('*')
    .single();

  if (error) {
    return NextResponse.json({ error: 'Failed to save manual holding.' }, { status: 500 });
  }

  await recordPortfolioSnapshot({
    supabase: ctx.supabase,
    userId: ctx.user.id,
    snapshotSource: 'manual_holding',
  });

  return NextResponse.json({ holding: data }, { status: 201 });
}

export async function DELETE(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const rl = checkRateLimit(`manual-holdings:${ctx.user.id}`, { limit: 30, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
    );
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'Holding id is required.' }, { status: 400 });
  }

  const { error } = await ctx.supabase
    .from('manual_holdings')
    .delete()
    .eq('id', id)
    .eq('user_id', ctx.user.id);

  if (error) {
    return NextResponse.json({ error: 'Failed to delete manual holding.' }, { status: 500 });
  }

  await recordPortfolioSnapshot({
    supabase: ctx.supabase,
    userId: ctx.user.id,
    snapshotSource: 'manual_holding_delete',
  });

  return NextResponse.json({ ok: true });
}
