import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/validation/rateLimit';
import { PAYMENT_FREQUENCIES, mapLiabilityRow } from '@/lib/portfolio/liabilities';

const fail = (error, status) => NextResponse.json({ error }, { status });
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const money = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100_000_000 ? Math.round(n * 100) / 100 : null;
};

/** A payoff target sent by the page, kept to the fields it has; null clears it, undefined is bad. */
function cleanTarget(target) {
  if (target === null) return null;
  if (!target || typeof target !== 'object') return undefined;
  const years = Array.isArray(target.years) ? target.years.slice(0, 60) : null;
  if (
    !DATE.test(String(target.date || '')) ||
    !DATE.test(String(target.setOn || '')) ||
    !DATE.test(String(target.firstPayment || '')) ||
    !years
  ) {
    return undefined;
  }
  const clean = {
    date: target.date,
    setOn: target.setOn,
    mode: ['lump', 'both', 'yearly', 'paycheque'].includes(target.mode) ? target.mode : 'each',
    payday: DATE.test(String(target.payday || '')) ? target.payday : null,
    lumps: (Array.isArray(target.lumps) ? target.lumps.slice(0, 100) : [])
      .filter((l) => DATE.test(String(l?.date || '')) && money(l?.amount) > 0)
      .map((l) => ({ date: l.date, amount: money(l.amount) })),
    extraEach: money(target.extraEach) ?? 0,
    lumpNow: money(target.lumpNow) ?? 0,
    startBalance: money(target.startBalance),
    firstPayment: target.firstPayment,
    payment: money(target.payment),
    interestRate: Math.min(100, money(target.interestRate) ?? 0),
    paymentFrequency: PAYMENT_FREQUENCIES.some((f) => f.value === target.paymentFrequency)
      ? target.paymentFrequency
      : 'monthly',
    years: [],
  };
  if (clean.startBalance === null || clean.payment === null) return undefined;
  for (const y of years) {
    const year = Number(y?.year);
    if (!Number.isInteger(year) || year < 1900 || year > 3100) return undefined;
    clean.years.push({ year, extra: money(y.extra) ?? 0, endBalance: money(y.endBalance) ?? 0 });
  }
  return clean;
}

/** The figures of a loan sent by the page, checked; `partial` leaves out what was not sent. */
function cleanLoan(body, { partial = false } = {}) {
  const out = {};
  const has = (key) => Object.prototype.hasOwnProperty.call(body || {}, key);
  const text = (v, max) => {
    const s = String(v ?? '')
      .replace(/[\u0000-\u001f]/g, '')
      .trim()
      .slice(0, max);
    return s || null;
  };
  const amount = (v) => (v === null || v === '' || v === undefined ? null : Number(v));
  if (!partial || has('name')) out.name = text(body.name, 80) || 'Car loan';
  if (has('lender')) out.lender = text(body.lender, 80);
  if (!partial || has('balance')) {
    out.balance = amount(body.balance);
    if (!(out.balance >= 0) || out.balance > 100_000_000)
      return { error: 'A balance is required.' };
  }
  for (const [key, column, max] of [
    ['originalAmount', 'original_amount', 100_000_000],
    ['interestRate', 'interest_rate', 100],
    ['payment', 'payment', 10_000_000],
  ]) {
    if (!has(key)) continue;
    const value = amount(body[key]);
    if (value !== null && !(value >= 0 && value <= max)) return { error: `Check the ${key}.` };
    out[column] = value;
  }
  if (has('paymentFrequency')) {
    if (!PAYMENT_FREQUENCIES.some((f) => f.value === body.paymentFrequency)) {
      return { error: 'Check how often you pay.' };
    }
    out.payment_frequency = body.paymentFrequency;
  }
  for (const [key, column] of [
    ['startDate', 'start_date'],
    ['endDate', 'end_date'],
    ['nextPaymentDate', 'next_payment_date'],
    ['asOf', 'as_of'],
  ]) {
    if (!has(key)) continue;
    if (body[key] && !DATE.test(String(body[key]))) return { error: `Check the ${key}.` };
    out[column] = body[key] || null;
  }
  if (!out.as_of && !partial) out.as_of = new Date().toISOString().slice(0, 10);
  if (has('termMonths')) {
    const months =
      body.termMonths === null || body.termMonths === '' ? null : Number(body.termMonths);
    if (months !== null && !(Number.isInteger(months) && months > 0 && months <= 600)) {
      return { error: 'Check the term.' };
    }
    out.term_months = months;
  }
  if (has('target')) {
    const target = cleanTarget(body.target);
    if (target === undefined) return { error: 'Check the target.' };
    out.target = target;
  }
  if (has('extraPayments')) {
    const list = Array.isArray(body.extraPayments) ? body.extraPayments : null;
    if (!list || list.length > 1000) return { error: 'Check the extra payments.' };
    const payments = [];
    for (const p of list) {
      const amountPaid = Number(p?.amount);
      if (!(amountPaid > 0 && amountPaid <= 100_000_000) || !DATE.test(String(p?.paidOn || ''))) {
        return { error: 'Check the extra payments.' };
      }
      payments.push({ amount: Math.round(amountPaid * 100) / 100, paidOn: p.paidOn });
    }
    out.extra_payments = payments;
  }
  if (has('source')) {
    out.source = ['manual', 'statement', 'screenshot'].includes(body.source)
      ? body.source
      : 'manual';
  }
  return { loan: out };
}

async function context(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) return { response: fail('Supabase is not configured.', 503) };
  if (!ctx.user) return { response: fail('Unauthorized', 401) };
  if (request.method !== 'GET') {
    const rl = checkRateLimit(`liabilities:${ctx.user.id}`, { limit: 30, windowMs: 60_000 });
    if (!rl.allowed) return { response: fail('Too many requests. Please wait a moment.', 429) };
  }
  return { ctx };
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/** The user's loans. */
export async function GET(request) {
  const { ctx, response } = await context(request);
  if (response) return response;
  const { data, error } = await ctx.supabase
    .from('liabilities')
    .select('*')
    .eq('user_id', ctx.user.id)
    .order('created_at', { ascending: true });
  if (error) return fail('Could not load your loans.', 500);
  return NextResponse.json({ liabilities: (data || []).map(mapLiabilityRow) });
}

/** A new loan. */
export async function POST(request) {
  const { ctx, response } = await context(request);
  if (response) return response;
  const body = await readBody(request);
  if (!body) return fail('Invalid JSON payload.', 400);
  const { loan, error } = cleanLoan(body);
  if (error) return fail(error, 400);
  const { data, error: insertError } = await ctx.supabase
    .from('liabilities')
    .insert({ ...loan, user_id: ctx.user.id, kind: 'car_loan' })
    .select('*')
    .single();
  if (insertError) return fail('Could not save the loan.', 500);
  revalidatePath('/', 'layout');
  return NextResponse.json({ liability: mapLiabilityRow(data) }, { status: 201 });
}

/** A loan changed: new figures, or a payment taken off (sent as its new balance and day). */
export async function PATCH(request) {
  const { ctx, response } = await context(request);
  if (response) return response;
  const body = await readBody(request);
  if (!body?.id) return fail('Which loan?', 400);
  const { loan, error } = cleanLoan(body, { partial: true });
  if (error) return fail(error, 400);
  const { data, error: updateError } = await ctx.supabase
    .from('liabilities')
    .update({ ...loan, updated_at: new Date().toISOString() })
    .eq('user_id', ctx.user.id)
    .eq('id', String(body.id))
    .select('*')
    .single();
  if (updateError) return fail('Could not update the loan.', 500);
  revalidatePath('/', 'layout');
  return NextResponse.json({ liability: mapLiabilityRow(data) });
}

/** A loan removed. */
export async function DELETE(request) {
  const { ctx, response } = await context(request);
  if (response) return response;
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return fail('Which loan?', 400);
  const { error } = await ctx.supabase
    .from('liabilities')
    .delete()
    .eq('user_id', ctx.user.id)
    .eq('id', id);
  if (error) return fail('Could not remove the loan.', 500);
  revalidatePath('/', 'layout');
  return NextResponse.json({ ok: true });
}
