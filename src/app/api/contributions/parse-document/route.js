import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { parseCraDocumentText } from '@/lib/portfolio/craParser';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function groupPdfItemsIntoLines(pagesItems) {
  const pageTexts = [];
  for (const pageItems of pagesItems || []) {
    const rows = [];
    const sorted = [...(pageItems || [])].sort((a, b) => {
      if (Math.abs(b.y - a.y) > 3) return b.y - a.y;
      return a.x - b.x;
    });

    let currentY = null;
    let currentLine = [];

    for (const item of sorted) {
      const token = String(item?.str || '').trim();
      if (!token) continue;
      if (currentY === null || Math.abs(item.y - currentY) <= 3.5) {
        currentLine.push({ x: item.x, str: token });
        if (currentY === null) currentY = item.y;
      } else {
        currentLine.sort((a, b) => a.x - b.x);
        rows.push(currentLine.map((c) => c.str).join(' '));
        currentY = item.y;
        currentLine = [{ x: item.x, str: token }];
      }
    }
    if (currentLine.length > 0) {
      currentLine.sort((a, b) => a.x - b.x);
      rows.push(currentLine.map((c) => c.str).join(' '));
    }
    pageTexts.push(rows.join('\n'));
  }
  return pageTexts.join('\n\n');
}

export async function POST(request) {
  try {
    const { user } = await getAuthenticatedContext();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const contentType = request.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');
      if (!file || typeof file === 'string') {
        return NextResponse.json({ error: 'Missing uploaded file.' }, { status: 400 });
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: 'File exceeds the 5 MB upload limit.' },
          { status: 400 }
        );
      }

      const fileName = String(file.name || 'document.pdf');
      const lowerName = fileName.toLowerCase();
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);

      if (lowerName.endsWith('.txt')) {
        const plainText = new TextDecoder('utf-8').decode(bytes);
        const parsed = parseCraDocumentText(plainText, {
          fileName,
          sourceKind: 'cra_text',
        });
        return NextResponse.json({ ...parsed, pageCount: 1 });
      }

      const isPdfMagic =
        bytes.length >= 5 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46 &&
        bytes[4] === 0x2d;

      if (!lowerName.endsWith('.pdf') && !isPdfMagic) {
        return NextResponse.json(
          { error: 'Unsupported file type. Please upload a .pdf or .txt CRA document.' },
          { status: 400 }
        );
      }

      const { extractText, extractTextItems } = await import('unpdf');
      let extractedText = '';
      let pageCount = 1;

      try {
        const itemResult = await extractTextItems(bytes);
        pageCount = itemResult?.totalPages || itemResult?.items?.length || 1;
        extractedText = groupPdfItemsIntoLines(itemResult?.items || []);
      } catch {
        // Fallback to plain extractText if coordinate grouping throws
      }

      if (!extractedText.trim()) {
        const textResult = await extractText(bytes, { mergePages: false });
        pageCount = textResult?.totalPages || 1;
        extractedText = Array.isArray(textResult?.text)
          ? textResult.text.join('\n')
          : String(textResult?.text || '');
      }

      if (!extractedText.trim()) {
        return NextResponse.json(
          {
            error:
              'This PDF appears to be a scanned image without selectable text. Please download the original digital PDF from CRA My Account or paste the text into the Paste CRA Text tab.',
          },
          { status: 422 }
        );
      }

      const parsed = parseCraDocumentText(extractedText, {
        fileName,
        sourceKind: 'cra_pdf',
      });

      return NextResponse.json({
        ...parsed,
        pageCount,
      });
    }

    const body = await request.json();
    const text = String(body?.text || '');
    const fileName = String(body?.fileName || '');
    if (!text.trim()) {
      return NextResponse.json({ error: 'Missing CRA document text.' }, { status: 400 });
    }

    const parsed = parseCraDocumentText(text, {
      fileName,
      sourceKind: 'cra_text',
    });

    return NextResponse.json({
      ...parsed,
      pageCount: 1,
    });
  } catch (err) {
    console.error('[api/contributions/parse-document] POST error:', err);
    return NextResponse.json(
      { error: err?.message || 'Could not parse CRA document.' },
      { status: 500 }
    );
  }
}
