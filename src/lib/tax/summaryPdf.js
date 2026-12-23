/**
 * The year's summary, laid out like the Summary on a notice of assessment, as rows the page and
 * the PDF both use; and the PDF itself, made in the browser so the numbers never leave it.
 */

/** [{ line, label, amount, kind: 'whole' | 'cents', strong?, hint? }] */
export function noticeRows(result, province) {
  const where = province === 'ON' ? 'Ontario' : 'provincial';
  return [
    { line: '15000', label: 'Total income', amount: result.grossIncome, kind: 'whole' },
    { line: '', label: 'Deductions from total income', amount: result.totalDeductions, kind: 'whole' },
    ...(result.socialBenefitsRepayment > 0
      ? [
          { line: '23400', label: 'Net income before adjustments', amount: result.netIncomeBeforeAdjustments, kind: 'whole' },
          { line: '23500', label: 'Social benefits repayment (EI, OAS)', amount: result.socialBenefitsRepayment, kind: 'cents' },
        ]
      : []),
    { line: '23600', label: 'Net income', amount: result.netIncome, kind: 'whole' },
    { line: '26000', label: 'Taxable income', amount: result.taxableIncome, kind: 'whole' },
    {
      line: '35000',
      label: 'Total federal non-refundable tax credits',
      amount: result.federalCredits,
      kind: 'whole',
    },
    {
      line: '61500',
      label: `Total ${where} non-refundable tax credits`,
      amount: result.provincialCredits,
      kind: 'whole',
    },
    { line: '42000', label: 'Net federal tax', amount: result.federalTax, kind: 'cents' },
    {
      line: '42800',
      label: `Net ${where} tax`,
      amount: result.provincialTax,
      kind: 'cents',
      hint: result.healthPremium > 0 ? result.healthPremium : null,
    },
    ...(result.socialBenefitsRepayment > 0
      ? [{ line: '42200', label: 'Social benefits repayment', amount: result.socialBenefitsRepayment, kind: 'cents' }]
      : []),
    { line: '43500', label: 'Total payable', amount: result.totalTax, kind: 'cents', strong: true },
    { line: '43700', label: 'Total income tax deducted', amount: result.taxDeducted, kind: 'cents' },
    ...(result.cppOverpayment > 0
      ? [{ line: '44800', label: 'CPP or QPP overpayment', amount: result.cppOverpayment, kind: 'cents' }]
      : []),
    ...(result.eiOverpayment > 0
      ? [{ line: '45000', label: 'Employment insurance overpayment', amount: result.eiOverpayment, kind: 'cents' }]
      : []),
    { line: '48200', label: 'Total credits', amount: result.totalCredits, kind: 'cents', strong: true },
  ];
}

export const pdfMoney = (v, kind = 'cents') =>
  Number(v || 0).toLocaleString('en-CA', {
    minimumFractionDigits: kind === 'whole' ? 0 : 2,
    maximumFractionDigits: kind === 'whole' ? 0 : 2,
  });

/** The rows of the PDF's Summary table, with the refund or balance owing last. */
export function summaryTableRows(result, province) {
  const refund = result.refundOrOwing >= 0;
  return [
    ...noticeRows(result, province).map((row) => [
      row.line,
      row.hint ? `${row.label} (incl. health premium ${pdfMoney(row.hint)})` : row.label,
      pdfMoney(row.amount, row.kind),
    ]),
    ['', refund ? 'Refund (CR)' : 'Balance owing (DR)', pdfMoney(Math.abs(result.refundOrOwing))],
  ];
}

/** Downloads "tax-summary-<year>.pdf". Takes what buildTaxSummaryPdf takes. */
export async function downloadTaxSummaryPdf(options) {
  const doc = await buildTaxSummaryPdf(options);
  doc.save(`tax-summary-${options.taxYear}.pdf`);
}

/**
 * The PDF document.
 * @param {object} options
 * @param {object} options.result what calculateCanadianTax gave
 * @param {string} options.province
 * @param {number} options.taxYear
 * @param {[string, number][]} options.inputs the amounts entered, as [label, amount]
 */
export async function buildTaxSummaryPdf({ result, province, taxYear, inputs = [], now = new Date() }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const margin = 48;
  const refund = result.refundOrOwing >= 0;
  const made = now.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(`Tax summary ${taxYear}`, margin, margin + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(110);
  doc.text(
    `${province} · Made ${made} · An estimate from UnifiedWealth, not a CRA document.`,
    margin,
    margin + 24
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  if (refund) doc.setTextColor(16, 150, 105);
  else doc.setTextColor(200, 40, 40);
  const headline = refund ? 'Estimated refund' : 'Estimated balance owing';
  doc.text(`${headline}: ${pdfMoney(Math.abs(result.refundOrOwing))} CAD`, margin, margin + 50);

  const table = (startY, title, head, body, bold = new Set()) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(30);
    doc.text(title, margin, startY);
    autoTable(doc, {
      startY: startY + 8,
      margin: { left: margin, right: margin },
      head: [head],
      body,
      styles: { font: 'helvetica', fontSize: 9, cellPadding: 5, textColor: 30 },
      headStyles: { fillColor: [16, 185, 129], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [245, 247, 246] },
      didParseCell: (data) => {
        if (data.column.index === head.length - 1) data.cell.styles.halign = 'right';
        if (data.section === 'body' && bold.has(data.row.index)) data.cell.styles.fontStyle = 'bold';
      },
    });
    return doc.lastAutoTable.finalY;
  };

  const body = summaryTableRows(result, province);
  const bold = new Set(
    noticeRows(result, province).flatMap((row, i) => (row.strong ? [i] : []))
  );
  bold.add(body.length - 1);
  let y = table(margin + 80, 'Summary', ['Line', 'Description', '$ Amount'], body, bold);

  const entered = inputs.filter(([, amount]) => Number(amount) > 0);
  if (entered.length) {
    y = table(
      y + 28,
      'Amounts used',
      ['Item', '$ Amount'],
      entered.map(([label, amount]) => [label, pdfMoney(amount)])
    );
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(140);
  doc.text(
    'Worked out from the amounts above with that year’s federal and provincial rules. Check against your return.',
    margin,
    Math.min(y + 24, doc.internal.pageSize.getHeight() - margin / 2)
  );

  return doc;
}
