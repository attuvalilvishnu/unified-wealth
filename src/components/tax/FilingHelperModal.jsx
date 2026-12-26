'use client';

import { Fragment, useEffect, useState } from 'react';
import { ArrowLeft, Check, Copy, Download } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Modal, ModalHeaderAction } from '@/components/common/Modal';
import { copyText, filingGroups } from '@/lib/tax/filingLines';
import { buildT1, saveFile, t1Csv, t1Json } from '@/lib/tax/t1Return';
import { CRA_FORM_YEARS } from '@/lib/tax/craForms';
import { T1DetailsForm } from './T1DetailsForm';
import { PdfPreview } from './PdfPreview';
import { formatCurrency } from '@/utils/format';
import styles from './FilingHelperModal.module.css';

/** One number, where it goes, and a button that copies it. */
function Row({ row, copied, onCopy }) {
  return (
    <li className={styles.row}>
      <span className={styles.where}>{row.where}</span>
      <span className={styles.label}>
        {row.label}
        {row.note && <small>{row.note}</small>}
      </span>
      <span className={`${styles.amount} tabular-nums`}>{formatCurrency(Number(row.amount) || 0, 'CAD')}</span>
      {onCopy && (
        <button
          type="button"
          className={styles.copy}
          aria-label={`Copy ${row.label}`}
          title={copied ? 'Copied' : 'Copy'}
          onClick={() => onCopy(row)}
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        </button>
      )}
    </li>
  );
}

/**
 * The year's numbers to type into NETFILE-certified software, each with a copy button. The app
 * does not file; this only makes copying the numbers across easier.
 */
const EXPORTS = [
  ['summary', 'Summary PDF'],
  ['cra', 'CRA form'],
  ['pdf', 'PDF'],
  ['xlsx', 'Excel'],
  ['csv', 'CSV'],
  ['json', 'JSON'],
];

/**
 * Makes the T1 worksheet in the browser for a preview: nothing is sent anywhere. Returns what the
 * preview shows and how to save it.
 */
async function makeSummary({ result, province, taxYear, inputs }) {
  const { buildTaxSummaryPdf } = await import('@/lib/tax/summaryPdf');
  const doc = await buildTaxSummaryPdf({ result, province, taxYear, inputs });
  return {
    kind: 'summary',
    url: URL.createObjectURL(doc.output('blob')),
    save: () => doc.save(`tax-summary-${taxYear}.pdf`),
  };
}

async function makeT1(kind, t1) {
  const name = `T1-${t1.taxYear}-worksheet`;
  if (kind === 'json') {
    const text = t1Json(t1);
    return { kind, text, save: () => saveFile(`${name}.json`, text, 'application/json') };
  }
  if (kind === 'csv') {
    const text = t1Csv(t1);
    // The preview leaves out the byte-order mark the file starts with.
    return { kind, text: text.replace(/^\uFEFF/, ''), save: () => saveFile(`${name}.csv`, text, 'text/csv;charset=utf-8') };
  }
  if (kind === 'xlsx') {
    const { buildT1Xlsx } = await import('@/lib/tax/t1Files');
    const data = buildT1Xlsx(t1);
    return {
      kind,
      save: () => saveFile(`${name}.xlsx`, data, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    };
  }
  const { buildT1Pdf } = await import('@/lib/tax/t1Files');
  const doc = await buildT1Pdf(t1);
  return { kind, url: URL.createObjectURL(doc.output('blob')), save: () => doc.save(`${name}.pdf`) };
}

/**
 * CRA's own fillable T1 (and Schedule 3), downloaded from canada.ca and filled in here: only the
 * form's address goes to canada.ca, never the numbers.
 */
async function makeCra({ t1, taxYear, province, values, result, personal }) {
  const { buildCraForms } = await import('@/lib/tax/craForms');
  const forms = await buildCraForms({ t1, taxYear, province, values, result, personal });
  return {
    kind: 'cra',
    url: URL.createObjectURL(new Blob([forms[0].bytes], { type: 'application/pdf' })),
    forms: forms.map((form) => ({
      title: form.title,
      missing: form.missing.length,
      save: () => saveFile(form.fileName, form.bytes, 'application/pdf'),
    })),
    save: () => saveFile(forms[0].fileName, forms[0].bytes, 'application/pdf'),
  };
}

const money = (value) =>
  value === null || value === undefined
    ? ''
    : Number(value).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The worksheet as the spreadsheet has it, for the Excel preview. */
function SheetPreview({ t1 }) {
  return (
    <div className={styles.sheet}>
      <table>
        <tbody>
          {t1.identification.map((item) => (
            <tr key={item.label}>
              <td colSpan={2}>{item.label}</td>
              <td>{item.value ?? ''}</td>
            </tr>
          ))}
          {t1.steps.map((step) => (
            <Fragment key={step.id}>
              <tr className={styles.sheetStep}>
                <th colSpan={3}>{step.title}</th>
              </tr>
              {step.lines.map((row, i) => (
                <tr key={`${row.line}-${i}`} className={row.total ? styles.sheetTotal : undefined}>
                  <td>{row.line}</td>
                  <td>{row.label}</td>
                  <td className="tabular-nums">{money(row.amount)}</td>
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * `summary`: the one-page summary PDF's amounts as [label, amount] (`inputs`), and the T4 amounts
 * still missing (`missing`). Neither the summary nor the T1 worksheet is made without them.
 */
export function FilingHelperModal({ taxYear, province = 'ON', values, result, summary, onClose, spouseName = '', unproven = [] }) {
  const { groups, check } = filingGroups(values, result);
  const [exporting, setExporting] = useState(null);
  const [exportFailed, setExportFailed] = useState(false);
  const [preview, setPreview] = useState(null);
  // Step 1 details: asked for once each time the window opens, before the first preview.
  const [personal, setPersonal] = useState(null);
  const [askingFor, setAskingFor] = useState(null);
  const t1 = buildT1({ taxYear, province, values, result, personal: personal || {} });
  const [summaryNote, setSummaryNote] = useState('');
  const make = async (kind, details) => {
    setExporting(kind);
    setExportFailed(false);
    try {
      const worksheet = () => buildT1({ taxYear, province, values, result, personal: details || {} });
      setPreview(
        kind === 'summary'
          ? await makeSummary({ result, province, taxYear, inputs: summary?.inputs })
          : kind === 'cra'
            ? await makeCra({ t1: worksheet(), taxYear, province, values, result, personal: details || {} })
            : await makeT1(kind, worksheet())
      );
    } catch {
      setExportFailed(kind === 'cra' ? 'cra' : true);
    } finally {
      setExporting(null);
    }
  };
  const missing = summary?.missing || [];
  const open = (kind) => {
    // Both are worked out from the year's T4 amounts.
    if (missing.length) {
      setSummaryNote(`Add ${missing.join(', ')} for ${taxYear} to make the summary PDF and the T1 worksheet.`);
      return undefined;
    }
    setSummaryNote('');
    if (kind === 'cra' && (province === 'QC' || !CRA_FORM_YEARS.includes(taxYear))) {
      setSummaryNote(
        province === 'QC'
          ? 'CRA’s form for Quebec residents isn’t supported: Quebec is out of scope.'
          : Number(taxYear) < Math.min(...CRA_FORM_YEARS)
            ? `CRA’s ${taxYear} T1 can’t be filled in here: only ${CRA_FORM_YEARS.join(', ')} so far. Use Summary PDF, PDF, Excel, CSV or JSON, or the lines below.`
            : `CRA’s ${taxYear} T1 isn’t out yet. CRA publishes it in January ${Number(taxYear) + 1}, and it can be filled in here after that. For now, use Summary PDF, PDF, Excel, CSV or JSON, or the lines below.`
      );
      return undefined;
    }
    // The summary needs no Step 1 details.
    if (kind === 'summary') return make('summary');
    // Asked again until there is something to put in Step 1.
    return personal && Object.keys(personal).length ? make(kind, personal) : setAskingFor(kind);
  };
  // The PDF's address in memory goes when its preview closes.
  useEffect(() => () => preview?.url && URL.revokeObjectURL(preview.url), [preview]);

  const [copiedId, setCopiedId] = useState(null);
  const [failed, setFailed] = useState(false);
  const copy = async (row) => {
    try {
      await navigator.clipboard.writeText(copyText(row.amount));
      setFailed(false);
      setCopiedId(row.id);
    } catch {
      setFailed(true);
    }
  };

  if (askingFor) {
    return (
      <Modal open onClose={onClose} title={`Your details · ${taxYear}`}>
        <T1DetailsForm
          taxYear={taxYear}
          spouseName={spouseName}
          onBack={() => setAskingFor(null)}
          onSkip={() => {
            // Blank for this export only: the next one asks again, starting from the saved details.
            setPersonal(null);
            const kind = askingFor;
            setAskingFor(null);
            make(kind, {});
          }}
          onDone={(details) => {
            setPersonal(details);
            const kind = askingFor;
            setAskingFor(null);
            make(kind, details);
          }}
        />
      </Modal>
    );
  }

  if (preview) {
    const label = EXPORTS.find(([kind]) => kind === preview.kind)[1];
    const isSummary = preview.kind === 'summary';
    const isCra = preview.kind === 'cra';
    return (
      <Modal
        open
        onClose={onClose}
        page={Boolean(preview.url)}
        title={
          isSummary ? `Summary ${taxYear} · PDF` : isCra ? `CRA T1 ${taxYear}` : `T1 worksheet ${taxYear} · ${label}`
        }
      >
        <div className={styles.previewBar}>
          <Button variant="secondary" size="sm" onClick={() => setPreview(null)}>
            <ArrowLeft size={14} aria-hidden="true" />
            Back
          </Button>
          {!isSummary && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setAskingFor(preview.kind);
                setPreview(null);
              }}
            >
              Your details
            </Button>
          )}
          {isCra ? (
            preview.forms.map((form) => (
              <Button key={form.title} variant="primary" size="sm" onClick={form.save}>
                <Download size={14} aria-hidden="true" />
                Download {form.title}
              </Button>
            ))
          ) : (
            <Button variant="primary" size="sm" onClick={preview.save}>
              <Download size={14} aria-hidden="true" />
              Download {label}
            </Button>
          )}
        </div>
        {isCra && (
          <p className={styles.needs} role="status">
            CRA’s own form, filled in with your numbers in this browser. Check every line against your slips, then sign
            and date page 8. To mail it, include
            {(() => {
              const others = preview.forms.slice(1).map((form) => form.title.replace(/ \d{4}$/, ''));
              const has428 = others.some((title) => /428$/.test(title));
              const list = new Intl.ListFormat('en-CA', { style: 'long', type: 'conjunction' }).format(others);
              const named = others.length ? ` ${list} (download ${others.length > 1 ? 'them' : 'it'} here)` : '';
              return has428 ? `${named}.` : `${named}${named ? ' and' : ''} your province’s Form 428, which isn’t filled in here yet.`;
            })()}
            {preview.forms.some((form) => form.missing)
              ? ' Some lines could not be placed on this year’s form: copy them from the Lines list.'
              : ''}
          </p>
        )}
        {isSummary ? (
          <PdfPreview url={preview.url} title={`Summary ${taxYear} PDF preview`} />
        ) : isCra ? (
          <div className={styles.withNote}>
            <PdfPreview url={preview.url} title={`CRA T1 ${taxYear} preview`} />
          </div>
        ) : preview.kind === 'pdf' ? (
          <PdfPreview url={preview.url} title={`T1 worksheet ${taxYear} PDF preview`} />
        ) : preview.kind === 'json' || preview.kind === 'csv' ? (
          <pre className={styles.json} aria-label={`${label} preview`}>
            {preview.text}
          </pre>
        ) : (
          <SheetPreview t1={t1} />
        )}
      </Modal>
    );
  }
  return (
    <Modal open onClose={onClose} title={`Lines · ${taxYear}`} hideTitle={groups.length > 0}>
      {groups.length > 0 && (
        // The T1 worksheet, in the CRA layout: a preview first, then the download.
        <ModalHeaderAction>
          <div className={styles.exports} role="group" aria-label="Export">
            {EXPORTS.map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                className={styles.exportBtn}
                disabled={Boolean(exporting)}
                aria-disabled={missing.length > 0}
                aria-label={
                  kind === 'summary'
                    ? `Preview the ${taxYear} summary PDF`
                    : kind === 'cra'
                      ? `Preview CRA’s T1 for ${taxYear}, filled in`
                      : `Preview T1 worksheet as ${label}`
                }
                title={
                  kind === 'summary'
                    ? 'The estimate on one page'
                    : kind === 'cra'
                      ? 'CRA’s own fillable T1 from canada.ca, filled in with your numbers'
                      : 'T1 worksheet in the CRA layout'
                }
                onClick={() => open(kind)}
              >
                {exporting === kind ? '…' : label}
              </button>
            ))}
          </div>
        </ModalHeaderAction>
      )}
      {exportFailed && (
        <p className={styles.error} role="alert">
          {exportFailed === 'cra'
            ? 'Could not get CRA’s form from canada.ca. Check your connection and try again.'
            : 'Could not make the file. Try again.'}
        </p>
      )}
      {summaryNote && (
        <p className={styles.needs} role="status">
          {summaryNote}
        </p>
      )}
      {unproven.length > 0 && (
        <p className={styles.needs} role="status">
          Not backed by checked documents (Include proof is off): {unproven.join(' and ')}. These count as you entered
          them, at your own risk if CRA asks for the receipts.
        </p>
      )}
      <p className={styles.intro}>
        UnifiedWealth can’t file with CRA. File with NETFILE-certified software, and use these to fill it in. Each
        copy button copies only the number.
      </p>
      {failed && (
        <p className={styles.error} role="alert">
          Could not copy. Select the number and copy it yourself.
        </p>
      )}
      {groups.length === 0 ? (
        <p className={styles.empty}>
          Nothing entered for {taxYear} yet. Add your T4 amounts with Edit numbers, and they show here by box and
          line.
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.id} className={styles.group} aria-label={group.title}>
            <h4>{group.title}</h4>
            {group.note && <p className={styles.note}>{group.note}</p>}
            <ul className={styles.list}>
              {group.rows.map((row) => (
                <Row key={row.id} row={row} copied={copiedId === row.id} onCopy={copy} />
              ))}
            </ul>
          </section>
        ))
      )}
      {groups.length > 0 && (
        <section className={styles.group} aria-label="To check at the end">
          <h4>To check at the end</h4>
          <p className={styles.note}>
            Once everything is in, the software should come close to these. If it is far off, something is missing on
            one side.
          </p>
          <ul className={styles.list}>
            {check.map((row) => (
              <Row key={row.id} row={row} />
            ))}
          </ul>
        </section>
      )}
    </Modal>
  );
}
