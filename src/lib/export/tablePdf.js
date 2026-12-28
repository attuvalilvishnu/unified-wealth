/**
 * A table as a PDF download, built in the browser. The PDF library is loaded only when this
 * runs, so pages do not carry it.
 *
 * @param {object} options
 * @param {string} options.filename
 * @param {string} options.title
 * @param {string[]} [options.notes] lines under the title (what is in it, when it was made)
 * @param {{ label: string, value: (row) => string, align?: 'left' | 'right' }[]} options.columns
 * @param {object[]} options.rows
 * @param {{ label: string, shown: string }[]} [options.details] a label and value list shown
 *   before the table (what the table is about)
 */
export async function downloadTablePdf({ filename, ...options }) {
  const doc = await buildTablePdf(options);
  doc.save(filename);
}

/** The same table as a PDF document, to preview (doc.output('blob')) or save. */
export async function buildTablePdf({ title, notes = [], details = [], columns, rows }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const margin = 36;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(title, margin, margin + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(110);
  notes.forEach((line, i) => doc.text(line, margin, margin + 24 + i * 12));

  let startY = margin + 30 + notes.length * 12;
  if (details.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(30);
    doc.text('Details', margin, startY + 4);
    // Two label and value pairs a row, so the details take half the height
    const half = Math.ceil(details.length / 2);
    const body = Array.from({ length: half }, (_, i) => {
      const a = details[i];
      const b = details[i + half];
      return [a.label, a.shown, b?.label || '', b?.shown || ''];
    });
    autoTable(doc, {
      startY: startY + 10,
      margin: { left: margin, right: margin },
      body,
      theme: 'plain',
      styles: { font: 'helvetica', fontSize: 9, cellPadding: 3, textColor: 30 },
      columnStyles: {
        0: { textColor: 110, cellWidth: 170 },
        1: { fontStyle: 'bold' },
        2: { textColor: 110, cellWidth: 170 },
        3: { fontStyle: 'bold' },
      },
    });
    startY = doc.lastAutoTable.finalY + 14;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Payments', margin, startY + 4);
    startY += 10;
  }

  const rightAligned = Object.fromEntries(
    columns.map((col, i) => [i, col.align === 'right' ? { halign: 'right' } : {}]),
  );
  autoTable(doc, {
    startY,
    margin: { left: margin, right: margin, bottom: margin + 6 },
    head: [columns.map((col) => col.label)],
    body: rows.map((row) => columns.map((col) => String(col.value(row) ?? ''))),
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 4, textColor: 30 },
    headStyles: { fillColor: [16, 185, 129], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [245, 247, 246] },
    columnStyles: rightAligned,
    // Headings over numbers line up with them.
    didParseCell: (data) => {
      if (data.section === 'head' && columns[data.column.index]?.align === 'right') {
        data.cell.styles.halign = 'right';
      }
    },
    didDrawPage: () => {
      const page = doc.getCurrentPageInfo().pageNumber;
      doc.setFontSize(8);
      doc.setTextColor(140);
      doc.text(
        `Page ${page}`,
        doc.internal.pageSize.getWidth() - margin,
        doc.internal.pageSize.getHeight() - margin / 2,
        { align: 'right' },
      );
    },
  });

  return doc;
}
