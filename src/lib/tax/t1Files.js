import { strToU8, zipSync } from 'fflate';

/**
 * The T1 worksheet as files, made in the browser so the numbers never leave it: an Excel
 * workbook (.xlsx) and a PDF.
 */

const xml = (text) =>
  String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// Styles: 0 plain, 1 bold, 2 money, 3 bold money, 4 title, 5 muted note
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><i/><sz val="9"/><color rgb="FF6B7280"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
</styleSheet>`;

const COLUMNS = 'ABCD';

/** One worksheet from rows of cells `{ v, s }`: text, or a number for money. */
function sheetXml(rows, widths) {
  const body = rows
    .map((cells, r) => {
      const inner = cells
        .map((cell, c) => {
          if (!cell || cell.v === null || cell.v === undefined || cell.v === '') return '';
          const ref = `${COLUMNS[c]}${r + 1}`;
          const style = cell.s ? ` s="${cell.s}"` : '';
          return typeof cell.v === 'number'
            ? `<c r="${ref}"${style}><v>${cell.v}</v></c>`
            : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(cell.v)}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${inner}</row>`;
    })
    .join('');
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`;
}

/** The rows of the T1 sheet: title, notice, then each step with its lines. */
export function t1SheetRows(t1) {
  const rows = [[{ v: t1.title, s: 4 }], [{ v: t1.notice, s: 5 }], []];
  for (const step of t1.steps) {
    rows.push([{ v: step.title, s: 1 }]);
    rows.push([{ v: 'Line', s: 1 }, { v: 'Description', s: 1 }, { v: 'Amount ($)', s: 1 }, { v: 'Note', s: 1 }]);
    for (const row of step.lines) {
      rows.push([
        { v: row.line || '', s: row.total ? 1 : 0 },
        { v: row.label, s: row.total ? 1 : 0 },
        { v: row.amount, s: row.total ? 3 : 2 },
        { v: row.note || '', s: 5 },
      ]);
    }
    rows.push([]);
  }
  return rows;
}

/** The workbook: a T1 sheet and an Identification sheet to fill in. */
export function buildT1Xlsx(t1) {
  const idRows = [
    [{ v: 'Step 1 – Identification and other information', s: 4 }],
    [{ v: 'Blank items are for you to fill in.', s: 5 }],
    [],
    ...t1.identification.map((item) => [{ v: item.label, s: 1 }, { v: item.value ?? '' }]),
  ];
  const sheets = [
    ['T1', sheetXml(t1SheetRows(t1), [10, 70, 16, 60])],
    ['Identification', sheetXml(idRows, [62, 40])],
  ];
  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
      .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
      .join('')}</Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
      .map(([name], i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': STYLES,
    ...Object.fromEntries(sheets.map(([, content], i) => [`xl/worksheets/sheet${i + 1}.xml`, content])),
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
}

const money = (value) =>
  value === null || value === undefined
    ? ''
    : Number(value).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The PDF: the steps in order, line number on the left and the amount on the right, as on the form. */
export async function buildT1Pdf(t1, now = new Date()) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const margin = 40;
  const width = doc.internal.pageSize.getWidth();
  const made = now.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(20);
  doc.text(t1.title, margin, margin + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(110);
  const notice = doc.splitTextToSize(`${t1.notice} Made ${made}.`, width - margin * 2);
  doc.text(notice, margin, margin + 22);
  let y = margin + 22 + notice.length * 11 + 8;

  const table = (title, head, body, columnStyles, bold = new Set()) => {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [[{ content: title, colSpan: head.length }], head],
      body,
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 4, textColor: 30, lineColor: 210, lineWidth: 0.5 },
      headStyles: { fillColor: [235, 238, 241], textColor: 20, fontStyle: 'bold' },
      columnStyles,
      didParseCell: (data) => {
        if (data.section === 'head' && data.row.index === 0) {
          data.cell.styles.fillColor = [30, 41, 59];
          data.cell.styles.textColor = 255;
          data.cell.styles.fontSize = 10;
        }
        if (data.section === 'body' && bold.has(data.row.index)) data.cell.styles.fontStyle = 'bold';
      },
    });
    y = doc.lastAutoTable.finalY + 14;
  };

  table(
    'Step 1 – Identification and other information',
    ['Item', 'Entry'],
    t1.identification.map((item) => [item.label, item.value ?? '']),
    { 0: { cellWidth: 300 } }
  );

  for (const step of t1.steps) {
    const bold = new Set(step.lines.flatMap((row, i) => (row.total ? [i] : [])));
    table(
      step.title,
      ['Line', 'Description', 'Amount ($)'],
      step.lines.map((row) => [row.line, row.note ? `${row.label}\n${row.note}` : row.label, money(row.amount)]),
      { 0: { cellWidth: 46 }, 2: { cellWidth: 90, halign: 'right' } },
      bold
    );
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i += 1) {
    doc.setPage(i);
    doc.setFontSize(7.5);
    doc.setTextColor(140);
    doc.text(`T1 worksheet ${t1.taxYear} · not a CRA form · page ${i} of ${pages}`, margin, doc.internal.pageSize.getHeight() - 20);
  }
  return doc;
}
