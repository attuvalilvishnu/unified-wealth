/** Rebuilds the lines of text of a PDF from the position of every piece of it. */
export function groupPdfItemsIntoLines(pagesItems) {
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

/** The text of a PDF, line by line. Empty for a scan, which holds pictures instead of text. */
export async function readPdfLines(bytes) {
  const { extractTextItems } = await import('unpdf');
  const { items } = await extractTextItems(bytes);
  return groupPdfItemsIntoLines(items || []);
}

export function isPdf(bytes) {
  return new TextDecoder('latin1').decode(bytes.slice(0, 5)) === '%PDF-';
}
