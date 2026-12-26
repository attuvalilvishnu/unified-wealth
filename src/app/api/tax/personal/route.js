import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { readUserSetting, saveUserSetting } from '@/lib/supabase/userSettings';
import { cleanPersonal } from '@/lib/tax/t1Personal';

/**
 * The T1's Step 1 details, one set per tax year, read only when the form opens: never part of a
 * page. The SIN is kept only when the member asks for it.
 */

const yearOf = (value) => (/^20\d{2}$/.test(String(value)) ? String(value) : null);

async function signedIn() {
  const ctx = await getAuthenticatedContext();
  return ctx?.configured && ctx.user && ctx.supabase ? ctx : null;
}

const noStore = { headers: { 'Cache-Control': 'no-store' } };

export async function GET(request) {
  const ctx = await signedIn();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const year = yearOf(new URL(request.url).searchParams.get('year'));
  if (!year) return NextResponse.json({ error: 'Say which year.' }, { status: 400 });
  const saved = (await readUserSetting(ctx, 'tax_personal')) || {};
  // The latest earlier year with details, so a new year can start from them
  const earlier = Object.keys(saved)
    .filter((key) => yearOf(key) && key < year && Object.keys(cleanPersonal(saved[key])).length > 0)
    .sort()
    .at(-1);
  return NextResponse.json(
    {
      details: cleanPersonal(saved[year]),
      previous: earlier ? { year: Number(earlier), details: cleanPersonal(saved[earlier]) } : null,
    },
    noStore
  );
}

/** Saves the year's details: `{ year, details, saveSin }`. Without saveSin, a saved SIN is taken out. */
export async function PUT(request) {
  const ctx = await signedIn();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  let body = {};
  try {
    body = (await request.json()) || {};
  } catch {
    body = {};
  }
  const year = yearOf(body.year);
  if (!year) return NextResponse.json({ error: 'Say which year.' }, { status: 400 });
  const details = cleanPersonal(body.details);
  // The SINs, the member's and the spouse's, only with the member's OK.
  if (body.saveSin !== true) {
    delete details.sin;
    delete details.spouseSin;
  }
  const saved = (await readUserSetting(ctx, 'tax_personal')) || {};
  const next = { ...saved, [year]: details };
  if (Object.keys(details).length === 0) delete next[year];
  const { error } = await saveUserSetting(ctx, 'tax_personal', next);
  if (error) return NextResponse.json({ error: 'Could not save your details.' }, { status: 500 });
  return NextResponse.json({ details }, noStore);
}

/** Forgets the year's details. */
export async function DELETE(request) {
  const ctx = await signedIn();
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const year = yearOf(new URL(request.url).searchParams.get('year'));
  if (!year) return NextResponse.json({ error: 'Say which year.' }, { status: 400 });
  const saved = { ...((await readUserSetting(ctx, 'tax_personal')) || {}) };
  delete saved[year];
  const { error } = await saveUserSetting(ctx, 'tax_personal', saved);
  if (error) return NextResponse.json({ error: 'Could not remove your details.' }, { status: 500 });
  return NextResponse.json({ details: {} }, noStore);
}
