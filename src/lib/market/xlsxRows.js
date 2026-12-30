import { strFromU8, unzipSync } from 'fflate';

const decode = (s) =>
  String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, '&');

/** The column number of a cell reference: A1 gives 0, C7 gives 2, AA3 gives 26. */
function columnOf(ref) {
  const letters = /^[A-Z]+/.exec(ref)?.[0] || 'A';
  return [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}

/**
 * The first sheet of an Excel (.xlsx) file as rows of cell text ('' for an empty cell), for
 * reading a fund company's holdings file.
 */
export function xlsxRows(bytes) {
  const files = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const shared = files['xl/sharedStrings.xml']
    ? [...strFromU8(files['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(
        ([, si]) => decode([...si.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('')),
      )
    : [];
  const sheetName =
    Object.keys(files).find((name) => name === 'xl/worksheets/sheet1.xml') ||
    Object.keys(files).find((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));
  if (!sheetName) return [];
  const sheet = strFromU8(files[sheetName]);
  const rows = [];
  for (const [, body] of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const [, attrs, inner] of body.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const type = /t="(\w+)"/.exec(attrs)?.[1];
      const raw = /<v>([\s\S]*?)<\/v>/.exec(inner || '')?.[1];
      const inline = /<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/.exec(inner || '')?.[1];
      const value = type === 's' ? (shared[Number(raw)] ?? '') : decode(inline ?? raw ?? '');
      cells[ref ? columnOf(ref) : cells.length] = String(value).trim();
    }
    rows.push(Array.from(cells, (c) => c ?? ''));
  }
  return rows;
}
