import { NextResponse } from 'next/server';
import { sendPushToUser } from '@/lib/push/sendPush';
import { getAuthenticatedContext } from '@/lib/supabase/server';

export async function POST() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) {
    return NextResponse.json({ error: 'Database not configured.' }, { status: 503 });
  }
  if (!ctx.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const result = await sendPushToUser({
    userId: ctx.user.id,
    title: 'UnifiedWealth',
    body: 'Push notifications are active on this device!',
    url: '/community',
  });

  return NextResponse.json(result);
}
