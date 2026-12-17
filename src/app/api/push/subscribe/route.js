import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ hasSubscription: false });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { count, error } = await ctx.supabase
    .from('push_subscriptions')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', ctx.user.id);

  if (error) {
    return NextResponse.json({ hasSubscription: false });
  }

  return NextResponse.json({ hasSubscription: Boolean(count && count > 0) });
}

export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Database not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const endpoint = String(body?.endpoint || '').trim();
  const p256dh = String(body?.keys?.p256dh || '').trim();
  const auth = String(body?.keys?.auth || '').trim();

  if (!endpoint || !p256dh || !auth) {
    return NextResponse.json({ error: 'Invalid push subscription.' }, { status: 400 });
  }

  const { error } = await ctx.supabase
    .from('push_subscriptions')
    .upsert(
      {
        user_id: ctx.user.id,
        endpoint,
        p256dh,
        auth,
      },
      { onConflict: 'user_id,endpoint' }
    );

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const endpoint = String(body?.endpoint || '').trim();
  if (endpoint) {
    await ctx.supabase
      .from('push_subscriptions')
      .delete()
      .eq('user_id', ctx.user.id)
      .eq('endpoint', endpoint);
  } else {
    await ctx.supabase
      .from('push_subscriptions')
      .delete()
      .eq('user_id', ctx.user.id);
  }

  return NextResponse.json({ ok: true });
}
