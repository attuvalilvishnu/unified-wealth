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

  return NextResponse.json({ profile: ctx.profile });
}

export async function PATCH(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const updates = {};
  if (typeof body.displayName === 'string') {
    updates.display_name = body.displayName.trim().slice(0, 80);
  }
  if (body.preferredCurrency === 'CAD' || body.preferredCurrency === 'USD') {
    updates.preferred_currency = body.preferredCurrency;
  }
  if (body.themePreference === 'dark' || body.themePreference === 'light') {
    updates.theme_preference = body.themePreference;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No valid fields provided' }, { status: 400 });
  }

  const { data, error } = await ctx.supabase
    .from('profiles')
    .update(updates)
    .eq('id', ctx.user.id)
    .select('id, email, display_name, preferred_currency, theme_preference')
    .single();

  if (error) {
    return NextResponse.json({ error: 'Failed to update profile' }, { status: 500 });
  }

  return NextResponse.json({ profile: data });
}
