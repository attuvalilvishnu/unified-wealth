'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  FileText,
  Loader2,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { createClient } from '@/lib/supabase/client';
import { buildRegisteredContributions } from '@/lib/portfolio/contributions';
import {
  buildContributionRoom,
  getRoomOverridesServerSnapshot,
  getRoomOverridesSnapshot,
  getRrspDollarLimit,
  FHSA_ANNUAL_LIMIT,
  subscribeRoomOverrides,
} from '@/lib/portfolio/contributionLimits';
import { calculateCanadianTax, PROVINCES } from '@/lib/tax/canadianTax';
import { parseTaxDocumentText } from '@/lib/tax/t4Parser';
import { formatCurrency } from '@/utils/format';
import styles from './TaxCalculatorClient.module.css';

function toInputStr(val) {
  if (val === null || val === undefined || val === '') return '';
  const num = Number(val);
  return Number.isFinite(num) ? String(Math.round(num * 100) / 100) : '';
}

const TAX_DRAFT_STORAGE_KEY = 'uw_tax_calculator_drafts_v1';

function readLocalDrafts() {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(TAX_DRAFT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalDrafts(drafts) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TAX_DRAFT_STORAGE_KEY, JSON.stringify(drafts));
  } catch {
    // Ignore storage quota errors
  }
}

function mergeDraftStores(serverDrafts, localDrafts) {
  const merged = { ...(serverDrafts && typeof serverDrafts === 'object' ? serverDrafts : {}) };
  for (const [yr, localVal] of Object.entries(localDrafts || {})) {
    if (!localVal || typeof localVal !== 'object') continue;
    const srvVal = merged[yr];
    if (!srvVal || Number(localVal.updatedAt || 0) >= Number(srvVal.updatedAt || 0)) {
      merged[yr] = localVal;
    }
  }
  return merged;
}

export function TaxCalculatorClient({
  accounts = [],
  transactions = [],
  contributionEntries = [],
  fxRate = null,
  initialSavedDrafts = null,
}) {
  const currentYear = new Date().getFullYear();
  const fileInputRef = useRef(null);

  const syncedSummary = useMemo(
    () =>
      buildRegisteredContributions({
        accounts,
        transactions,
        manualEntries: contributionEntries,
        fxRate,
      }),
    [accounts, transactions, contributionEntries, fxRate]
  );

  const [taxYear, setTaxYear] = useState(currentYear);

  const roomOverrides = useSyncExternalStore(
    subscribeRoomOverrides,
    getRoomOverridesSnapshot,
    getRoomOverridesServerSnapshot
  );

  const roomByType = useMemo(() => {
    const rows = buildContributionRoom({
      contributions: syncedSummary,
      today: new Date(`${taxYear}-06-15T12:00:00Z`),
      overrides: roomOverrides,
      fxRate,
      targetCurrency: 'CAD',
    });
    const map = {};
    for (const r of rows) {
      map[r.accountType] = r;
    }
    return map;
  }, [syncedSummary, taxYear, roomOverrides, fxRate]);

  const rrspLimit = Number(roomByType.RRSP?.limit ?? roomByType.RRSP?.estimatedLimit ?? getRrspDollarLimit(taxYear));
  const fhsaLimit = Number(roomByType.FHSA?.limit ?? roomByType.FHSA?.estimatedLimit ?? FHSA_ANNUAL_LIMIT);

  const [savedDrafts, setSavedDrafts] = useState(() =>
    mergeDraftStores(initialSavedDrafts, readLocalDrafts())
  );
  const initialDraft = savedDrafts[String(currentYear)] || null;

  // Extract RRSP, FHSA, TFSA, RESP for the selected taxYear from synced + CRA/manual contributions
  const syncedByType = useMemo(() => {
    const map = { RRSP: 0, FHSA: 0, TFSA: 0, RESP: 0 };
    const yrKey = String(taxYear);
    for (const group of syncedSummary.byType || []) {
      const regType = group.accountType;
      if (regType in map) {
        map[regType] = Number(group.byYearMap?.[yrKey]?.contributions || 0);
      }
    }
    return map;
  }, [syncedSummary, taxYear]);

  const [province, setProvince] = useState(initialDraft?.province || 'ON');

  // T4 Slip Fields
  const [employmentIncome, setEmploymentIncome] = useState(
    initialDraft?.employmentIncome ?? '95000'
  );
  const [taxDeducted, setTaxDeducted] = useState(initialDraft?.taxDeducted ?? '21500');
  const [cppPaid, setCppPaid] = useState(initialDraft?.cppPaid ?? '4034');
  const [eiPaid, setEiPaid] = useState(initialDraft?.eiPaid ?? '1077');
  const [rppContributions, setRppContributions] = useState(
    initialDraft?.rppContributions ?? '0'
  );
  const [unionDues, setUnionDues] = useState(initialDraft?.unionDues ?? '0');

  // Contributions & Additional Deductions (pre-filled from saved draft or synced RRSP/FHSA)
  const [rrspContribution, setRrspContribution] = useState(
    () => initialDraft?.rrspContribution ?? toInputStr(syncedByType.RRSP)
  );
  const [fhsaContribution, setFhsaContribution] = useState(
    () => initialDraft?.fhsaContribution ?? toInputStr(syncedByType.FHSA)
  );
  const [childCareExpenses, setChildCareExpenses] = useState(
    initialDraft?.childCareExpenses ?? '0'
  );
  const [wfhExpenses, setWfhExpenses] = useState(initialDraft?.wfhExpenses ?? '0');
  const [spouseTuitionTransfer, setSpouseTuitionTransfer] = useState(
    initialDraft?.spouseTuitionTransfer ?? '0'
  );
  const [otherDeductions, setOtherDeductions] = useState(
    initialDraft?.otherDeductions ?? '0'
  );
  const [donations, setDonations] = useState(initialDraft?.donations ?? '0');
  const [otherIncome, setOtherIncome] = useState(initialDraft?.otherIncome ?? '0');
  const [whatIfExtraRrsp, setWhatIfExtraRrsp] = useState(
    Number(initialDraft?.whatIfExtraRrsp || 0)
  );
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const didMountRef = useRef(false);

  // T4 Upload / Paste State
  const [showPaste, setShowPaste] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parseStatus, setParseStatus] = useState('');
  const [parseError, setParseError] = useState('');
  const [parseWarnings, setParseWarnings] = useState([]);

  const currentDraftPayload = useMemo(
    () => ({
      province,
      employmentIncome,
      taxDeducted,
      cppPaid,
      eiPaid,
      rppContributions,
      unionDues,
      rrspContribution,
      fhsaContribution,
      childCareExpenses,
      wfhExpenses,
      spouseTuitionTransfer,
      otherDeductions,
      donations,
      otherIncome,
      whatIfExtraRrsp,
    }),
    [
      province,
      employmentIncome,
      taxDeducted,
      cppPaid,
      eiPaid,
      rppContributions,
      unionDues,
      rrspContribution,
      fhsaContribution,
      childCareExpenses,
      wfhExpenses,
      spouseTuitionTransfer,
      otherDeductions,
      donations,
      otherIncome,
      whatIfExtraRrsp,
    ]
  );

  // Auto-save current year's draft to localStorage on edits so user can resume immediately
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    const existing = readLocalDrafts();
    const next = {
      ...existing,
      [String(taxYear)]: { ...currentDraftPayload, updatedAt: Date.now() },
    };
    writeLocalDrafts(next);
  }, [taxYear, currentDraftPayload]);

  const applyDraftForYear = (yr, draftsMap) => {
    const yrKey = String(yr);
    const saved = draftsMap?.[yrKey];
    if (saved) {
      if (saved.province) setProvince(saved.province);
      if (saved.employmentIncome !== undefined) setEmploymentIncome(saved.employmentIncome);
      if (saved.taxDeducted !== undefined) setTaxDeducted(saved.taxDeducted);
      if (saved.cppPaid !== undefined) setCppPaid(saved.cppPaid);
      if (saved.eiPaid !== undefined) setEiPaid(saved.eiPaid);
      if (saved.rppContributions !== undefined) setRppContributions(saved.rppContributions);
      if (saved.unionDues !== undefined) setUnionDues(saved.unionDues);
      if (saved.rrspContribution !== undefined) setRrspContribution(saved.rrspContribution);
      if (saved.fhsaContribution !== undefined) setFhsaContribution(saved.fhsaContribution);
      if (saved.childCareExpenses !== undefined) setChildCareExpenses(saved.childCareExpenses);
      if (saved.wfhExpenses !== undefined) setWfhExpenses(saved.wfhExpenses);
      if (saved.spouseTuitionTransfer !== undefined) {
        setSpouseTuitionTransfer(saved.spouseTuitionTransfer);
      }
      if (saved.otherDeductions !== undefined) setOtherDeductions(saved.otherDeductions);
      if (saved.donations !== undefined) setDonations(saved.donations);
      if (saved.otherIncome !== undefined) setOtherIncome(saved.otherIncome);
      if (saved.whatIfExtraRrsp !== undefined) setWhatIfExtraRrsp(Number(saved.whatIfExtraRrsp) || 0);
      return;
    }

    for (const group of syncedSummary.byType || []) {
      if (group.accountType === 'RRSP') {
        setRrspContribution(toInputStr(group.byYearMap?.[yrKey]?.contributions || 0));
      } else if (group.accountType === 'FHSA') {
        setFhsaContribution(toInputStr(group.byYearMap?.[yrKey]?.contributions || 0));
      }
    }
  };

  const handleTaxYearChange = (nextYear) => {
    const nextDrafts = {
      ...savedDrafts,
      [String(taxYear)]: { ...currentDraftPayload, updatedAt: Date.now() },
    };
    setSavedDrafts(nextDrafts);
    writeLocalDrafts(nextDrafts);
    setTaxYear(nextYear);
    applyDraftForYear(nextYear, nextDrafts);
  };

  const handleSaveDraft = async () => {
    setSaving(true);
    setSaveNotice('');
    const nextDrafts = {
      ...savedDrafts,
      [String(taxYear)]: { ...currentDraftPayload, updatedAt: Date.now() },
    };
    setSavedDrafts(nextDrafts);
    writeLocalDrafts(nextDrafts);
    try {
      const supabase = createClient();
      if (supabase) {
        const { error } = await supabase.auth.updateUser({
          data: { uwTaxDrafts: nextDrafts },
        });
        if (error) {
          setSaveNotice('Saved locally (sync failed).');
          return;
        }
      }
      setSaveNotice('Saved ✓');
    } catch {
      setSaveNotice('Saved locally.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearSavedDraft = async () => {
    const nextDrafts = { ...savedDrafts };
    delete nextDrafts[String(taxYear)];
    setSavedDrafts(nextDrafts);
    writeLocalDrafts(nextDrafts);
    setEmploymentIncome('95000');
    setTaxDeducted('21500');
    setCppPaid('4034');
    setEiPaid('1077');
    setRppContributions('0');
    setUnionDues('0');
    setChildCareExpenses('0');
    setWfhExpenses('0');
    setSpouseTuitionTransfer('0');
    setOtherDeductions('0');
    setDonations('0');
    setOtherIncome('0');
    setWhatIfExtraRrsp(0);
    setRrspContribution(toInputStr(syncedByType.RRSP));
    setFhsaContribution(toInputStr(syncedByType.FHSA));
    setSaveNotice('Cleared saved draft');
    try {
      const supabase = createClient();
      if (supabase) {
        await supabase.auth.updateUser({ data: { uwTaxDrafts: nextDrafts } });
      }
    } catch {
      // Ignore network errors when clearing remote draft
    }
  };

  const applyParsedDocument = (parsed, sourceLabel) => {
    const b = parsed?.boxes || {};
    const r = parsed?.receipts || {};
    if (b.box14 !== null && b.box14 !== undefined) setEmploymentIncome(toInputStr(b.box14));
    if (b.box22 !== null && b.box22 !== undefined) setTaxDeducted(toInputStr(b.box22));
    const totalCpp = (Number(b.box16) || 0) + (Number(b.box16a) || 0);
    if (b.box16 !== null || b.box16a !== null) setCppPaid(toInputStr(totalCpp));
    if (b.box18 !== null && b.box18 !== undefined) setEiPaid(toInputStr(b.box18));
    if (b.box20 !== null && b.box20 !== undefined) setRppContributions(toInputStr(b.box20));
    if (b.box44 !== null && b.box44 !== undefined) setUnionDues(toInputStr(b.box44));

    if (r.rrsp !== null && r.rrsp !== undefined) setRrspContribution(toInputStr(r.rrsp));
    if (r.fhsa !== null && r.fhsa !== undefined) setFhsaContribution(toInputStr(r.fhsa));
    if (r.childCare !== null && r.childCare !== undefined) setChildCareExpenses(toInputStr(r.childCare));
    if (r.wfh !== null && r.wfh !== undefined) setWfhExpenses(toInputStr(r.wfh));
    if (r.tuition !== null && r.tuition !== undefined) {
      setSpouseTuitionTransfer(toInputStr(Math.min(5000, Number(r.tuition))));
    }
    if (r.donations !== null && r.donations !== undefined) setDonations(toInputStr(r.donations));

    if (parsed?.taxYear) handleTaxYearChange(parsed.taxYear);
    setParseWarnings((prev) => [
      ...prev,
      ...(Array.isArray(parsed?.warnings) ? parsed.warnings : []),
    ]);
    if (parsed?.detectedCount > 0) {
      const label = parsed?.docType && parsed.docType !== 'unknown' ? `${parsed.docType} · ` : '';
      return `${label}${parsed.detectedCount} field(s) from ${sourceLabel}`;
    }
    return null;
  };

  const handleFileChange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setParsing(true);
    setParseError('');
    setParseStatus('');
    setParseWarnings([]);

    try {
      const summaries = [];
      for (const file of files) {
        const formData = new FormData();
        formData.append('file', file);
        const res = await fetch('/api/tax/parse-t4', {
          method: 'POST',
          body: formData,
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          setParseError(json?.error || `Failed to parse ${file.name} (${res.status}).`);
          continue;
        }
        const summary = applyParsedDocument(json, file.name);
        if (summary) summaries.push(summary);
      }
      if (summaries.length > 0) {
        setParseStatus(`Extracted: ${summaries.join(' | ')}`);
      }
    } catch {
      setParseError('Network error while parsing tax document.');
    } finally {
      setParsing(false);
      e.target.value = '';
    }
  };

  const handleParseText = () => {
    setParseError('');
    setParseStatus('');
    setParseWarnings([]);
    const parsed = parseTaxDocumentText(pasteText);
    const summary = applyParsedDocument(parsed, 'pasted text');
    if (summary) setParseStatus(`Extracted: ${summary}`);
  };

  const handleResetSynced = () => {
    setRrspContribution(toInputStr(syncedByType.RRSP));
    setFhsaContribution(toInputStr(syncedByType.FHSA));
    setWhatIfExtraRrsp(0);
  };

  const taxResult = useMemo(
    () =>
      calculateCanadianTax({
        province,
        employmentIncome: Number(employmentIncome) || 0,
        otherIncome: Number(otherIncome) || 0,
        taxDeducted: Number(taxDeducted) || 0,
        cppPaid: Number(cppPaid) || 0,
        eiPaid: Number(eiPaid) || 0,
        rppContributions: Number(rppContributions) || 0,
        unionDues: Number(unionDues) || 0,
        rrspContribution: (Number(rrspContribution) || 0) + whatIfExtraRrsp,
        fhsaContribution: Number(fhsaContribution) || 0,
        childCareExpenses: Number(childCareExpenses) || 0,
        wfhExpenses: Number(wfhExpenses) || 0,
        spouseTuitionTransfer: Number(spouseTuitionTransfer) || 0,
        otherDeductions: Number(otherDeductions) || 0,
        donations: Number(donations) || 0,
      }),
    [
      province,
      employmentIncome,
      otherIncome,
      taxDeducted,
      cppPaid,
      eiPaid,
      rppContributions,
      unionDues,
      rrspContribution,
      whatIfExtraRrsp,
      fhsaContribution,
      childCareExpenses,
      wfhExpenses,
      spouseTuitionTransfer,
      otherDeductions,
      donations,
    ]
  );

  const effectiveRrspTotal = (Number(rrspContribution) || 0) + whatIfExtraRrsp;
  const effectiveFhsaTotal = Number(fhsaContribution) || 0;
  const rrspOverLimit = Math.max(0, effectiveRrspTotal - rrspLimit);
  const fhsaOverLimit = Math.max(0, effectiveFhsaTotal - fhsaLimit);

  const isRefund = taxResult.refundOrOwing >= 0;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleGroup}>
          <h1 className={styles.title}>Canadian Tax &amp; Refund Calculator</h1>
          <p className={styles.subtitle}>
            Estimate your tax refund or balance owing from your T4 slip and current-year RRSP,
            FHSA, and other deductions.
          </p>
        </div>

        <div className={styles.headerControls}>
          <select
            aria-label="Province or Territory"
            className={styles.selectPill}
            value={province}
            onChange={(e) => setProvince(e.target.value)}
          >
            {PROVINCES.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name} ({p.code})
              </option>
            ))}
          </select>
          <select
            aria-label="Tax Year"
            className={styles.selectPill}
            value={taxYear}
            onChange={(e) => handleTaxYearChange(Number(e.target.value))}
          >
            <option value={2025}>2025 Tax Year</option>
            <option value={2026}>2026 Tax Year</option>
          </select>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={saving}
            onClick={handleSaveDraft}
          >
            <Save size={14} />
            <span>{saving ? 'Saving…' : saveNotice || 'Save'}</span>
          </Button>
          {savedDrafts[String(taxYear)] && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleClearSavedDraft}
            >
              Reset
            </Button>
          )}
        </div>
      </header>

      <div className={styles.grid}>
        {/* Left Column: T4 Slip Upload + Boxes + Contributions */}
        <div className={styles.col}>
          <section className={styles.card} aria-label="T4 slip upload and income">
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>
                <FileText size={16} />
                <span>T4 Slip &amp; Income</span>
                {employmentIncome === '95000' && taxDeducted === '21500' && (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: 'var(--bg-surface-elevated)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    Sample Defaults
                  </span>
                )}
              </h2>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setShowPaste((v) => !v)}
              >
                {showPaste ? 'Hide Paste Text' : 'Paste Slip / Receipt Text'}
              </Button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.txt,application/pdf,text/plain"
              className={styles.fileInput}
              onChange={handleFileChange}
            />

            <button
              type="button"
              className={styles.dropzone}
              disabled={parsing}
              onClick={() => fileInputRef.current?.click()}
            >
              {parsing ? (
                <Loader2 size={20} style={{ color: 'var(--accent-emerald)' }} />
              ) : (
                <Upload size={20} style={{ color: 'var(--accent-emerald)' }} />
              )}
              <span className={styles.dropTitle}>
                {parsing ? 'Parsing tax documents…' : 'Upload T4 & Tax Receipts (PDF or TXT)'}
              </span>
              <span className={styles.dropSub}>
                Supports T4, T2200 (WFH), T2202 (Tuition), RRSP, FHSA, Child Care &amp; Donations
              </span>
            </button>

            {showPaste && (
              <div className={styles.pasteBox}>
                <textarea
                  className={styles.textarea}
                  placeholder="Paste text copied from your T4 PDF (e.g. Box 14 Employment income 95,000.00, Box 22 Income tax deducted 21,500.00)..."
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                />
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={!pasteText.trim()}
                  onClick={handleParseText}
                >
                  Extract T4 Boxes
                </Button>
              </div>
            )}

            {parseStatus && <div className={styles.bannerOk}>{parseStatus}</div>}
            {parseError && <div className={styles.bannerErr}>{parseError}</div>}
            {parseWarnings.map((w, idx) => (
              <div key={idx} className={styles.bannerWarn}>
                {w}
              </div>
            ))}

            <div className={styles.fieldsGrid}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Employment Income</span>
                  <span className={styles.boxTag}>Box 14</span>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={employmentIncome}
                    onChange={(e) => setEmploymentIncome(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Income Tax Deducted</span>
                  <span className={styles.boxTag}>Box 22</span>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={taxDeducted}
                    onChange={(e) => setTaxDeducted(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>CPP / CPP2 Paid</span>
                  <span className={styles.boxTag}>Box 16/16A</span>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={cppPaid}
                    onChange={(e) => setCppPaid(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>EI Premiums Paid</span>
                  <span className={styles.boxTag}>Box 18</span>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={eiPaid}
                    onChange={(e) => setEiPaid(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>RPP Contributions</span>
                  <span className={styles.boxTag}>Box 20</span>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={rppContributions}
                    onChange={(e) => setRppContributions(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Union Dues</span>
                  <span className={styles.boxTag}>Box 44</span>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={unionDues}
                    onChange={(e) => setUnionDues(e.target.value)}
                  />
                </div>
              </label>
            </div>
          </section>

          <section className={styles.card} aria-label="Registered contributions and deductions">
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>
                <ShieldCheck size={16} />
                <span>RRSP, FHSA &amp; Other Deductions</span>
              </h2>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleResetSynced}
                title="Restore RRSP and FHSA contributions from your synced accounts"
              >
                <RotateCcw size={13} />
                <span>Reset to Synced</span>
              </Button>
            </div>

            <div className={styles.syncedNote}>
              Pre-filled from your {taxYear} synced accounts &amp; CRA entries:{' '}
              <strong>RRSP {formatCurrency(syncedByType.RRSP, 'CAD')}</strong> ·{' '}
              <strong>FHSA {formatCurrency(syncedByType.FHSA, 'CAD')}</strong>
              {(syncedByType.TFSA > 0 || syncedByType.RESP > 0) && (
                <>
                  {' '}
                  (TFSA {formatCurrency(syncedByType.TFSA, 'CAD')} &amp; RESP{' '}
                  {formatCurrency(syncedByType.RESP, 'CAD')} are non-deductible)
                </>
              )}
            </div>

            {(rrspOverLimit > 0 || fhsaOverLimit > 0) && (
              <div
                className={styles.bannerErr}
                role="alert"
                style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}
              >
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  {rrspOverLimit > 0 && (
                    <div>
                      <strong>RRSP Over-Contribution:</strong>{' '}
                      {formatCurrency(effectiveRrspTotal, 'CAD')} exceeds your {taxYear} limit (
                      {formatCurrency(rrspLimit, 'CAD')}) by{' '}
                      <strong>{formatCurrency(rrspOverLimit, 'CAD')}</strong>. CRA charges
                      1%/month on excess over $2,000.
                    </div>
                  )}
                  {fhsaOverLimit > 0 && (
                    <div>
                      <strong>FHSA Over-Contribution:</strong>{' '}
                      {formatCurrency(effectiveFhsaTotal, 'CAD')} exceeds your {taxYear} limit (
                      {formatCurrency(fhsaLimit, 'CAD')}) by{' '}
                      <strong>{formatCurrency(fhsaOverLimit, 'CAD')}</strong>. CRA charges
                      1%/month on excess FHSA contributions.
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className={styles.fieldsGrid}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>RRSP Contributions</span>
                  {rrspOverLimit > 0 ? (
                    <Badge tone="red">Over Limit</Badge>
                  ) : (
                    <Badge tone="emerald">Deductible</Badge>
                  )}
                </span>
                <div
                  className={`${styles.inputWrap} ${
                    rrspOverLimit > 0 ? styles.inputWrapError : ''
                  }`}
                >
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={rrspContribution}
                    onChange={(e) => setRrspContribution(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>FHSA Contributions</span>
                  {fhsaOverLimit > 0 ? (
                    <Badge tone="red">Over Limit</Badge>
                  ) : (
                    <Badge tone="emerald">Deductible</Badge>
                  )}
                </span>
                <div
                  className={`${styles.inputWrap} ${
                    fhsaOverLimit > 0 ? styles.inputWrapError : ''
                  }`}
                >
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={fhsaContribution}
                    onChange={(e) => setFhsaContribution(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Child Care Expenses</span>
                  <Badge tone="emerald">Deductible</Badge>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={childCareExpenses}
                    onChange={(e) => setChildCareExpenses(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>WFH Expenses (T2200)</span>
                  <Badge tone="emerald">Deductible</Badge>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={wfhExpenses}
                    onChange={(e) => setWfhExpenses(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Spouse Tuition Transfer</span>
                  <span className={styles.boxTag}>Max $5,000 Fed</span>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max="5000"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={spouseTuitionTransfer}
                    onChange={(e) => setSpouseTuitionTransfer(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Other Income (Interest/Side)</span>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={otherIncome}
                    onChange={(e) => setOtherIncome(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Other Deductions</span>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={otherDeductions}
                    onChange={(e) => setOtherDeductions(e.target.value)}
                  />
                </div>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Charitable Donations</span>
                  <span className={styles.boxTag}>Tax Credit</span>
                </span>
                <div className={styles.inputWrap}>
                  <span className={styles.prefix}>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    className={`${styles.numberInput} tabular-nums`}
                    value={donations}
                    onChange={(e) => setDonations(e.target.value)}
                  />
                </div>
              </label>
            </div>
          </section>
        </div>

        {/* Right Column: Estimated Refund / Owing + Tax Savings + Breakdown */}
        <div className={styles.col}>
          <section
            className={`${styles.heroCard} ${!isRefund ? styles.heroCardOwing : ''}`}
            aria-label="Estimated refund or balance owing"
          >
            <span className={styles.heroLabel}>
              {isRefund ? 'Estimated Tax Refund' : 'Estimated Balance Owing'} ({taxYear} ·{' '}
              {province})
            </span>
            <span
              className={`${styles.heroValue} tabular-nums ${
                isRefund ? styles.positive : styles.negative
              }`}
            >
              {isRefund ? '+' : '-'}
              {formatCurrency(Math.abs(taxResult.refundOrOwing), 'CAD')}
            </span>
            {taxResult.rrspFhsaTaxSavings > 0 && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Your RRSP &amp; FHSA contributions save an estimated{' '}
                <strong className={styles.positive}>
                  {formatCurrency(taxResult.rrspFhsaTaxSavings, 'CAD')}
                </strong>{' '}
                in tax.
              </div>
            )}
          </section>

          <section className={styles.card} aria-label="What-if RRSP/FHSA contribution">
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>
                <Sparkles size={16} />
                <span>What-If Extra RRSP / FHSA</span>
              </h2>
              <Badge tone="emerald">+{formatCurrency(whatIfExtraRrsp, 'CAD')}</Badge>
            </div>
            <input
              type="range"
              aria-label="Extra RRSP or FHSA contribution"
              min="0"
              max="30000"
              step="250"
              className={styles.slider}
              value={whatIfExtraRrsp}
              onChange={(e) => setWhatIfExtraRrsp(Number(e.target.value))}
            />
            <div className={styles.dropSub}>
              Drag to see how contributing more before the deadline increases your refund.
            </div>
          </section>

          <section className={styles.card} aria-label="Tax rates and summary">
            <div className={styles.kpiGrid}>
              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Marginal Tax Rate</span>
                <span className={`${styles.kpiVal} tabular-nums`}>
                  {taxResult.marginalRatePct.toFixed(1)}%
                </span>
              </div>
              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Effective Tax Rate</span>
                <span className={`${styles.kpiVal} tabular-nums`}>
                  {taxResult.effectiveTaxRatePct.toFixed(1)}%
                </span>
              </div>
              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Taxable Income</span>
                <span className={`${styles.kpiVal} tabular-nums`}>
                  {formatCurrency(taxResult.taxableIncome, 'CAD')}
                </span>
              </div>
              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Net After-Tax</span>
                <span className={`${styles.kpiVal} tabular-nums`}>
                  {formatCurrency(taxResult.netAfterTaxIncome, 'CAD')}
                </span>
              </div>
            </div>

            <div className={styles.breakdownList}>
              <div className={styles.breakdownRow}>
                <span>Gross Income (T4 + Other)</span>
                <strong className="tabular-nums">
                  {formatCurrency(taxResult.grossIncome, 'CAD')}
                </strong>
              </div>
              <div className={styles.breakdownRow}>
                <span>Total Deductions (RRSP, FHSA, Child Care, RPP, Dues)</span>
                <strong className="tabular-nums">
                  -{formatCurrency(taxResult.totalDeductions, 'CAD')}
                </strong>
              </div>
              <div className={styles.breakdownRow}>
                <span>Federal Tax (after credits)</span>
                <strong className="tabular-nums">
                  {formatCurrency(taxResult.federalTax, 'CAD')}
                </strong>
              </div>
              <div className={styles.breakdownRow}>
                <span>Provincial Tax ({province})</span>
                <strong className="tabular-nums">
                  {formatCurrency(taxResult.provincialTax, 'CAD')}
                </strong>
              </div>
              <div className={styles.breakdownRow}>
                <span>Total Estimated Tax</span>
                <strong className="tabular-nums">
                  {formatCurrency(taxResult.totalTax, 'CAD')}
                </strong>
              </div>
              <div className={styles.breakdownRow}>
                <span>Tax Already Deducted (T4 Box 22)</span>
                <strong className="tabular-nums">
                  -{formatCurrency(taxResult.taxDeducted, 'CAD')}
                </strong>
              </div>
            </div>

            <p className={styles.disclaimer}>
              Estimate uses 2025/2026 Canadian federal and provincial brackets, Basic Personal
              Amount, Canada Employment Amount, and CPP/EI base credits. For official filing,
              verify with CRA / a tax professional.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
