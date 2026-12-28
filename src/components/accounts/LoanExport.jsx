'use client';

import { useCallback, useState } from 'react';
import { FileOutput } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { PillSwitch } from '@/components/common/PillSwitch';
import { buildTablePdf } from '@/lib/export/tablePdf';
import {
  extraPaidSoFar,
  loanPayoff,
  loanSchedule,
  loanToday,
  targetExtra,
  targetProgress,
} from '@/lib/portfolio/liabilities';
import { statementDate } from '@/lib/portfolio/planAccounts';
import { downloadCsv } from '@/utils/csvExport';
import { formatCurrency } from '@/utils/format';
import styles from './LiabilitiesSection.module.css';

const today = () => new Date().toISOString().slice(0, 10);
const cad = (n) => formatCurrency(n, 'CAD');
const fileName = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** The loan's details as the first lines of the spreadsheet, then a blank line. */
const detailLines = (table) => [
  ['Loan details', ''],
  ...(table.details || []).map((d) => [d.label, d.plain]),
  [],
  ['Payments', ''],
];

const KINDS = { car_loan: 'Car loan' };
const FREQUENCIES = {
  monthly: 'Monthly',
  semimonthly: 'Twice a month',
  biweekly: 'Every two weeks',
  weekly: 'Weekly',
};

/**
 * The loan's own details, so the file is enough to set the loan up in another app: each with a
 * label, how it reads, and the plain value for a spreadsheet (ISO days, numbers without $).
 * Only what is known is listed; the account number is never kept, so never exported.
 */
export function loanDetails(loan, day = today()) {
  const now = loanToday(loan, day);
  const payoff = loanPayoff(loan, day);
  const soFar = extraPaidSoFar(loan, day);
  const money = (label, n) =>
    n === null || n === undefined || Number.isNaN(Number(n))
      ? null
      : { label, shown: cad(n), plain: Math.round(Number(n) * 100) / 100 };
  const date = (label, d) => (d ? { label, shown: statementDate(d), plain: d } : null);
  const text = (label, t) => (t ? { label, shown: String(t), plain: t } : null);
  const target = loan.target;
  return [
    text('Loan', loan.name),
    text('Type', KINDS[loan.kind] || loan.kind),
    text('Lender', loan.lender),
    text('Currency', loan.currency || 'CAD'),
    money('Loan amount (at the start)', loan.originalAmount),
    money(`Balance on ${statementDate(day)}`, now.balance),
    loan.asOf && Number(loan.balance) !== now.balance
      ? money(`Balance on the statement (${statementDate(loan.asOf)})`, loan.balance)
      : null,
    loan.interestRate !== null && loan.interestRate !== undefined
      ? { label: 'Interest rate', shown: `${loan.interestRate}%`, plain: loan.interestRate }
      : null,
    money('Payment', loan.payment),
    text('Payment frequency', FREQUENCIES[loan.paymentFrequency] || loan.paymentFrequency),
    loan.termMonths
      ? { label: 'Term (months)', shown: `${loan.termMonths} months`, plain: loan.termMonths }
      : null,
    date('Start date', loan.startDate),
    date('Term ends (maturity)', loan.endDate),
    date('Next payment', payoff?.next?.date || loan.nextPaymentDate),
    payoff
      ? { label: 'Payments left', shown: String(payoff.payments), plain: payoff.payments }
      : null,
    date('Paid off (regular payments only)', payoff?.paidOffOn),
    money('Interest still to pay', payoff?.interest),
    soFar ? money('Interest paid so far (about)', soFar.interestPaid) : null,
    soFar && soFar.amount > 0 ? money('Extra paid so far (about)', soFar.amount) : null,
    target?.date ? date('Target: paid off by', target.date) : null,
  ].filter(Boolean);
}

/**
 * What can be exported for a loan: every payment as it stands, every payment with the target,
 * and the target year by year. Each gives a title, lines under it, columns (shown, and the plain
 * value for a spreadsheet) and rows.
 */
export function loanExport(loan, what, day = today()) {
  if (what === 'years') {
    const progress = targetProgress(loan, day);
    if (!progress) return null;
    return {
      title: `${loan.name}: target by year`,
      details: loanDetails(loan, day),
      notes: [
        `Target: paid off by ${statementDate(progress.date)} · ${cad(progress.totalPaid)} of ${cad(progress.totalPlanned)} extra paid`,
      ],
      columns: [
        { label: 'Year', value: (y) => String(y.year), plain: (y) => y.year },
        {
          label: 'Extra to pay',
          value: (y) => cad(y.planned),
          plain: (y) => y.planned,
          align: 'right',
        },
        {
          label: 'Due',
          value: (y) =>
            (y.due || [])
              .map((d) => `${statementDate(d.date)}${d.paidOn ? ' (paid)' : ''}`)
              .join(', '),
          plain: (y) => (y.due || []).map((d) => `${d.date}${d.paidOn ? ' paid' : ''}`).join('; '),
        },
        { label: 'Extra paid', value: (y) => cad(y.paid), plain: (y) => y.paid, align: 'right' },
        {
          label: 'Owed at year end (plan)',
          value: (y) => cad(y.endBalance),
          plain: (y) => y.endBalance,
          align: 'right',
        },
      ],
      rows: progress.years,
    };
  }
  const withTarget = what === 'target' && loan.target;
  const rows = loanSchedule(loan, day, withTarget ? targetExtra(loan, day) || {} : {});
  if (rows.length === 0) return null;
  const interest = rows.reduce((sum, r) => sum + r.interest, 0);
  const extra = rows.reduce((sum, r) => sum + r.extra, 0);
  const money = (key) => ({ value: (r) => cad(key(r)), plain: (r) => key(r), align: 'right' });
  return {
    title: `${loan.name}: every payment${withTarget ? ' with the target' : ''}`,
    details: loanDetails(loan, day),
    notes: [
      `Paid off ${statementDate(rows.at(-1).date)} · ${cad(interest)} interest${
        withTarget ? ` · ${cad(extra)} extra` : ''
      } · about: the lender's own figures may differ by a few cents`,
    ],
    columns: [
      { label: 'Date', value: (r) => statementDate(r.date), plain: (r) => r.date },
      { label: 'Payment', ...money((r) => (withTarget ? r.regular : r.payment)) },
      ...(withTarget ? [{ label: 'Extra', ...money((r) => r.extra) }] : []),
      { label: 'Interest', ...money((r) => r.interest) },
      { label: 'Pays down', ...money((r) => r.principal + (withTarget ? r.lump : 0)) },
      { label: 'Left to pay', ...money((r) => r.balance) },
    ],
    rows,
  };
}

/**
 * An export icon for a loan: a window to pick what to export and as what (PDF or a spreadsheet),
 * see it, then download it.
 */
export function LoanExport({ loan: oneLoan, loans = null, initial = 'now', withLabel = false }) {
  const [open, setOpen] = useState(false);
  // From the page's top, any of the loans can be exported
  const [loanId, setLoanId] = useState(null);
  const loan = loans ? loans.find((l) => l.id === loanId) || loans[0] : oneLoan;
  const [what, setWhat] = useState(initial);
  const [format, setFormat] = useState('pdf');
  const close = useCallback(() => setOpen(false), []);
  const choices = [
    ['now', 'Every payment'],
    ...(loan?.target
      ? [
          ['target', 'With your target'],
          ['years', 'Target by year'],
        ]
      : []),
  ];
  const chosen = choices.some(([value]) => value === what) ? what : 'now';
  const table = open && loan ? loanExport(loan, chosen) : null;
  const base = `${fileName(loan?.name || 'loan')}-${chosen === 'years' ? 'target' : 'payments'}-${today()}`;

  const download = async () => {
    if (!table) return;
    if (format === 'csv') {
      downloadCsv(
        `${base}.csv`,
        table.columns.map((col) => ({ label: col.label, value: col.plain })),
        table.rows,
        detailLines(table),
      );
      return;
    }
    const doc = await buildTablePdf(table);
    doc.save(`${base}.pdf`);
  };

  if (!loan) return null;
  return (
    <>
      <button
        type="button"
        className={withLabel ? styles.exportTop : styles.iconButton}
        onClick={() => {
          setWhat(initial);
          setOpen(true);
        }}
        aria-label="Export"
        title="Export as PDF or a spreadsheet"
        aria-haspopup="dialog"
      >
        <FileOutput size={16} aria-hidden="true" />
        {withLabel && <span>Export</span>}
      </button>
      <Modal open={open} onClose={close} title={`Export · ${loan.name}`} page>
        <div className={styles.exportBody}>
          <div className={styles.exportChoices}>
            {loans && loans.length > 1 && (
              <PillSwitch
                label="Which loan"
                value={loan.id}
                options={loans.map((l) => [l.id, l.name])}
                onChange={setLoanId}
              />
            )}
            <PillSwitch
              label="What to export"
              value={chosen}
              options={choices}
              onChange={setWhat}
            />
            <PillSwitch
              label="Format"
              value={format}
              options={[
                ['pdf', 'PDF'],
                ['csv', 'Spreadsheet (CSV)'],
              ]}
              onChange={setFormat}
            />
          </div>
          {!table && <p className={styles.muted}>Nothing to export yet.</p>}
          {table && format === 'pdf' && (
            // The PDF as it will look: the browser's own PDF viewer will not open inside a page
            // here, so the preview is drawn from the same title, details and table
            <div className={styles.exportPreview}>
              <div className={styles.paper} aria-label="PDF preview">
                <h3>{table.title}</h3>
                {table.notes.map((line) => (
                  <p key={line} className={styles.paperNote}>
                    {line}
                  </p>
                ))}
                {table.details?.length > 0 && (
                  <>
                    <h4>Details</h4>
                    <dl className={styles.paperDetails}>
                      {table.details.map((d) => (
                        <div key={d.label}>
                          <dt>{d.label}</dt>
                          <dd>{d.shown}</dd>
                        </div>
                      ))}
                    </dl>
                    <h4>Payments</h4>
                  </>
                )}
                <table className={`${styles.paperTable} tabular-nums`}>
                  <thead>
                    <tr>
                      {table.columns.map((col) => (
                        <th key={col.label} scope="col" data-align={col.align}>
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row, i) => (
                      <tr key={i}>
                        {table.columns.map((col) => (
                          <td key={col.label} data-align={col.align}>
                            {col.value(row)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {table && format === 'csv' && (
            <div className={styles.exportPreview}>
              <p className={styles.muted}>
                Opens in Excel, Numbers or Google Sheets. {table.rows.length} rows.
              </p>
              {table.details?.length > 0 && (
                <dl className={styles.exportDetails}>
                  {table.details.map((d) => (
                    <div key={d.label}>
                      <dt>{d.label}</dt>
                      <dd>{String(d.plain)}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <div className={styles.tableWrap}>
                <table className={`${styles.table} tabular-nums`}>
                  <thead>
                    <tr>
                      {table.columns.map((col) => (
                        <th key={col.label} scope="col">
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row, i) => (
                      <tr key={i}>
                        {table.columns.map((col) => (
                          <td key={col.label}>{String(col.plain(row))}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <div className={styles.sheetFoot}>
            <Button size="sm" onClick={close}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={download} disabled={!table}>
              Download {format === 'pdf' ? 'PDF' : 'CSV'}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
