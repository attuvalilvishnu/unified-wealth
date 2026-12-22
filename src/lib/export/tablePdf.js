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
 */
export async function downloadTablePdf({ filename, title, notes = [], columns, rows }) {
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

  const rightAligned = Object.fromEntries(
    columns.map((col, i) => [i, col.align === 'right' ? { halign: 'right' } : {}]),
  );
  autoTable(doc, {
    startY: margin + 30 + notes.length * 12,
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

  doc.save(filename);
}
