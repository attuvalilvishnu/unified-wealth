'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Eye,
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
import { isPhotoFile, isReadablePhoto, readPhotoText } from '@/lib/tax/readPhoto';
import {
  contributionBrokerages,
  isCraFinalEntry,
  isVerifiedEntry,
  needsReceipt,
} from '@/lib/portfolio/contributions';
import { getRoomOverridesSnapshot, setRoomOverride } from '@/lib/portfolio/contributionLimits';
import { candidateKey, reconcileContributionRows } from '@/lib/portfolio/contributionImport';
import { formatCurrency, formatShortDate } from '@/utils/format';
import styles from './ContributionUploadModal.module.css';

const TABS = [
  { id: 'cra_pdf', label: 'Receipt, statement or screenshot', icon: FileText },
  { id: 'cra_text', label: 'Paste text', icon: FileText },
  { id: 'manual', label: 'Manual entry', icon: Plus },
  { id: 'history', label: 'Upload history', icon: Clock },
];

const SOURCE_LABELS = {
  cra_pdf: 'CRA PDF',
  cra_text: 'CRA Text',
  csv: 'Brokerage file',
  manual: 'Manual',
  screenshot: 'Screenshot',
};

/**
 * An RRSP or RPP entry is verified once it comes from a tax receipt (or CRA document) PDF; one
 * typed in or read from a screenshot still counts, as not verified until the receipt comes.
 */
function ProofBadge({ entry }) {
  if (!needsReceipt(entry)) return null;
  return isVerifiedEntry(entry) ? (
    <Badge tone="emerald">Verified</Badge>
  ) : (
    <Badge tone="amber">Not verified</Badge>
  );
}

function statusBadge({ status, alreadySaved, duplicate }) {
  if (duplicate) return { tone: 'emerald', label: 'Saved' };
  if (alreadySaved) return { tone: 'emerald', label: 'Updated' };
  if (status === 'record') return { tone: 'neutral', label: 'Record' };
  if (status === 'matched') return { tone: 'emerald', label: 'Matched' };
  if (status === 'mismatch') return { tone: 'amber', label: 'Mismatch' };
  return { tone: 'blue', label: 'New / prior year' };
}

// What the window says and takes, by the kind of document it was opened for
const KINDS = {
  any: {
    title: 'Add a contribution document',
    drop: 'Drop a tax receipt, a plan statement, a screenshot or a CRA PDF here',
    accept: '.pdf,.txt,.png,.jpg,.jpeg,.webp,application/pdf,text/plain,image/png,image/jpeg,image/webp',
  },
  receipt: {
    title: 'Upload a tax receipt',
    drop: 'Drop an RRSP, spousal RRSP or FHSA tax receipt here (PDF)',
    note: 'The receipt from your brokerage or group plan (such as Manulife). It verifies the contributions it covers, and replaces what you typed in or read from a screenshot for its period.',
    accept: '.pdf,application/pdf',
  },
  screenshot: {
    title: 'Add a contribution screenshot',
    drop: 'Drop a screenshot of your contributions here (PNG or JPEG)',
    note: 'For contributions with no receipt yet, such as March to December of this year. They count toward your room and show as not verified until you upload the receipt. A page with your RRSP and pension plan (RPP) together is read part by part.',
    accept: '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp',
  },
  cra: {
    title: 'Upload a CRA document',
    drop: 'Drop a CRA document here (PDF)',
    note: 'From CRA My Account: your Notice of Assessment, or the TFSA or RRSP summary. A total the CRA states is final for its year.',
    accept: '.pdf,.txt,application/pdf,text/plain',
  },
};

export function ContributionUploadModal({
  open,
  kind = 'any',
  onClose,
  autoContributions,
  savedEntries = [],
  fxRate = null,
  displayCurrency = 'CAD',
  isSample = false,
  onEntriesChange,
}) {
  const pdfInputRef = useRef(null);

  const [activeTab, setActiveTab] = useState('cra_pdf');
  const [candidateRows, setCandidateRows] = useState([]);
  const [rowActions, setRowActions] = useState({});
  const [craTextDraft, setCraTextDraft] = useState('');
  const [docMeta, setDocMeta] = useState(null);
  // The files just picked, to look at again here: kept in this window only, never uploaded
  const [fileViews, setFileViews] = useState([]);
  const [viewing, setViewing] = useState(null);
  const showFiles = (files) => {
    setFileViews(files.map((file) => ({ name: file.name, file, image: isPhotoFile(file) })));
    setViewing(null);
  };
  // The file a preview row was read from: the only one, or its place among several
  const fileOfRow = (row) => {
    if (row.source === 'manual') return null;
    if (fileViews.length === 1) return 0;
    return Number.isInteger(row.fileIndex) && fileViews[row.fileIndex] ? row.fileIndex : null;
  };
  // A link to the file looked at, made when it is opened and let go when it is closed
  const viewFile = fileViews[viewing]?.file || null;
  const viewUrl = useMemo(
    () => (viewFile && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(viewFile) : null),
    [viewFile]
  );
  useEffect(() => () => viewUrl && URL.revokeObjectURL(viewUrl), [viewUrl]);
  // Opened from a row below it: brought into sight
  const viewerRef = useRef(null);
  useEffect(() => {
    if (viewUrl) viewerRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [viewUrl]);
  const [roomLimits, setRoomLimits] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [previewLines, setPreviewLines] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [updatedRows, setUpdatedRows] = useState([]);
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
      action: row.lockedAction || rowActions[row.key] || row.action,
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
    const before = getRoomOverridesSnapshot();
    const limits = (nextRoomLimits || []).map((lim) => ({
      ...lim,
      previous: before[String(lim.year)]?.[lim.accountType] ?? null,
    }));
    setRoomLimits(limits);
    for (const lim of limits) {
      setRoomOverride(lim.year, lim.accountType, lim.amount);
    }
    setWarnings(nextWarnings || []);
    setPreviewLines(nextPreview || []);
    setErrorMsg('');
    setSuccessMsg('');
    setUpdatedRows([]);
  };

  // A document of a spousal RRSP (one you pay into for your spouse) that may not say so: its
  // RRSP rows named spousal. They count toward your room all the same
  const [spousalUpload, setSpousalUpload] = useState(false);
  // Unticked each time the window opens: ticked for one upload only
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSpousalUpload(false);
  }
  // Rows the box named spousal keep what they said before (_ownDescription), so unticking it
  // gives them back
  const markSpousal = (rows, on) =>
    rows.map((r) => {
      if (!on) {
        if (!('_ownDescription' in r)) return r;
        const { _ownDescription, ...rest } = r;
        return { ...rest, description: _ownDescription };
      }
      // Only what a file gave: a row typed in says its own kind
      if (r.accountType !== 'RRSP' || r.source === 'manual') return r;
      // A receipt that says which plan it is (its spouse contributor box) keeps it
      if (r.planKnown) return r;
      if (/\bspousal\b/i.test(r.description || '')) return r;
      return {
        ...r,
        _ownDescription: r.description || '',
        description: r.description
          ? r.description.replace(/^RRSP\b/, 'Spousal RRSP')
          : 'Spousal RRSP',
      };
    });
  const asSpousal = (rows) => markSpousal(rows, spousalUpload);
  // Ticked or unticked once the files are read: the rows in the preview follow
  const changeSpousalUpload = (on) => {
    setSpousalUpload(on);
    setCandidateRows((rows) => markSpousal(rows, on));
  };
  // How far a screenshot has been read, 0-100, while it is
  const [photoProgress, setPhotoProgress] = useState(null);
  // One file read on this device or on the server: its rows, warnings and what else it gives
  const readOneFile = async (file) => {
    if (isSample && file.name.toLowerCase().endsWith('.pdf')) {
      throw new Error('Sign in to upload binary PDFs, or use Paste text in preview mode.');
    }

    // A screenshot or photo (a plan's contribution history, a receipt): read on this device
    if (isPhotoFile(file)) {
      if (!isReadablePhoto(file)) {
        throw new Error('This photo type cannot be read here. Save it as a PNG or JPEG and try again.');
      }
      setPhotoProgress(0);
      const text = await readPhotoText(file, { onProgress: setPhotoProgress });
      setPhotoProgress(null);
      const parsed = parseCraDocumentText(text, { fileName: file.name, sourceKind: 'screenshot' });
      // A plan's app may not name its broker: the one your receipts come from, when there is one
      const brokers = contributionBrokerages(savedEntries);
      if (brokers.length === 1) {
        parsed.rows = parsed.rows.map((row) =>
          row.institution && !/^(rrsp receipt|pension plan)$/i.test(row.institution)
            ? row
            : { ...row, institution: brokers[0] }
        );
      }
      const soFar = parsed.rows.some((r) => /\bso far\b/i.test(r.description || ''));
      return {
        rows: asSpousal(parsed.rows),
        label: `${parsed.documentLabel} (screenshot)`,
        warnings: [
          ...parsed.warnings,
          'Read from a screenshot: check each amount and year against it before saving. It counts toward your room, and shows as not verified until you upload the tax receipt.',
          ...(soFar
            ? [
                'A total so far includes January and February, which count for the year before and are on its first-60-days receipt. If you upload that receipt, change the amount here to what went in from March.',
              ]
            : []),
        ],
        previewLines: parsed.previewLines,
        roomLimits: parsed.roomLimits,
      };
    }

    if (file.name.toLowerCase().endsWith('.txt')) {
      const text = await file.text();
      const parsed = parseCraDocumentText(text, { fileName: file.name, sourceKind: 'cra_text' });
      return {
        rows: parsed.rows,
        label: parsed.documentLabel,
        warnings: parsed.warnings,
        previewLines: parsed.previewLines,
        roomLimits: parsed.roomLimits,
      };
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
    return {
      rows: asSpousal(json.rows || []),
      label: json.documentLabel,
      pageCount: json.pageCount,
      warnings: json.warnings || [],
      previewLines: json.previewLines || [],
      roomLimits: json.roomLimits || [],
    };
  };

  // One file or several (receipts of a year, say), shown together in one preview
  const handlePdfSelect = async (input) => {
    const files = (Array.isArray(input) ? input : [input]).filter(Boolean);
    if (files.length === 0) return;
    showFiles(files);
    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    setUpdatedRows([]);

    try {
      if (files.length === 1) {
        const one = await readOneFile(files[0]);
        applyParsedCandidates(
          one.rows,
          { label: one.label, fileName: files[0].name, pageCount: one.pageCount },
          one.warnings,
          one.previewLines,
          one.roomLimits
        );
        return;
      }
      const read = [];
      const failed = [];
      for (const file of files) {
        try {
          read.push({ file, ...(await readOneFile(file)) });
        } catch (err) {
          failed.push(`${file.name}: ${err?.message || 'could not be read'}`);
        }
      }
      if (read.length === 0) throw new Error(failed.join(' '));
      applyParsedCandidates(
        read.flatMap((one, fileIndex) =>
          (one.rows || []).map((row) => ({ ...row, fileIndex }))
        ),
        {
          label: [...new Set(read.map((one) => one.label).filter(Boolean))].join(', '),
          fileName: `${read.length} files`,
        },
        [
          ...failed.map((note) => `Not read: ${note}`),
          ...new Set(read.flatMap((one) => one.warnings || [])),
        ],
        read.flatMap((one) => one.previewLines || []),
        read.flatMap((one) => one.roomLimits || [])
      );
    } catch (err) {
      setErrorMsg(err?.message || 'Could not process CRA file.');
    } finally {
      setBusy(false);
      setPhotoProgress(null);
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

    const key = `${manualDraft.accountType}::${yr}`;
    if (
      reconciliation.rows.some((row) => row.key === key && row.craFinal) ||
      savedEntries.some((entry) => isCraFinalEntry(entry) && `${entry.accountType}::${entry.taxYear}` === key)
    ) {
      setErrorMsg(
        `A CRA document already gives your ${yr} ${manualDraft.accountType} total, so it can't be changed by hand.`
      );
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
    setUpdatedRows([]);
    setManualDraft((prev) => ({ ...prev, amount: '', withdrawals: '0', description: '' }));
  };

  const updateRowField = (rowKey, field, value) => {
    setCandidateRows((prev) => {
      const oldYr = Number(rowKey.split('::')[1]);
      // Coalesce any existing candidates matching the group into updated row values
      const inRow = (c) => candidateKey(c) === rowKey || candidateKey(c, false) === rowKey;
      const inGroup = prev.filter(inRow);
      const matching = inGroup.some((c) => c.craFinal)
        ? inGroup.filter((c) => c.craFinal)
        : inGroup;
      const others = prev.filter((c) => !inRow(c));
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
    setCandidateRows((prev) =>
      prev.filter((c) => candidateKey(c) !== rowKey && candidateKey(c, false) !== rowKey)
    );
  };

  const handleSaveReconciled = async () => {
    const toSave = reconciliation.rows.filter((r) => r.action !== 'skip');
    if (toSave.length === 0) {
      setErrorMsg('No rows selected to save (change at least one action from Skip to Replace auto or Add to auto).');
      return;
    }

    setBusy(true);
    setErrorMsg('');
    setSuccessMsg('');
    setUpdatedRows([]);

    const craRows = toSave.filter((r) => r.craFinal);
    const payloadEntries = toSave.map((r) => ({
      accountType: r.accountType,
      taxYear: r.taxYear,
      amount: r.amount,
      withdrawals: r.withdrawals,
      currency: r.currency || displayCurrency,
      mode: r.action === 'override' ? 'override' : 'additive',
      // Only a total the CRA states is saved as a CRA replacement, since that one always wins.
      source:
        !r.craFinal && r.action === 'override' && r.source !== 'manual' && r.source !== 'screenshot'
          ? 'csv'
          : r.source || 'manual',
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
        setUpdatedRows(craRows);
        setSpousalUpload(false);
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
      setUpdatedRows(craRows);
      // The next upload is taken as your own again until the box is ticked for it
      setSpousalUpload(false);
      showFiles([]);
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
      title={(KINDS[kind] || KINDS.any).title}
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
                contribution totals. A screenshot is read on this device and never sent. Any
                9-digit SIN is redacted automatically and the file is never stored.
              </span>
            </div>

            {KINDS[kind]?.note && <p className={styles.kindNote}>{KINDS[kind].note}</p>}
            {kind !== 'cra' && (
            <label className={styles.spousalToggle}>
              <input
                type="checkbox"
                checked={spousalUpload}
                onChange={(e) => changeSpousalUpload(e.target.checked)}
              />
              <span>
                Spousal RRSP: a receipt or screenshot of the RRSP you pay into for your spouse.
                It counts toward your room.
              </span>
            </label>
            )}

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
                handlePdfSelect([...(e.dataTransfer?.files || [])]);
              }}
            >
              <Upload size={22} />
              <div className={styles.dropTitle}>
                {photoProgress !== null
                  ? `Reading screenshot… ${Math.round(photoProgress)}%`
                  : busy
                    ? 'Reading the PDF...'
                    : (KINDS[kind] || KINDS.any).drop}
              </div>
              <div className={styles.dropSub}>
                Supports CRA Notice of Assessment (NOA), CRA TFSA Transaction Summary, CRA RRSP
                Contribution Receipts (incl. First 60 Days), T4FHSA / FHSA Statements, and
                Wealthsimple / Questrade / group RRSP (such as Manulife) tax receipts (.pdf or
                .txt, max 5 MB), and screenshots of a receipt or of a plan&apos;s contribution
                history (.png or .jpg).
              </div>
              <input
                ref={pdfInputRef}
                type="file"
                multiple
                accept={(KINDS[kind] || KINDS.any).accept}
                className={styles.fileInput}
                onChange={(e) => {
                  handlePdfSelect([...(e.target.files || [])]);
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
                Parse CRA text
              </Button>
            </div>
          </div>
        )}

        {activeTab === 'manual' && (
          <form className={styles.wrap} onSubmit={handleAddManualRow}>
            <div className={styles.manualGrid}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="manual-acct-type">
                  Account type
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
                  Tax year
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
                  Contribution amount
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
                <span>Add to reconciliation table</span>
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

        {docMeta && fileViews.length > 0 && (
          <div className={styles.fileViews}>
            {fileViews.map((view, i) => (
              <button
                key={`${i}-${view.name}`}
                type="button"
                className={`${styles.fileViewBtn} ${viewing === i ? styles.fileViewOn : ''}`}
                aria-pressed={viewing === i}
                onClick={() => setViewing(viewing === i ? null : i)}
              >
                <Eye size={13} />
                {fileViews.length > 1 ? `${i + 1}. ${view.name}` : `View ${view.name}`}
              </button>
            ))}
          </div>
        )}
        {docMeta && fileViews[viewing] && viewUrl && (
          <div ref={viewerRef} className={styles.fileViewer}>
            <div className={styles.rowBetween}>
              <span className={styles.fileViewerName}>{fileViews[viewing].name}</span>
              <span className={styles.fileViewerLinks}>
                <a href={viewUrl} target="_blank" rel="noreferrer">
                  Open in a new tab
                </a>
                <button type="button" onClick={() => setViewing(null)}>
                  Close
                </button>
              </span>
            </div>
            {fileViews[viewing].image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={viewUrl} alt={`Receipt ${fileViews[viewing].name}`} />
            ) : (
              <iframe src={viewUrl} title={`Receipt ${fileViews[viewing].name}`} />
            )}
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
                  setRoomOverride(lim.year, lim.accountType, lim.previous);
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
        {successMsg && (
          <div className={styles.successBanner} role="status">
            {updatedRows.length > 0 ? (
              <>
                <strong>Updated to your CRA amounts</strong>
                <ul className={styles.updatedList}>
                  {updatedRows.map((row) => (
                    <li key={row.key} className="tabular-nums">
                      {row.taxYear} {row.accountType}: {formatCurrency(row.amount, displayCurrency)}{' '}
                      {row.status === 'mismatch'
                        ? `(was ${formatCurrency(row.autoAmount, displayCurrency)})`
                        : row.status === 'matched'
                          ? '(already matched)'
                          : '(added)'}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              successMsg
            )}
          </div>
        )}

        {reconciliation.rows.length > 0 && (
          <div className={styles.wrap}>
            <div className={styles.summaryRow}>
              <Badge tone="neutral">
                {reconciliation.summary.totalRows}{' '}
                {reconciliation.summary.totalRows === 1 ? 'row' : 'rows'} to validate
              </Badge>
              {reconciliation.summary.newCount > 0 && (
                <Badge tone="blue">{reconciliation.summary.newCount} New / prior year</Badge>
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

            {reconciliation.rows
              .filter((row) => row.craFinal && row.status === 'mismatch' && !row.alreadySaved)
              .map((row) => (
                <div key={`cra-${row.key}`} className={styles.warningBanner}>
                  {row.taxYear} {row.accountType}: your brokerages show{' '}
                  {formatCurrency(row.autoAmount, displayCurrency)} contributed, and the CRA shows{' '}
                  {formatCurrency(row.amount, displayCurrency)}. The app will use the CRA amount.
                </div>
              ))}

            {/* A receipt saved before: not added twice */}
            {reconciliation.rows.some((row) => row.duplicate) && (
              <div className={styles.infoBanner}>
                {reconciliation.rows.filter((row) => row.duplicate).length === 1
                  ? 'One amount here is already saved (or proved by your saved receipts), so it is not added again.'
                  : `${reconciliation.rows.filter((row) => row.duplicate).length} amounts here are already saved (or proved by your saved receipts), so they are not added again.`}
              </div>
            )}
            {/* A screenshot's period that receipts prove: not added, but checked against them */}
            {reconciliation.rows
              .filter(
                (row) =>
                  row.receiptsTotal !== null &&
                  row.receiptsTotal !== undefined &&
                  Math.abs(row.receiptsTotal - row.amount) >= 0.01
              )
              .map((row) => (
                <div key={`proved-${row.key}`} className={styles.warningBanner}>
                  {row.description}: the screenshot shows{' '}
                  {formatCurrency(row.amount, displayCurrency)}, and your saved receipts for it add up
                  to {formatCurrency(row.receiptsTotal, displayCurrency)}. The receipts are kept. If
                  one of them is marked own or spousal by mistake, delete it in Upload history and
                  upload it again with the spousal box set right.
                </div>
              ))}

            {/* A year the CRA already gave the total for: a receipt changes nothing there */}
            {[
              ...new Set(
                reconciliation.rows
                  .filter((row) => row.recordOnly && !row.alreadySaved)
                  .map((row) => `${row.taxYear} ${row.accountType}`)
              ),
            ].map((label) => (
              <div key={`kept-${label}`} className={styles.infoBanner}>
                Your {label} room already comes from your CRA document, which counts every
                contribution of that year. This receipt is saved as a record of where it went (and
                as proof), and does not change the room.
              </div>
            ))}

            <div className={`${styles.tableWrap} ${styles.historyDesktopTable}`}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Tax year</th>
                    <th className={styles.numCol}>Auto synced</th>
                    <th className={styles.numCol}>Document / Manual</th>
                    <th className={styles.numCol}>Difference</th>
                    <th>Status</th>
                    <th>Action</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {reconciliation.rows.map((row) => {
                    const badge = statusBadge(row);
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
                            <option value="RPP">RPP (pension plan)</option>
                          </select>
                          {/* Where it is from, and which receipt it is (own or spousal, period) */}
                          {(row.institution || row.description) && (
                            <span className={styles.rowFrom}>
                              {[row.institution, row.description].filter(Boolean).join(' · ')}
                            </span>
                          )}
                          {fileOfRow(row) !== null && (
                            <button
                              type="button"
                              className={styles.rowViewBtn}
                              onClick={() => setViewing(fileOfRow(row))}
                            >
                              <Eye size={12} />{' '}
                              {fileViews.length > 1
                                ? `Receipt ${fileOfRow(row) + 1}`
                                : 'View receipt'}
                            </button>
                          )}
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
                          {row.lockedAction ? (
                            <span className={styles.craAction}>
                              {row.duplicate
                                ? 'Already saved'
                                : row.alreadySaved
                                ? 'Already updated'
                                : row.recordOnly
                                  ? 'Save as a record'
                                  : row.craFinal
                                  ? 'CRA amount is used'
                                  : 'Not needed: CRA total'}
                            </span>
                          ) : (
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
                              <option value="override">Replace auto</option>
                              <option value="additive">Add to auto</option>
                              <option value="skip">Skip</option>
                            </select>
                          )}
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
                const badge = statusBadge(row);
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
                    {(row.institution || row.description || fileOfRow(row) !== null) && (
                      <div className={styles.historyCardNotes}>
                        {[row.institution, row.description].filter(Boolean).join(' · ')}
                        {fileOfRow(row) !== null && (
                          <button
                            type="button"
                            className={styles.rowViewBtn}
                            onClick={() => setViewing(fileOfRow(row))}
                          >
                            <Eye size={12} />{' '}
                            {fileViews.length > 1 ? `Receipt ${fileOfRow(row) + 1}` : 'View receipt'}
                          </button>
                        )}
                      </div>
                    )}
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
                        <span className={styles.stagedFieldLabel}>Tax year</span>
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
                        {row.lockedAction ? (
                          <span className={styles.craAction}>
                            {row.duplicate
                                ? 'Already saved'
                                : row.alreadySaved
                                ? 'Already updated'
                                : row.recordOnly
                                  ? 'Save as a record'
                                  : row.craFinal
                                  ? 'CRA amount is used'
                                  : 'Not needed: CRA total'}
                          </span>
                        ) : (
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
                            <option value="override">Replace auto</option>
                            <option value="additive">Add to auto</option>
                            <option value="skip">Skip</option>
                          </select>
                        )}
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
                Clear staged rows
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={busy || actionableCount === 0}
                onClick={handleSaveReconciled}
              >
                {busy
                  ? 'Saving...'
                  : actionableCount === 0 && reconciliation.rows.every((r) => r.alreadySaved)
                    ? reconciliation.rows.every((r) => r.duplicate)
                      ? 'Already saved'
                      : 'Already up to date'
                    : reconciliation.rows.every((r) => r.recordOnly || r.alreadySaved)
                    ? `Save as a record (${actionableCount})`
                    : reconciliation.rows.some((r) => r.craFinal)
                    ? `Update to CRA amounts (${actionableCount})`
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
              Saved CRA &amp; Manual Entries ({savedEntries.length})
            </div>
            {savedEntries.length === 0 ? (
              <div className={styles.warningBanner}>
                No documents or manual contribution entries saved yet.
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
                            <Badge tone={isCraFinalEntry(entry) ? 'emerald' : entry.mode === 'override' ? 'amber' : 'blue'}>
                              {isCraFinalEntry(entry) ? 'CRA total' : entry.mode === 'override' ? 'Replace auto' : 'Add to auto'}
                            </Badge>
                          </td>
                          <td>
                            {SOURCE_LABELS[entry.source] || entry.source}
                            <ProofBadge entry={entry} />
                          </td>
                          <td>{[entry.institution, entry.description].filter(Boolean).join(' · ') || '—'}</td>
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
                          {[entry.institution, entry.description].filter(Boolean).join(' · ')}
                        </div>
                      )}
                      <div className={styles.historyCardBottom}>
                        <div className={styles.historyCardMeta}>
                          <span>{SOURCE_LABELS[entry.source] || entry.source}</span>
                          <ProofBadge entry={entry} />
                          <span>·</span>
                          <span className="tabular-nums">
                            {entry.createdAt ? formatShortDate(entry.createdAt) : '—'}
                          </span>
                          <Badge tone={isCraFinalEntry(entry) ? 'emerald' : entry.mode === 'override' ? 'amber' : 'blue'}>
                            {isCraFinalEntry(entry) ? 'CRA total' : entry.mode === 'override' ? 'Replace auto' : 'Add to auto'}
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
