import { NextResponse } from 'next/server';
import { groupPdfItemsIntoLines } from '@/lib/pdf/lines';
import { parseLoanText } from '@/lib/portfolio/liabilities';
import { getAuthenticatedContext } from '@/lib/supabase/server';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/**
 * A lender's PDF statement read for a loan's figures. Only the figures read are sent back; the
 * file is not kept.
 */
export async function POST(request) {
  const { user } = await getAuthenticatedContext();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  let file;
  try {
    file = (await request.formData()).get('file');
  } catch {
    return NextResponse.json({ error: 'Missing uploaded file.' }, { status: 400 });
  }
  if (!file || typeof file === 'string') {
    return NextResponse.json({ error: 'Missing uploaded file.' }, { status: 400 });
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: 'File exceeds the 5 MB upload limit.' }, { status: 400 });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isPdf = bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-';
  if (!isPdf) {
    return NextResponse.json({ error: 'Upload a PDF statement.' }, { status: 400 });
  }
  let text = '';
  try {
    const { extractTextItems } = await import('unpdf');
    const result = await extractTextItems(bytes);
    text = groupPdfItemsIntoLines(result?.items || []);
  } catch {
    text = '';
  }
  if (!String(text).trim()) {
    return NextResponse.json(
      { error: 'No text could be read from this PDF. Try a screenshot instead.' },
      { status: 422 },
    );
  }
  return NextResponse.json({ loan: parseLoanText(text) });
}
