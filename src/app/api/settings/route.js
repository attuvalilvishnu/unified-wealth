import { NextResponse } from 'next/server';
import { loadSettingsData } from '@/lib/portfolio/settingsData';
import { getAuthenticatedContext } from '@/lib/supabase/server';

/** What the Settings window shows beside the preferences: brokerages and imports. */
export async function GET() {
  const ctx = await getAuthenticatedContext();
  if (ctx.configured && !ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json(await loadSettingsData(ctx));
  } catch {
    return NextResponse.json({ error: 'Could not load your settings.' }, { status: 500 });
  }
}
