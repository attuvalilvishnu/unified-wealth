'use client';

import { useMemo, useRef, useState } from 'react';
import {
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { parseCraDocumentText } from '@/lib/portfolio/craParser';
import { setRoomOverride } from '@/lib/portfolio/contributionLimits';
import {
  CONTRIBUTION_CSV_TEMPLATE,
  parseContributionCsv,
  reconcileContributionRows,
} from '@/lib/portfolio/contributionImport';
import { formatCurrency, formatShortDate } from '@/utils/format';
import styles from './ContributionUploadModal.module.css';

const TABS = [
  { id: 'cra_pdf', label: 'CRA Document (PDF)', icon: FileText },
  { id: 'cra_text', label: 'Paste CRA Text', icon: FileText },
  { id: 'csv', label: 'CSV Upload', icon: FileSpreadsheet },
  { id: 'manual', label: 'Manual Entry', icon: Plus },
  { id: 'history', label: 'Upload History', icon: Clock },
];

const SOURCE_LABELS = {
  cra_pdf: 'CRA PDF',
  cra_text: 'CRA Text',
  csv: 'CSV',
  manual: 'Manual',
};

function statusBadge(status) {
  if (status === 'matched') return { tone: 'emerald', label: 'Matched' };
  if (status === 'mismatch') return { tone: 'amber', label: 'Mismatch' };
  return { tone: 'blue', label: 'New / Prior Year' };
}

export function ContributionUploadModal({
  open,
  onClose,
  autoContributions,
  savedEntries = [],
  fxRate = null,
  displayCurrency = 'CAD',
  isSample = false,
  onEntriesChange,
}) {
  const pdfInputRef = useRef(null);
  const csvInputRef = useRef(null);

  const [activeTab, setActiveTab] = useState('cra_pdf');
  const [candidateRows, setCandidateRows] = useState([]);
  const [rowActions, setRowActions] = useState({});
  const [craTextDraft, setCraTextDraft] = useState('');
  const [docMeta, setDocMeta] = useState(null);
  const [roomLimits, setRoomLimits] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [previewLines, setPreviewLines] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const [manualDraft, setManualDraft] = useState({
    accountType: 'RRSP',
    taxYear: '2024',
    amount: '',
    withdrawals: '0',
    currency: 'CAD',
    institution: '',
    description: '',
  });

  const reconciliation = useMemo(() => {
    const base = reconcileContributionRows({
      candidateRows,
      autoContributions,
      existingManualEntries: savedEntries,
      fxRate,
      targetCurrency: displayCurrency,
    });
    const rowsWithActions = base.rows.map((row) => ({
      ...row,
      action: rowActions[row.key] || row.defaultAction,
    }));
    return {
      ...base,
      rows: rowsWithActions,
    };
  }, [candidateRows, autoContributions, savedEntries, fxRate, displayCurrency, rowActions]);

  const applyParsedCandidates = (
    newRows,
    meta = null,
    nextWarnings = [],
    nextPreview = [],
    nextRoomLimits = []
  ) => {
    setCandidateRows(
      (newRows || []).map((r, i) => ({
        ...r,
        _cid: `cand-${Date.now()}-${i}`,
      }))
    );
    setRowActions({});
    setDocMeta(meta);
    const limits = nextRoomLimits || [];
    setRoomLimits(limits);
    for (const lim of limits) {
      setRoomOverride(lim.year, lim.accountType, lim.amount);
    }
    setWarnings(nextWarnings || []);
    setPreviewLines(nextPreview || []);
    setErrorMsg('');
    setSuccessMsg('');
  };

  const handlePdfSelect = async (file) => {
    if (!file) return;
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      if (isSample && file.name.toLowerCase().endsWith('.pdf')) {
        throw new Error('Sign in to upload binary PDFs, or use Paste CRA Text / CSV Upload in preview mode.');
      }

      if (file.name.toLowerCase().endsWith('.txt')) {
        const text = await file.text();
        const parsed = parseCraDocumentText(text, { fileName: file.name, sourceKind: 'cra_text' });
        applyParsedCandidates(
          parsed.rows,
          { label: parsed.documentLabel, fileName: file.name },
          parsed.warnings,
          parsed.previewLines,
          parsed.roomLimits
        );
        return;
      }

      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/contributions/parse-document', {
        method: 'POST',
        body: formData,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || 'Could not parse CRA PDF.');
      }

      applyParsedCandidates(
        json.rows || [],
        { label: json.documentLabel, fileName: file.name, pageCount: json.pageCount },
        json.warnings || [],
        json.previewLines || [],
        json.roomLimits || []
      );
    } catch (err) {
      setErrorMsg(err?.message || 'Could not process CRA file.');
    } finally {
      setBusy(false);
    }
  };

  const handleParseCraText = () => {
    if (!craTextDraft.trim()) {
      setErrorMsg('Paste text copied from your CRA Notice of Assessment or TFSA/RRSP summary first.');
      return;
    }
    const parsed = parseCraDocumentText(craTextDraft, { sourceKind: 'cra_text' });
    applyParsedCandidates(
      parsed.rows,
      { label: parsed.documentLabel, fileName: 'Pasted CRA Text' },
      parsed.warnings,
      parsed.previewLines,
      parsed.roomLimits
    );
  };

  const handleCsvSelect = async (file) => {
    if (!file) return;
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const text = await file.text();
      const parsed = parseContributionCsv(text);
      if (parsed.errors?.length > 0 && parsed.rows.length === 0) {
        setErrorMsg(parsed.errors[0]);
        return;
      }
      applyParsedCandidates(
        parsed.rows,
        { label: `CSV (${parsed.format})`, fileName: file.name },
        parsed.warnings || [],
        []
      );
      if (parsed.errors?.length > 0) {
        setErrorMsg(parsed.errors.slice(0, 3).join(' '));
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Could not read CSV file.');
    }
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([CONTRIBUTION_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'contribution_history_template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleAddManualRow = (e) => {
    e.preventDefault();
    const yr = Number.parseInt(manualDraft.taxYear, 10);
    const amt = Number.parseFloat(manualDraft.amount);
    const wds = Number.parseFloat(manualDraft.withdrawals || '0');

    if (!Number.isFinite(yr) || yr < 1990 || yr > 2100) {
      setErrorMsg('Please enter a valid 4-digit tax year (1990–2100).');
      return;
    }
    if (!Number.isFinite(amt) || amt < 0) {
      setErrorMsg('Please enter a valid non-negative contribution amount.');
      return;
    }

    const nextRow = {
      _cid: `cand-${Date.now()}-${candidateRows.length}`,
      accountType: manualDraft.accountType,
      taxYear: yr,
      amount: Number(amt.toFixed(2)),
      withdrawals: Number.isFinite(wds) && wds > 0 ? Number(wds.toFixed(2)) : 0,
      currency: manualDraft.currency,
      institution: manualDraft.institution.trim(),
      description:
        manualDraft.description.trim() ||
        `Manual ${manualDraft.accountType} ${yr}`,
      source: 'manual',
      confidence: 'high',
    };

    setCandidateRows((prev) => [...prev, nextRow]);
    setErrorMsg('');
    setSuccessMsg('');
    setManualDraft((prev) => ({ ...prev, amount: '', withdrawals: '0', description: '' }));
  };

  const updateRowField = (rowKey, field, value) => {
    setCandidateRows((prev) => {
      const [oldType, oldYrStr] = rowKey.split('::');
      const oldYr = Number(oldYrStr);
      // Coalesce any existing candidates matching the group into updated row values
      const matching = prev.filter(
        (c) => c.accountType === oldType && Number(c.taxYear) === oldYr
      );
      const others = prev.filter(
        (c) => !(c.accountType === oldType && Number(c.taxYear) === oldYr)
      );
      if (matching.length === 0) return prev;

      const template = matching[0];
      const mergedAmt = matching.reduce((s, c) => s + Number(c.amount || 0), 0);
      const mergedWd = matching.reduce((s, c) => s + Number(c.withdrawals || 0), 0);

      const updated = {
        ...template,
        amount: mergedAmt,
        withdrawals: mergedWd,
        [field]:
          field === 'taxYear'
            ? Number.parseInt(value, 10) || oldYr
            : field === 'amount'
              ? Math.max(0, Number.parseFloat(value) || 0)
              : value,
      };
      return [...others, updated];
    });
  };

  const removeCandidateGroup = (rowKey) => {
    const [regType, yrStr] = rowKey.split('::');
    const yr = Number(yrStr);
    setCandidateRows((prev) =>
      prev.filter((c) => !(c.accountType === regType && Number(c.taxYear) === yr))
    );
  };

  const handleSaveReconciled = async () => {
    const toSave = reconciliation.rows.filter((r) => r.action !== 'skip');
    if (toSave.length === 0) {
      setErrorMsg('No rows selected to save (change at least one action from Skip to Replace Auto or Add to Auto).');
      return;
    }

    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');

    const payloadEntries = toSave.map((r) => ({
      accountType: r.accountType,
      taxYear: r.taxYear,
      amount: r.amount,
      withdrawals: r.withdrawals,
      currency: r.currency || displayCurrency,
      mode: r.action === 'override' ? 'override' : 'additive',
      source: r.source || 'manual',
      institution: r.institution || null,
      description: r.description || null,
    }));

    try {
      if (isSample) {
        const fakeSaved = payloadEntries.map((item, i) => ({
          ...item,
          id: `sample-entry-${Date.now()}-${i}`,
          createdAt: new Date().toISOString(),
        }));
        const overrideKeys = new Set(
          fakeSaved
            .filter((e) => e.mode === 'override')
            .map((e) => `${e.accountType}::${e.taxYear}`)
        );
        const retained = savedEntries.filter(
          (e) => !(e.mode === 'override' && overrideKeys.has(`${e.accountType}::${e.taxYear}`))
        );
        onEntriesChange?.([...fakeSaved, ...retained]);
        setCandidateRows([]);
        setSuccessMsg(`Updated ${fakeSaved.length} contribution ${fakeSaved.length === 1 ? 'entry' : 'entries'} in preview.`);
        return;
      }

      const res = await fetch('/api/contributions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries: payloadEntries }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || 'Could not save contribution entries.');
      }

      for (const lim of roomLimits) {
        setRoomOverride(lim.year, lim.accountType, lim.amount);
      }

      onEntriesChange?.(json.entries || []);
      setCandidateRows([]);
      setDocMeta(null);
      setRoomLimits([]);
      setWarnings([]);
      setPreviewLines([]);
      setSuccessMsg(
        `Saved ${json.insertedCount} contribution ${json.insertedCount === 1 ? 'entry' : 'entries'} and updated your totals.`
      );
    } catch (err) {
      setErrorMsg(err?.message || 'Could not save contribution entries.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSaved = async (entryId) => {
    if (!entryId || busy) return;
    setBusy(true);
    setErrorMsg('');

    try {
      if (isSample) {
        onEntriesChange?.(savedEntries.filter((e) => e.id !== entryId));
        return;
      }

      const res = await fetch(`/api/contributions?id=${encodeURIComponent(entryId)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || 'Could not delete contribution entry.');
      }
      onEntriesChange?.(json.entries || []);
    } catch (err) {
      setErrorMsg(err?.message || 'Could not delete contribution entry.');
    } finally {
      setBusy(false);
    }
  };

  const actionableCount = reconciliation.rows.filter((r) => r.action !== 'skip').length;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Upload CRA Document / Reconcile Contributions"
      wide
    >
      <div className={styles.wrap}>
        <div className={styles.tabs} role="tablist" aria-label="Contribution import method">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={`${styles.tabBtn} ${activeTab === tab.id ? styles.tabBtnActive : ''}`}
                onClick={() => {
                  setActiveTab(tab.id);
                  setErrorMsg('');
                }}
              >
                <Icon size={14} />
                <span>
                  {tab.id === 'history' ? `${tab.label} (${savedEntries.length})` : tab.label}
                </span>
              </button>
            );
          })}
        </div>

        {activeTab === 'cra_pdf' && (
          <>
            <div className={styles.privacyBanner}>
              <ShieldCheck size={16} />
              <span>
                Your PDF is parsed strictly in memory to extract TFSA, FHSA, RRSP &amp; RESP
                contribution totals. Any 9-digit SIN is redacted automatically and the PDF file is
                never stored.
              </span>
            </div>

            <div
              className={styles.dropzone}
              role="button"
              tabIndex={0}
              onClick={() => pdfInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') pdfInputRef.current?.click();
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer?.files?.[0];
                if (file) handlePdfSelect(file);
              }}
            >
              <Upload size={22} />
              <div className={styles.dropTitle}>
                {busy ? 'Parsing CRA PDF...' : 'Drop CRA PDF or Brokerage Tax Receipt here'}
              </div>
              <div className={styles.dropSub}>
                Supports CRA Notice of Assessment (NOA), CRA TFSA Transaction Summary, CRA RRSP
                Contribution Receipts (incl. First 60 Days), T4FHSA / FHSA Statements, and
                Wealthsimple / Questrade tax receipts (.pdf or .txt, max 5 MB).
              </div>
              <input
                ref={pdfInputRef}
                type="file"
                accept=".pdf,.txt,application/pdf,text/plain"
                className={styles.fileInput}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handlePdfSelect(file);
                  e.target.value = '';
                }}
              />
            </div>
          </>
        )}

        {activeTab === 'cra_text' && (
          <div className={styles.wrap}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="cra-text-paste">
                Paste table or summary copied from CRA My Account
              </label>
              <textarea
                id="cra-text-paste"
                className={styles.textarea}
                placeholder={'Example:\n2024   $7,000.00   $0.00\n2023   $6,500.00   $0.00'}
                value={craTextDraft}
                onChange={(e) => setCraTextDraft(e.target.value)}
              />
            </div>
            <div className={styles.rowBetween}>
              <span className={styles.dropSub}>
                Works with TFSA Transaction Summary, RRSP receipts, FHSA statements, or Notice of
                Assessment lines.
              </span>
              <Button variant="primary" size="sm" onClick={handleParseCraText}>
                Parse CRA Text
              </Button>
            </div>
          </div>
        )}

        {activeTab === 'csv' && (
          <div className={styles.wrap}>
            <div className={styles.rowBetween}>
              <span className={styles.dropSub}>
                Upload a contribution summary CSV or Wealthsimple/Questrade brokerage activity CSV.
              </span>
              <Button variant="secondary" size="sm" onClick={handleDownloadTemplate}>
                <Download size={13} />
                <span>Download CSV Template</span>
              </Button>
            </div>
            <div
              className={styles.dropzone}
              role="button"
              tabIndex={0}
              onClick={() => csvInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') csvInputRef.current?.click();
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer?.files?.[0];
                if (file) handleCsvSelect(file);
              }}
            >
              <FileSpreadsheet size={22} />
              <div className={styles.dropTitle}>Click or drop contribution CSV</div>
              <div className={styles.dropSub}>
                Columns: account_type, tax_year, amount, currency, withdrawals, institution, notes
              </div>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className={styles.fileInput}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleCsvSelect(file);
                  e.target.value = '';
                }}
              />
            </div>
          </div>
        )}

        {activeTab === 'manual' && (
          <form className={styles.wrap} onSubmit={handleAddManualRow}>
            <div className={styles.manualGrid}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="manual-acct-type">
                  Account Type
                </label>
                <select
                  id="manual-acct-type"
                  className={styles.select}
                  value={manualDraft.accountType}
                  onChange={(e) =>
                    setManualDraft((p) => ({ ...p, accountType: e.target.value }))
                  }
                >
                  <option value="RRSP">RRSP</option>
                  <option value="TFSA">TFSA</option>
                  <option value="FHSA">FHSA</option>
                  <option value="RESP">RESP</option>
                </select>
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="manual-tax-year">
                  Tax Year
                </label>
                <input
                  id="manual-tax-year"
                  type="number"
                  min={1990}
                  max={2100}
                  className={styles.input}
                  value={manualDraft.taxYear}
                  onChange={(e) =>
                    setManualDraft((p) => ({ ...p, taxYear: e.target.value }))
                  }
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="manual-amount">
                  Contribution Amount
                </label>
                <input
                  id="manual-amount"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="12000.00"
                  className={styles.input}
                  value={manualDraft.amount}
                  onChange={(e) =>
                    setManualDraft((p) => ({ ...p, amount: e.target.value }))
                  }
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="manual-currency">
                  Currency
                </label>
                <select
                  id="manual-currency"
                  className={styles.select}
                  value={manualDraft.currency}
                  onChange={(e) =>
                    setManualDraft((p) => ({ ...p, currency: e.target.value }))
                  }
                >
                  <option value="CAD">CAD</option>
                  <option value="USD">USD</option>
                </select>
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="manual-withdrawals">
                  Withdrawals (Optional)
                </label>
                <input
                  id="manual-withdrawals"
                  type="number"
                  step="0.01"
                  min="0"
                  className={styles.input}
                  value={manualDraft.withdrawals}
                  onChange={(e) =>
                    setManualDraft((p) => ({ ...p, withdrawals: e.target.value }))
                  }
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="manual-institution">
                  Institution (Optional)
                </label>
                <input
                  id="manual-institution"
                  type="text"
                  placeholder="Wealthsimple / CRA"
                  className={styles.input}
                  value={manualDraft.institution}
                  onChange={(e) =>
                    setManualDraft((p) => ({ ...p, institution: e.target.value }))
                  }
                />
              </div>
              <div className={`${styles.field} ${styles.manualGridWide}`}>
                <label className={styles.label} htmlFor="manual-desc">
                  Notes (Optional)
                </label>
                <input
                  id="manual-desc"
                  type="text"
                  placeholder="2024 prior-year RRSP contribution"
                  className={styles.input}
                  value={manualDraft.description}
                  onChange={(e) =>
                    setManualDraft((p) => ({ ...p, description: e.target.value }))
                  }
                />
              </div>
            </div>
            <div className={styles.footer}>
              <Button type="submit" variant="primary" size="sm">
                <Plus size={14} />
                <span>Add to Reconciliation Table</span>
              </Button>
            </div>
          </form>
        )}

        {docMeta && (
          <div className={styles.summaryRow}>
            <Badge tone="blue">{docMeta.label}</Badge>
            {docMeta.fileName && <Badge tone="neutral">{docMeta.fileName}</Badge>}
            {docMeta.pageCount > 1 && <Badge tone="neutral">{docMeta.pageCount} pages</Badge>}
          </div>
        )}

        {roomLimits.map((lim) => (
          <div key={`lim-${lim.accountType}-${lim.year}`} className={styles.successBanner}>
            <div className={styles.rowBetween}>
              <span>
                Applied {lim.year} {lim.accountType} Room from CRA document:{' '}
                <strong>{formatCurrency(lim.amount, 'CAD')}</strong>
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setRoomOverride(lim.year, lim.accountType, null);
                  setRoomLimits((prev) =>
                    prev.filter(
                      (item) => !(item.accountType === lim.accountType && item.year === lim.year)
                    )
                  );
                }}
              >
                Undo
              </Button>
            </div>
          </div>
        ))}

        {warnings.map((w, idx) => (
          <div key={`warn-${idx}`} className={styles.warningBanner}>
            {w}
          </div>
        ))}

        {errorMsg && <div className={styles.errorBanner}>{errorMsg}</div>}
        {successMsg && <div className={styles.successBanner}>{successMsg}</div>}

        {reconciliation.rows.length > 0 && (
          <div className={styles.wrap}>
            <div className={styles.summaryRow}>
              <Badge tone="neutral">
                {reconciliation.summary.totalRows}{' '}
                {reconciliation.summary.totalRows === 1 ? 'row' : 'rows'} to validate
              </Badge>
              {reconciliation.summary.newCount > 0 && (
                <Badge tone="blue">{reconciliation.summary.newCount} New / Prior Year</Badge>
              )}
              {reconciliation.summary.matchedCount > 0 && (
                <Badge tone="emerald">
                  {reconciliation.summary.matchedCount} Matched with Sync
                </Badge>
              )}
              {reconciliation.summary.mismatchCount > 0 && (
                <Badge tone="amber">{reconciliation.summary.mismatchCount} Mismatch</Badge>
              )}
            </div>

            <div className={`${styles.tableWrap} ${styles.historyDesktopTable}`}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Tax Year</th>
                    <th className={styles.numCol}>Auto Synced</th>
                    <th className={styles.numCol}>Document / Manual</th>
                    <th className={styles.numCol}>Difference</th>
                    <th>Status</th>
                    <th>Action</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {reconciliation.rows.map((row) => {
                    const badge = statusBadge(row.status);
                    return (
                      <tr key={row.key}>
                        <td>
                          <select
                            aria-label={`Account type for ${row.taxYear}`}
                            className={styles.cellSelect}
                            value={row.accountType}
                            onChange={(e) =>
                              updateRowField(row.key, 'accountType', e.target.value)
                            }
                          >
                            <option value="TFSA">TFSA</option>
                            <option value="FHSA">FHSA</option>
                            <option value="RRSP">RRSP</option>
                            <option value="RESP">RESP</option>
                          </select>
                        </td>
                        <td>
                          <input
                            aria-label={`Tax year for ${row.accountType}`}
                            type="number"
                            min={1990}
                            max={2100}
                            className={`${styles.cellInput} ${styles.cellYearInput} tabular-nums`}
                            value={row.taxYear}
                            onChange={(e) =>
                              updateRowField(row.key, 'taxYear', e.target.value)
                            }
                          />
                        </td>
                        <td className={`${styles.numCol} tabular-nums`}>
                          {formatCurrency(row.autoAmount, displayCurrency)}
                        </td>
                        <td className={styles.numCol}>
                          <input
                            aria-label={`Amount for ${row.accountType} ${row.taxYear}`}
                            type="number"
                            step="0.01"
                            min="0"
                            className={`${styles.cellInput} ${styles.cellNumInput} tabular-nums`}
                            value={row.amount}
                            onChange={(e) =>
                              updateRowField(row.key, 'amount', e.target.value)
                            }
                          />
                        </td>
                        <td className={`${styles.numCol} tabular-nums`}>
                          {row.diff === 0
                            ? '—'
                            : `${row.diff > 0 ? '+' : ''}${formatCurrency(row.diff, displayCurrency)}`}
                        </td>
                        <td>
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                        </td>
                        <td>
                          <select
                            aria-label={`Reconciliation action for ${row.accountType} ${row.taxYear}`}
                            className={styles.cellSelect}
                            value={row.action}
                            onChange={(e) =>
                              setRowActions((prev) => ({
                                ...prev,
                                [row.key]: e.target.value,
                              }))
                            }
                          >
                            <option value="override">Replace Auto</option>
                            <option value="additive">Add to Auto</option>
                            <option value="skip">Skip</option>
                          </select>
                        </td>
                        <td>
                          <button
                            type="button"
                            className={styles.iconBtn}
                            title="Remove row"
                            aria-label={`Remove ${row.accountType} ${row.taxYear}`}
                            onClick={() => removeCandidateGroup(row.key)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className={styles.historyMobileList}>
              {reconciliation.rows.map((row) => {
                const badge = statusBadge(row.status);
                return (
                  <div key={`m-staged-${row.key}`} className={styles.historyCard}>
                    <div className={styles.historyCardTop}>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      <span className="tabular-nums" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        Auto: {formatCurrency(row.autoAmount, displayCurrency)}
                        {row.diff !== 0
                          ? ` (${row.diff > 0 ? '+' : ''}${formatCurrency(row.diff, displayCurrency)})`
                          : ''}
                      </span>
                    </div>
                    <div className={styles.stagedGrid}>
                      <label className={styles.stagedField}>
                        <span className={styles.stagedFieldLabel}>Account</span>
                        <select
                          aria-label={`Mobile account type for ${row.taxYear}`}
                          className={styles.select}
                          value={row.accountType}
                          onChange={(e) =>
                            updateRowField(row.key, 'accountType', e.target.value)
                          }
                        >
                          <option value="TFSA">TFSA</option>
                          <option value="FHSA">FHSA</option>
                          <option value="RRSP">RRSP</option>
                          <option value="RESP">RESP</option>
                        </select>
                      </label>
                      <label className={styles.stagedField}>
                        <span className={styles.stagedFieldLabel}>Tax Year</span>
                        <input
                          aria-label={`Mobile tax year for ${row.accountType}`}
                          type="number"
                          min={1990}
                          max={2100}
                          className={`${styles.input} tabular-nums`}
                          value={row.taxYear}
                          onChange={(e) =>
                            updateRowField(row.key, 'taxYear', e.target.value)
                          }
                        />
                      </label>
                      <label className={styles.stagedField}>
                        <span className={styles.stagedFieldLabel}>Amount</span>
                        <input
                          aria-label={`Mobile amount for ${row.accountType} ${row.taxYear}`}
                          type="number"
                          step="0.01"
                          min="0"
                          className={`${styles.input} tabular-nums`}
                          value={row.amount}
                          onChange={(e) =>
                            updateRowField(row.key, 'amount', e.target.value)
                          }
                        />
                      </label>
                      <label className={styles.stagedField}>
                        <span className={styles.stagedFieldLabel}>Action</span>
                        <select
                          aria-label={`Mobile action for ${row.accountType} ${row.taxYear}`}
                          className={styles.select}
                          value={row.action}
                          onChange={(e) =>
                            setRowActions((prev) => ({
                              ...prev,
                              [row.key]: e.target.value,
                            }))
                          }
                        >
                          <option value="override">Replace Auto</option>
                          <option value="additive">Add to Auto</option>
                          <option value="skip">Skip</option>
                        </select>
                      </label>
                    </div>
                    <div className={styles.historyCardBottom}>
                      <span />
                      <button
                        type="button"
                        className={styles.iconBtn}
                        title="Remove row"
                        aria-label={`Mobile remove ${row.accountType} ${row.taxYear}`}
                        onClick={() => removeCandidateGroup(row.key)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className={styles.footer}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setCandidateRows([]);
                  setDocMeta(null);
                  setWarnings([]);
                  setPreviewLines([]);
                }}
              >
                Clear Staged Rows
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={busy || actionableCount === 0}
                onClick={handleSaveReconciled}
              >
                {busy
                  ? 'Saving...'
                  : `Save & Update Contributions (${actionableCount})`}
              </Button>
            </div>
          </div>
        )}

        {previewLines.length > 0 && (
          <details className={styles.previewDetails}>
            <summary>View Redacted Extracted Document Lines ({previewLines.length})</summary>
            <div className={styles.previewLines}>
              {previewLines.map((line, i) => (
                <div key={`pl-${i}`}>{line}</div>
              ))}
            </div>
          </details>
        )}

        {activeTab === 'history' && (
          <div className={styles.savedSection}>
            <div className={styles.savedTitle}>
              Saved CRA, CSV &amp; Manual Entries ({savedEntries.length})
            </div>
            {savedEntries.length === 0 ? (
              <div className={styles.warningBanner}>
                No CRA documents, CSVs, or manual contribution entries saved yet.
              </div>
            ) : (
              <>
                <div className={`${styles.tableWrap} ${styles.historyDesktopTable}`}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Uploaded</th>
                        <th>Account</th>
                        <th>Year</th>
                        <th className={styles.numCol}>Amount</th>
                        <th>Mode</th>
                        <th>Source</th>
                        <th>Notes</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {savedEntries.map((entry) => (
                        <tr key={entry.id}>
                          <td className="tabular-nums">
                            {entry.createdAt ? formatShortDate(entry.createdAt) : '—'}
                          </td>
                          <td>
                            <strong>{entry.accountType}</strong>
                          </td>
                          <td className="tabular-nums">{entry.taxYear}</td>
                          <td className={`${styles.numCol} tabular-nums`}>
                            {formatCurrency(entry.amount, entry.currency || displayCurrency)}
                          </td>
                          <td>
                            <Badge tone={entry.mode === 'override' ? 'amber' : 'blue'}>
                              {entry.mode === 'override' ? 'Replace Auto' : 'Add to Auto'}
                            </Badge>
                          </td>
                          <td>{SOURCE_LABELS[entry.source] || entry.source}</td>
                          <td>{entry.description || entry.institution || '—'}</td>
                          <td>
                            <button
                              type="button"
                              className={styles.iconBtn}
                              title="Delete saved entry"
                              aria-label={`Delete saved ${entry.accountType} ${entry.taxYear}`}
                              disabled={busy}
                              onClick={() => handleDeleteSaved(entry.id)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className={styles.historyMobileList}>
                  {savedEntries.map((entry) => (
                    <div key={`m-${entry.id}`} className={styles.historyCard}>
                      <div className={styles.historyCardTop}>
                        <span>
                          <strong>{entry.accountType}</strong> ·{' '}
                          <span className="tabular-nums">{entry.taxYear}</span>
                        </span>
                        <strong className="tabular-nums">
                          {formatCurrency(entry.amount, entry.currency || displayCurrency)}
                        </strong>
                      </div>
                      {(entry.description || entry.institution) && (
                        <div className={styles.historyCardNotes}>
                          {entry.description || entry.institution}
                        </div>
                      )}
                      <div className={styles.historyCardBottom}>
                        <div className={styles.historyCardMeta}>
                          <span>{SOURCE_LABELS[entry.source] || entry.source}</span>
                          <span>·</span>
                          <span className="tabular-nums">
                            {entry.createdAt ? formatShortDate(entry.createdAt) : '—'}
                          </span>
                          <Badge tone={entry.mode === 'override' ? 'amber' : 'blue'}>
                            {entry.mode === 'override' ? 'Replace Auto' : 'Add to Auto'}
                          </Badge>
                        </div>
                        <button
                          type="button"
                          className={styles.iconBtn}
                          title="Delete saved entry"
                          aria-label={`Delete saved ${entry.accountType} ${entry.taxYear}`}
                          disabled={busy}
                          onClick={() => handleDeleteSaved(entry.id)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
