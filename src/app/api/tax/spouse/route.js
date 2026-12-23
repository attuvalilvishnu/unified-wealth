import { NextResponse } from 'next/server';
import { sendPushToUser } from '@/lib/push/sendPush';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { acceptLink, askToLink, describeLink, endLink, linkOf, spouseData } from '@/lib/tax/spouseLink';
import { checkRateLimit } from '@/lib/validation/rateLimit';

/**
 * Filing together with a spouse or common-law partner.
 * GET: the link and, once accepted, the spouse's saved tax numbers.
 * POST { spouseId }: ask them (accepts instead when they asked first).
 * PATCH { action: 'accept' }: accept the ask waiting.  DELETE: decline, withdraw or unlink.
 */

const noStore = { headers: { 'Cache-Control': 'no-store' } };

async function context() {
  const ctx = await getAuthenticatedContext();
  if (!ctx?.configured) return { response: NextResponse.json({ link: null, available: false }, noStore) };
  if (!ctx.user) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const admin = createAdminClient();
  if (!admin) return { response: NextResponse.json({ link: null, available: false }, noStore) };
  return { ctx, admin };
}

async function reply(admin, userId, link) {
  const seen = describeLink(link, userId);
  const spouse = link ? await spouseData(admin, link, userId) : null;
  return NextResponse.json({ available: true, link: seen, spouse }, noStore);
}

const fail = (message, status = 400) => NextResponse.json({ error: message }, { status });

export async function GET() {
  const { ctx, admin, response } = await context();
  if (response) return response;
  try {
    return await reply(admin, ctx.user.id, await linkOf(admin, ctx.user.id));
  } catch {
    // Before migration 0021 the table is not there: linking is just not offered yet.
    return NextResponse.json({ link: null, available: false }, noStore);
  }
}

export async function POST(request) {
  const { ctx, admin, response } = await context();
  if (response) return response;
  if (!checkRateLimit(`spouse-link:${ctx.user.id}`, { limit: 10, windowMs: 60_000 }).allowed) {
    return fail('Too many tries. Wait a minute.', 429);
  }
  const body = await request.json().catch(() => ({}));
  try {
    const result = await askToLink(admin, ctx.user.id, body?.spouseId);
    if (result.error) return fail(result.error, 409);
    const name = (await admin.from('profiles').select('display_name').eq('id', ctx.user.id).maybeSingle()).data
      ?.display_name;
    const seen = describeLink(result.link, ctx.user.id);
    await sendPushToUser({
      userId: seen.spouseId,
      title: result.accepted ? `${name || 'Your spouse'} accepted` : `${name || 'Someone'} wants to file taxes together`,
      body: result.accepted
        ? 'You are linked as spouses. Your tax pages now use each other’s numbers.'
        : 'Accept in Community or on the Tax page to link your returns.',
      url: result.accepted ? '/tax' : `/community?chat=${ctx.user.id}`,
    }).catch(() => null);
    return await reply(admin, ctx.user.id, result.link);
  } catch {
    return fail('Linking is not set up yet.', 503);
  }
}

export async function PATCH(request) {
  const { ctx, admin, response } = await context();
  if (response) return response;
  const body = await request.json().catch(() => ({}));
  if (body?.action !== 'accept') return fail('Unknown action.');
  try {
    const result = await acceptLink(admin, ctx.user.id);
    if (result.error) return fail(result.error, 409);
    await sendPushToUser({
      userId: result.link.inviter_id,
      title: 'Your spouse accepted',
      body: 'You are linked as spouses. Your tax pages now use each other’s numbers.',
      url: '/tax',
    }).catch(() => null);
    return await reply(admin, ctx.user.id, result.link);
  } catch {
    return fail('Linking is not set up yet.', 503);
  }
}

export async function DELETE() {
  const { ctx, admin, response } = await context();
  if (response) return response;
  try {
    const result = await endLink(admin, ctx.user.id);
    if (result.error) return fail(result.error, 409);
    return NextResponse.json({ available: true, link: null, spouse: null }, noStore);
  } catch {
    return fail('Linking is not set up yet.', 503);
  }
}
