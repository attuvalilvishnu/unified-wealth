import { NextResponse } from 'next/server';
import { parseStatementText, statementToCsv } from '@/lib/csv/statement';
import { isPdf, readPdfLines } from '@/lib/pdf/lines';
import { savedPlanStatements } from '@/lib/portfolio/planAccounts';
import { parsePlanStatement } from '@/lib/portfolio/planStatement';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/validation/rateLimit';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const fail = (error, status) => NextResponse.json({ error }, { status });

/** Turns a PDF statement into rows for the import preview. Saves nothing. */
export async function POST(request) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured) return fail('Supabase is not configured.', 503);
  if (!ctx.user) return fail('Unauthorized', 401);
  const rl = checkRateLimit(`csv-statement:${ctx.user.id}`, { limit: 20, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many files. Please wait a moment.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    );
  }

  const file = (await request.formData().catch(() => null))?.get('file');
  if (!file || typeof file === 'string') return fail('Missing uploaded file.', 400);
  if (file.size > MAX_UPLOAD_BYTES) return fail('The file is larger than 5 MB.', 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isPdf(bytes)) return fail('This is not a PDF file.', 400);

  let text;
  try {
    text = await readPdfLines(bytes);
  } catch {
    return fail('This PDF could not be opened. It may be damaged or have a password.', 422);
  }
  if (!text.trim()) {
    return fail('This PDF is a scan without text. Download the original from your brokerage.', 422);
  }

  // A group plan's statement (Manulife): what its account holds on the last day, not activity
  const planStatement = parsePlanStatement(text);
  if (planStatement) {
    // What its accounts hold now, so a statement already saved is not offered again
    const { data: rows } = await ctx.supabase
      .from('manual_holdings')
      .select('ticker, security_name, quantity, current_price, notes')
      .eq('user_id', ctx.user.id)
      .eq('brokerage', planStatement.brokerage)
      .like('ticker', 'GROUP-%');
    return NextResponse.json({ planStatement, saved: savedPlanStatements(rows || []) });
  }

  const statement = parseStatementText(text);
  if (!statement) {
    return fail(
      'No activity found. This reads Wealthsimple and Questrade account statements, Questrade trade confirmations and Manulife group plan statements. For anything else, use a CSV file.',
      422,
    );
  }
  return NextResponse.json({
    brokerage: statement.brokerage,
    accountType: statement.accountType,
    csvText: statementToCsv(statement.rows),
  });
}
