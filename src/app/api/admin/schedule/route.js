import { revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import { isAdmin } from '@/lib/admin/access';
import { saveDefaultLowCashTime } from '@/lib/admin/appSettings';
import { APP_SETTINGS_TAG } from '@/lib/admin/cachedAppSettings';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';

/** The admin changes the default time of the low-cash warning. */
export async function PATCH(request) {
  const ctx = await getAuthenticatedContext();
  if (!isAdmin(ctx.user)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ error: 'Cannot save right now.' }, { status: 503 });
  }
  const body = await request.json().catch(() => ({}));
  try {
    const defaultLowCashTime = await saveDefaultLowCashTime(admin, body.defaultLowCashTime);
    revalidateTag(APP_SETTINGS_TAG, { expire: 0 });
    return NextResponse.json({ defaultLowCashTime });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}
