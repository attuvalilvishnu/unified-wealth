import { NextResponse } from 'next/server';
import { getAuthenticatedContext } from '@/lib/supabase/server';
import { parseTaxDocumentText } from '@/lib/tax/t4Parser';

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
    const { user, configured } = await getAuthenticatedContext();
    if (configured && !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const contentType = request.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const file = formData.get('file');
      if (!file || typeof file === 'string') {
        return NextResponse.json({ error: 'Missing uploaded T4 file.' }, { status: 400 });
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: 'File exceeds the 5 MB upload limit.' },
          { status: 400 }
        );
      }

      const fileName = String(file.name || 't4-slip.pdf');
      const lowerName = fileName.toLowerCase();
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);

      if (lowerName.endsWith('.txt')) {
        const plainText = new TextDecoder('utf-8').decode(bytes);
        return NextResponse.json({ ...parseTaxDocumentText(plainText), fileName });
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
          { error: 'Unsupported file type. Please upload a .pdf or .txt T4 slip.' },
          { status: 400 }
        );
      }

      const { extractText, extractTextItems } = await import('unpdf');
      let extractedText = '';

      try {
        const itemResult = await extractTextItems(bytes);
        extractedText = groupPdfItemsIntoLines(itemResult?.items || []);
      } catch {
        // Fallback to plain extractText
      }

      if (!extractedText.trim()) {
        const textResult = await extractText(bytes, { mergePages: false });
        extractedText = Array.isArray(textResult?.text)
          ? textResult.text.join('\n')
          : String(textResult?.text || '');
      }

      if (!extractedText.trim()) {
        return NextResponse.json(
          {
            error:
              'This PDF appears to be a scanned image without selectable text. Please paste the T4 text or enter the box numbers manually.',
          },
          { status: 422 }
        );
      }

      return NextResponse.json({ ...parseTaxDocumentText(extractedText), fileName });
    }

    const body = await request.json();
    const text = String(body?.text || '');
    if (!text.trim()) {
      return NextResponse.json({ error: 'Missing T4 slip text.' }, { status: 400 });
    }

    return NextResponse.json(parseTaxDocumentText(text));
  } catch (err) {
    console.error('[api/tax/parse-t4] POST error:', err);
    return NextResponse.json(
      { error: err?.message || 'Could not parse T4 slip.' },
      { status: 500 }
    );
  }
}
