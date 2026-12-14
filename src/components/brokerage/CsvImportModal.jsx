'use client';

import { useState } from 'react';
import { Upload } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import styles from './CsvImportModal.module.css';

const MAX_BYTES = 2 * 1024 * 1024;

export function CsvImportModal({ open, onClose, onImported }) {
  const [filename, setFilename] = useState('');
  const [csvText, setCsvText] = useState('');
  const [brokerage, setBrokerage] = useState('Auto');
  const [importType, setImportType] = useState('Auto');
  const [accountName, setAccountName] = useState('CSV Imported Account');
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const invalidatePreview = () => {
    setPreview(null);
    setError('');
    setSuccessMsg('');
  };

  const resetState = () => {
    setFilename('');
    setCsvText('');
    setPreview(null);
    setError('');
    setSuccessMsg('');
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setSuccessMsg('');
    setPreview(null);

    if (!file.name.toLowerCase().endsWith('.csv')) {
      setError('Please select a valid .csv file.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('File exceeds the 2 MB CSV upload limit.');
      return;
    }

    const text = await file.text();
    setFilename(file.name);
    setCsvText(text);
  };

  const handlePreview = async () => {
    if (!csvText) {
      setError('Select a CSV file first.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/csv/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csvText, brokerage, importType, accountName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Preview failed');
      setPreview(data);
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
      const res = await fetch('/api/csv/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename,
          csvText,
          brokerage,
          importType,
          accountName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      setSuccessMsg(
        `Imported ${data.importedRows} rows (${data.duplicateRows} duplicates skipped, ${data.rejectedRows} invalid rejected).`
      );
      setPreview(null);
      if (onImported) await onImported();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        resetState();
        onClose();
      }}
      title="Import Brokerage CSV"
      wide
    >
      <div className={styles.wrap}>
        <div className={styles.controls}>
          <label className={styles.field}>
            <span className={styles.label}>Brokerage Format</span>
            <select
              className={styles.select}
              value={brokerage}
              onChange={(e) => {
                setBrokerage(e.target.value);
                invalidatePreview();
              }}
            >
              <option value="Auto">Auto-detect</option>
              <option value="Questrade">Questrade</option>
              <option value="Wealthsimple">Wealthsimple</option>
              <option value="Generic">Generic CSV</option>
            </select>
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Import Type</span>
            <select
              className={styles.select}
              value={importType}
              onChange={(e) => {
                setImportType(e.target.value);
                invalidatePreview();
              }}
            >
              <option value="Auto">Auto-detect</option>
              <option value="holdings">Holdings / Positions</option>
              <option value="transactions">Activities / Transactions</option>
            </select>
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Fallback Account Name</span>
            <input
              className={styles.input}
              value={accountName}
              onChange={(e) => {
                setAccountName(e.target.value);
                invalidatePreview();
              }}
            />
          </label>
        </div>

        <label className={styles.dropzone}>
          <Upload size={20} />
          <strong>{filename || 'Choose a Questrade or Wealthsimple .csv file'}</strong>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Max 2 MB · Validated and checked for duplicates before saving
          </span>
          <input
            type="file"
            accept=".csv,text/csv"
            className={styles.fileInput}
            onChange={handleFileChange}
          />
        </label>

        {error && <div className={styles.error}>{error}</div>}
        {successMsg && <div className={styles.success}>{successMsg}</div>}

        {preview && (
          <>
            <div className={styles.summaryRow}>
              <Badge tone="blue">
                {preview.brokerage} · {preview.importType}
              </Badge>
              <Badge tone="emerald">{preview.validRows.length} valid</Badge>
              <Badge tone="amber">{preview.duplicateRows.length} duplicates skipped</Badge>
              <Badge tone={preview.invalidRows.length > 0 ? 'red' : 'neutral'}>
                {preview.invalidRows.length} invalid
              </Badge>
            </div>

            {preview.invalidRows.length > 0 && (
              <div className={styles.previewBox}>
                <strong>Invalid rows (will be rejected):</strong>
                {preview.invalidRows.slice(0, 10).map((row) => (
                  <div key={row.rowNumber} className={styles.previewRow}>
                    <span>Row {row.rowNumber}</span>
                    <span style={{ color: '#f87171' }}>{row.errors.join(', ')}</span>
                  </div>
                ))}
              </div>
            )}

            {preview.validRows.length > 0 && (
              <div className={styles.previewBox}>
                <strong>Ready to import ({preview.validRows.length}):</strong>
                {preview.validRows.slice(0, 12).map((row) => (
                  <div key={row.rowNumber} className={styles.previewRow}>
                    <span>
                      {row.ticker || row.transactionType} · {row.accountName}
                    </span>
                    <span className="tabular-nums">
                      {preview.importType === 'holdings'
                        ? `${row.quantity} units (${row.currency})`
                        : `${row.transactionDate} · ${row.transactionType} (${row.totalAmount} ${row.currency})`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        <div className={styles.actions}>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {(preview || successMsg) && (
            <Button variant="ghost" onClick={resetState} disabled={loading}>
              Upload Another
            </Button>
          )}
          {!preview ? (
            <Button variant="primary" onClick={handlePreview} disabled={loading || !csvText}>
              {loading ? 'Validating…' : 'Preview & Validate'}
            </Button>
          ) : (
            <Button
              variant="solid"
              onClick={handleConfirmImport}
              disabled={loading || preview.validRows.length === 0}
            >
              {loading ? 'Importing…' : `Confirm Import (${preview.validRows.length})`}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
