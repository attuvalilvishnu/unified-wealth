'use client';

import { useState } from 'react';
import { Upload } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { buildAccountOptions } from '@/lib/portfolio/accountLabel';
import { sortByBrokerage } from '@/lib/portfolio/brokerages';
import { formatCurrency, formatShortDate } from '@/utils/format';
import styles from './CsvImportModal.module.css';
import { useBrokerageLabel } from '@/components/layout/PreferencesContext';

const NEW_ACCOUNT = 'NEW';
const FILE_KINDS = {
  pdf: { label: 'PDF statement', extension: '.pdf', accept: '.pdf,application/pdf', maxMb: 5 },
  csv: { label: 'CSV file', extension: '.csv', accept: '.csv,text/csv', maxMb: 2 },
};

async function readJson(res, fallback) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || fallback);
  return data;
}

const postJson = (url, body) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/** The one account a statement can belong to, or nothing when that is not certain. */
function findStatementAccount(accounts, { brokerage, accountType }) {
  const matches = accounts.filter(
    (acct) => acct.brokerageName?.startsWith(brokerage) && acct.accountType === accountType
  );
  return matches.length === 1 ? matches[0].id : '';
}

export function CsvImportModal({ open, onClose, onImported, accounts = [] }) {
  const brokerageLabel = useBrokerageLabel();
  const [fileKind, setFileKind] = useState('pdf');
  const [filename, setFilename] = useState('');
  const [csvText, setCsvText] = useState('');
  const [brokerage, setBrokerage] = useState('Auto');
  const [importType, setImportType] = useState('Auto');
  const [accountId, setAccountId] = useState('');
  const [accountName, setAccountName] = useState('Imported account');
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const kind = FILE_KINDS[fileKind];
  const accountOptions = buildAccountOptions(sortByBrokerage(accounts), brokerageLabel);

  const invalidatePreview = () => {
    setPreview(null);
    setError('');
    setSuccessMsg('');
  };

  const resetState = () => {
    setFilename('');
    setCsvText('');
    setAccountId('');
    setBrokerage('Auto');
    setImportType('Auto');
    invalidatePreview();
  };

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    invalidatePreview();
    setFilename('');
    setCsvText('');

    if (!file.name.toLowerCase().endsWith(kind.extension)) {
      setError(`Please choose a ${kind.extension} file.`);
      return;
    }
    if (file.size > kind.maxMb * 1024 * 1024) {
      setError(`The file is larger than ${kind.maxMb} MB.`);
      return;
    }
    if (fileKind === 'csv') {
      setCsvText(await file.text());
      setFilename(file.name);
      return;
    }

    setLoading(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const statement = await readJson(
        await fetch('/api/csv/statement', { method: 'POST', body }),
        'This statement could not be read.'
      );
      setCsvText(statement.csvText);
      setBrokerage(statement.brokerage);
      setImportType('transactions');
      setAccountId(findStatementAccount(accounts, statement));
      setFilename(file.name);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const importBody = () => ({
    filename,
    csvText,
    brokerage,
    importType,
    accountName,
    accountId: accountId === NEW_ACCOUNT ? null : accountId,
  });

  const handlePreview = async () => {
    setLoading(true);
    setError('');
    try {
      setPreview(await readJson(await postJson('/api/csv/preview', importBody()), 'Preview failed'));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!preview || preview.validRows.length === 0) return;
    setLoading(true);
    setError('');
    try {
      const data = await readJson(await postJson('/api/csv/import', importBody()), 'Import failed');
      setSuccessMsg(
        `Imported ${data.importedRows} rows (${data.duplicateRows} already there, ${data.rejectedRows} left out).`
      );
      setPreview(null);
      setCsvText('');
      if (onImported) await onImported();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const close = () => {
    resetState();
    setFileKind('pdf');
    onClose();
  };

  return (
    <Modal open={open} onClose={close} title="Import a brokerage statement" wide>
      <div className={styles.wrap}>
        <div className={styles.kinds} role="group" aria-label="File type">
          {Object.entries(FILE_KINDS).map(([key, { label }]) => (
            <button
              key={key}
              type="button"
              aria-pressed={fileKind === key}
              disabled={loading}
              onClick={() => {
                resetState();
                setFileKind(key);
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <label className={styles.dropzone}>
          <Upload size={20} aria-hidden="true" />
          <strong>
            {loading && !csvText
              ? 'Reading the statement…'
              : filename || `Choose a statement from your brokerage (${kind.extension})`}
          </strong>
          <span className={styles.hint}>
            {/* PDFs are read for the brokerages whose layout is known; a CSV works from any */}
            {fileKind === 'pdf'
              ? 'PDF statements from Wealthsimple and Questrade are read for now. From another brokerage, export a CSV instead. The file itself is not stored.'
              : `A holdings or activity export from any brokerage. Max ${kind.maxMb} MB. You check everything before it is saved.`}
          </span>
          <input
            type="file"
            aria-label={kind.label}
            accept={kind.accept}
            className={styles.fileInput}
            disabled={loading}
            onChange={handleFileChange}
          />
        </label>

        {csvText && (
          <div className={styles.controls}>
            <label className={styles.field}>
              <span className={styles.label}>Account</span>
              <select
                className={styles.select}
                value={accountId}
                onChange={(event) => {
                  setAccountId(event.target.value);
                  invalidatePreview();
                }}
              >
                <option value="">Choose an account</option>
                {accountOptions.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
                <option value={NEW_ACCOUNT}>A new account</option>
              </select>
            </label>

            {accountId === NEW_ACCOUNT && (
              <label className={styles.field}>
                <span className={styles.label}>Name of the new account</span>
                <input
                  className={styles.input}
                  value={accountName}
                  onChange={(event) => {
                    setAccountName(event.target.value);
                    invalidatePreview();
                  }}
                />
              </label>
            )}

            {fileKind === 'csv' && (
              <>
                <label className={styles.field}>
                  <span className={styles.label}>Brokerage format</span>
                  <select
                    className={styles.select}
                    value={brokerage}
                    onChange={(event) => {
                      setBrokerage(event.target.value);
                      invalidatePreview();
                    }}
                  >
                    <option value="Auto">Auto-detect</option>
                    <option value="Wealthsimple">Wealthsimple</option>
                    <option value="Questrade">Questrade</option>
                    <option value="Generic">Generic CSV</option>
                  </select>
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Import type</span>
                  <select
                    className={styles.select}
                    value={importType}
                    onChange={(event) => {
                      setImportType(event.target.value);
                      invalidatePreview();
                    }}
                  >
                    <option value="Auto">Auto-detect</option>
                    <option value="holdings">Holdings / Positions</option>
                    <option value="transactions">Activities / Transactions</option>
                  </select>
                </label>
              </>
            )}
          </div>
        )}

        {error && (
          <div className={styles.error} role="alert">
            {error}
          </div>
        )}
        {successMsg && (
          <div className={styles.success} role="status">
            {successMsg}
          </div>
        )}

        {preview && (
          <>
            <div className={styles.summaryRow}>
              <Badge tone="blue">{preview.brokerage}</Badge>
              <Badge tone="emerald">{preview.validRows.length} new</Badge>
              <Badge tone="neutral">{preview.duplicateRows.length} already there</Badge>
              {preview.invalidRows.length > 0 && (
                <Badge tone="red">{preview.invalidRows.length} left out</Badge>
              )}
            </div>

            {preview.validRows.length === 0 && preview.invalidRows.length === 0 && (
              <p className={styles.hint}>Everything in this file is already in the account.</p>
            )}

            {preview.invalidRows.length > 0 && (
              <div className={styles.previewBox}>
                <strong>Left out, because these could not be read for certain:</strong>
                {preview.invalidRows.map((row) => (
                  <div key={row.rowNumber} className={styles.previewRow}>
                    <span>
                      {[row.raw?.['Transaction Date'], row.raw?.Action, row.raw?.Symbol]
                        .filter(Boolean)
                        .join(' · ') || `Row ${row.rowNumber}`}
                    </span>
                    <span className={styles.problem}>{row.errors.join(', ')}</span>
                  </div>
                ))}
              </div>
            )}

            {preview.validRows.length > 0 && (
              <div className={styles.previewBox}>
                <strong>Will be added:</strong>
                {preview.validRows.map((row) => (
                  <div key={row.rowNumber} className={styles.previewRow}>
                    <span>
                      {preview.importType === 'holdings'
                        ? row.ticker
                        : [formatShortDate(row.transactionDate), row.transactionType, row.ticker]
                            .filter(Boolean)
                            .join(' · ')}
                    </span>
                    <span className="tabular-nums">
                      {preview.importType === 'holdings'
                        ? `${row.quantity} units (${row.currency})`
                        : `${row.quantity ? `${Math.abs(row.quantity)} shares · ` : ''}${formatCurrency(row.totalAmount, row.currency)} ${row.currency}`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        <div className={styles.actions}>
          <Button variant="secondary" onClick={close}>
            Close
          </Button>
          {!preview ? (
            <Button
              variant="primary"
              onClick={handlePreview}
              disabled={loading || !csvText || !accountId}
            >
              {loading && csvText ? 'Checking…' : 'Preview'}
            </Button>
          ) : (
            <Button
              variant="solid"
              onClick={handleConfirmImport}
              disabled={loading || preview.validRows.length === 0}
            >
              {loading ? 'Importing…' : `Import ${preview.validRows.length}`}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
