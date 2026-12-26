import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { readUserSetting, saveUserSetting } from '@/lib/supabase/userSettings';
import { GRANT_KINDS } from '@/lib/portfolio/respGrant';

/**
 * Each RESP account's beneficiary, for the grant left in the year: `{ [accountId]: { birthYear,
 * priorGrants, grantKinds } }`. Only the year of birth is kept, never a name or a full date.
 * grantKinds: what each grant payment is, where the user changed it (`{ [transactionId]: 'CLB' }`).
 */

const KEY = 'resp_beneficiaries';
const noStore = { headers: { 'Cache-Control': 'no-store' } };

async function signedIn() {
  const ctx = await getAuthenticatedContext();
  return ctx?.configured && ctx.user && ctx.supabase ? ctx : null;
}

function clean(input) {
  const thisYear = new Date().getFullYear();
  const birthYear = Number(input?.birthYear);
  const priorGrants = Math.max(0, Math.min(7200, Number(input?.priorGrants) || 0));
  if (!Number.isInteger(birthYear) || birthYear < 1990 || birthYear > thisYear) return null;
  const grantKinds = Object.fromEntries(
    Object.entries(input?.grantKinds && typeof input.grantKinds === 'object' ? input.grantKinds : {})
      .filter(([id, kind]) => id && id.length <= 200 && Object.hasOwn(GRANT_KINDS, kind))
      .slice(0, 1000)
  );
  return {
    birthYear,
    ...(priorGrants > 0 ? { priorGrants: Math.round(priorGrants * 100) / 100 } : {}),
    ...(Object.keys(grantKinds).length ? { grantKinds } : {}),
  };
}

export async function GET() {
  const ctx = await signedIn();
  if (!ctx) return NextResponse.json({ beneficiaries: {} }, noStore);
  const saved = (await readUserSetting(ctx, KEY)) || {};
  return NextResponse.json({ beneficiaries: saved }, noStore);
}

/** `{ accountId, beneficiary }`: a beneficiary of null forgets the account's. */
export async function PUT(request) {
  const ctx = await signedIn();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  let body = {};
  try {
    body = (await request.json()) || {};
  } catch {
    body = {};
  }
  const accountId = String(body.accountId || '').slice(0, 200);
  if (!accountId) return NextResponse.json({ error: 'Say which account.' }, { status: 400 });
  const beneficiary = body.beneficiary === null ? null : clean(body.beneficiary);
  if (body.beneficiary !== null && !beneficiary) {
    return NextResponse.json({ error: 'Choose a year of birth.' }, { status: 400 });
  }
  const saved = { ...((await readUserSetting(ctx, KEY)) || {}) };
  if (beneficiary) saved[accountId] = beneficiary;
  else delete saved[accountId];
  const { error } = await saveUserSetting(ctx, KEY, saved);
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 });
  return NextResponse.json({ beneficiaries: saved }, noStore);
}
