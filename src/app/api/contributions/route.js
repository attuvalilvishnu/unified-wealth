import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { mapContributionEntryRow } from '@/lib/portfolio/repository';
import {
  isCraFinalEntry,
  normalizeRegisteredType,
  replacedByReceipt,
} from '@/lib/portfolio/contributions';

const ALLOWED_MODES = new Set(['override', 'additive']);
// 'screenshot': read from a photo on the device (migration 0024)
const ALLOWED_SOURCES = new Set(['manual', 'csv', 'cra_pdf', 'cra_text', 'screenshot']);
// Read from the member's own documents, as opposed to typed in
const DOCUMENT_SOURCES = ['cra_pdf', 'cra_text', 'screenshot'];

async function fetchUserEntries(supabase, userId) {
  const { data, error } = await supabase
    .from('contribution_entries')
    .select('*')
    .eq('user_id', userId)
    .order('tax_year', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(500);

  if (error) {
    throw error;
  }
  return (data || []).map(mapContributionEntryRow);
}

export async function GET() {
  try {
    const { supabase, user } = await getAuthenticatedContext();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const entries = await fetchUserEntries(supabase, user.id);
    return NextResponse.json({ entries });
  } catch (err) {
    console.error('[api/contributions] GET error:', err);
    return NextResponse.json(
      { error: err?.message || 'Could not load contribution entries.' },
      { status: 500 },
    );
  }
}

export async function POST(request) {
  try {
    const { supabase, user } = await getAuthenticatedContext();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const rawEntries = Array.isArray(body?.entries) ? body.entries : [];

    if (rawEntries.length === 0) {
      return NextResponse.json(
        { error: 'Please include at least one contribution entry to save.' },
        { status: 400 },
      );
    }

    const validated = [];
    for (const item of rawEntries) {
      // RPP: an employer pension plan's contributions so far, kept beside the room (not in it)
      const accountType =
        String(item?.accountType || '')
          .trim()
          .toUpperCase() === 'RPP'
          ? 'RPP'
          : normalizeRegisteredType(item?.accountType);
      const taxYear = Number.parseInt(item?.taxYear, 10);
      const amount = Number(item?.amount || 0);
      const withdrawals = Number(item?.withdrawals || 0);
      const currency = String(item?.currency || 'CAD').toUpperCase() === 'USD' ? 'USD' : 'CAD';
      const mode = ALLOWED_MODES.has(item?.mode) ? item.mode : 'additive';
      const source = ALLOWED_SOURCES.has(item?.source) ? item.source : 'manual';
      const institution =
        String(item?.institution || '')
          .trim()
          .slice(0, 120) || null;
      const description =
        String(item?.description || '')
          .trim()
          .slice(0, 240) || null;

      if (!accountType) {
        return NextResponse.json(
          { error: `Invalid account type: ${item?.accountType || 'unknown'}` },
          { status: 400 },
        );
      }
      if (!Number.isFinite(taxYear) || taxYear < 1990 || taxYear > 2100) {
        return NextResponse.json({ error: `Invalid tax year: ${item?.taxYear}` }, { status: 400 });
      }
      if (
        !Number.isFinite(amount) ||
        amount < 0 ||
        !Number.isFinite(withdrawals) ||
        withdrawals < 0
      ) {
        return NextResponse.json(
          { error: 'Contribution and withdrawal amounts must be non-negative numbers.' },
          { status: 400 },
        );
      }

      validated.push({
        user_id: user.id,
        account_type: accountType,
        tax_year: taxYear,
        amount: Number(amount.toFixed(2)),
        withdrawals: Number(withdrawals.toFixed(2)),
        currency,
        mode,
        source,
        institution,
        description,
      });
    }

    // Deduplicate:
    // 1. Override rows replace any existing override for the same (user_id, account_type, tax_year).
    // 2. CRA/CSV document uploads replace any existing CRA/CSV rows for the same (user_id, account_type, tax_year)
    //    so re-uploading the same NOA/TFSA/CSV never creates duplicate additive rows.
    //    A saved CRA total is only replaced by another CRA total.
    // 3. Exact manual duplicates (same account_type, tax_year, mode, amount) replace the identical prior row.
    // 4. An RRSP receipt (or a screenshot of one) replaces only itself when uploaded again, so
    //    several receipts for one year (Mar–Dec, the first 60 days, a spousal one) all stay.
    //    A receipt PDF also replaces the unverified entries it proves (replacedByReceipt).
    const saved = await fetchUserEntries(supabase, user.id);
    const replaced = new Set();
    for (const row of validated) {
      if (row.account_type !== 'RRSP' || row.mode !== 'additive') continue;
      if (!DOCUMENT_SOURCES.includes(row.source)) continue;
      const receipt = {
        accountType: row.account_type,
        taxYear: row.tax_year,
        source: row.source,
        mode: row.mode,
        description: row.description,
      };
      for (const entry of saved) {
        const sameReceipt =
          entry.accountType === 'RRSP' &&
          entry.mode === 'additive' &&
          entry.source === row.source &&
          Number(entry.taxYear) === row.tax_year &&
          // Own and spousal receipts of one amount are two receipts: only the same kind is replaced
          (entry.description || null) === row.description &&
          (entry.institution || null) === row.institution &&
          Number(entry.amount) === row.amount;
        if (sameReceipt) replaced.add(entry.id);
      }
      for (const entry of replacedByReceipt(receipt, saved)) replaced.add(entry.id);
    }
    if (replaced.size > 0) {
      const { error: delReplacedError } = await supabase
        .from('contribution_entries')
        .delete()
        .eq('user_id', user.id)
        .in('id', [...replaced]);
      if (delReplacedError) throw delReplacedError;
    }

    const seenKeys = new Set();
    for (const row of validated) {
      // Done above, receipt by receipt
      if (
        row.account_type === 'RRSP' &&
        row.mode === 'additive' &&
        DOCUMENT_SOURCES.includes(row.source)
      ) {
        continue;
      }
      const key = `${row.account_type}::${row.tax_year}::${row.mode}::${row.source}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const isCraFinal = isCraFinalEntry(row);

      if (row.mode === 'override') {
        let deletion = supabase
          .from('contribution_entries')
          .delete()
          .eq('user_id', user.id)
          .eq('account_type', row.account_type)
          .eq('tax_year', row.tax_year)
          .eq('mode', 'override');
        if (!isCraFinal) deletion = deletion.in('source', ['manual', 'csv', 'screenshot']);
        const { error: delError } = await deletion;
        if (delError) throw delError;
      }

      if (row.source === 'screenshot') {
        // An RPP total so far (an override) was replaced above; nothing else to do
      } else if (row.source === 'cra_pdf' || row.source === 'cra_text' || row.source === 'csv') {
        let deletion = supabase
          .from('contribution_entries')
          .delete()
          .eq('user_id', user.id)
          .eq('account_type', row.account_type)
          .eq('tax_year', row.tax_year)
          .in('source', ['cra_pdf', 'cra_text', 'csv']);
        if (!isCraFinal) deletion = deletion.or('mode.eq.additive,source.eq.csv');
        const { error: delDocError } = await deletion;
        if (delDocError) throw delDocError;
      } else {
        const { error: delDupError } = await supabase
          .from('contribution_entries')
          .delete()
          .eq('user_id', user.id)
          .eq('account_type', row.account_type)
          .eq('tax_year', row.tax_year)
          .eq('mode', row.mode)
          .eq('amount', row.amount);
        if (delDupError) throw delDupError;
      }
    }

    let { error: insertError } = await supabase.from('contribution_entries').insert(validated);
    // Before migration 0024: a screenshot is kept as read text, the closest source there is
    if (insertError && /source_check/.test(String(insertError.message || ''))) {
      ({ error: insertError } = await supabase
        .from('contribution_entries')
        .insert(
          validated.map((row) =>
            row.source === 'screenshot' ? { ...row, source: 'cra_text' } : row,
          ),
        ));
    }
    if (insertError && /account_type_check/.test(String(insertError.message || ''))) {
      return NextResponse.json(
        {
          error:
            'RPP amounts cannot be saved yet: the database needs its update for them (migration 0024). The other rows were not saved either: try again once it is done, or remove the RPP rows.',
        },
        { status: 409 },
      );
    }
    if (insertError) {
      throw insertError;
    }

    const entries = await fetchUserEntries(supabase, user.id);
    return NextResponse.json({
      insertedCount: validated.length,
      entries,
    });
  } catch (err) {
    console.error('[api/contributions] POST error:', err);
    return NextResponse.json(
      { error: err?.message || 'Could not save contribution entries.' },
      { status: 500 },
    );
  }
}

export async function DELETE(request) {
  try {
    const { supabase, user } = await getAuthenticatedContext();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const url = new URL(request.url);
    let id = url.searchParams.get('id');
    if (!id) {
      try {
        const body = await request.json();
        id = body?.id;
      } catch {
        // Ignore empty body
      }
    }

    if (!id) {
      return NextResponse.json({ error: 'Missing entry id.' }, { status: 400 });
    }

    const { error: delError } = await supabase
      .from('contribution_entries')
      .delete()
      .eq('id', String(id))
      .eq('user_id', user.id);

    if (delError) {
      throw delError;
    }

    const entries = await fetchUserEntries(supabase, user.id);
    return NextResponse.json({ deletedId: String(id), entries });
  } catch (err) {
    console.error('[api/contributions] DELETE error:', err);
    return NextResponse.json(
      { error: err?.message || 'Could not delete contribution entry.' },
      { status: 500 },
    );
  }
}
