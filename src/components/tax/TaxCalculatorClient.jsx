'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  FileText,
  Loader2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Upload,
} from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { PlanSheet } from '@/components/calculator/PlanSheet';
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

// Money box: shows 95,000 when idle, plain digits while typing
function MoneyInput({ value, onChange, error = false }) {
  const [focused, setFocused] = useState(false);
  const raw = value === null || value === undefined ? '' : String(value);
  const num = Number(raw);
  const shown =
    focused || raw === '' || !Number.isFinite(num)
      ? raw
      : num.toLocaleString('en-CA', { maximumFractionDigits: 2 });
  return (
    <div className={`${styles.inputWrap} ${error ? styles.inputWrapError : ''}`}>
      <span className={styles.prefix}>$</span>
      <input
        type="text"
        inputMode="decimal"
        className={`${styles.numberInput} tabular-nums`}
        value={shown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          const cleaned = e.target.value.replace(/[^0-9.]/g, '');
          const [whole, ...rest] = cleaned.split('.');
          onChange(rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole);
        }}
      />
    </div>
  );
}

// Whole dollars for everything but the refund itself
const dollars = (v) => formatCurrency(Math.round(Number(v) || 0), 'CAD', { decimals: 0 });
const minusDollars = (v) => (Math.round(Number(v) || 0) > 0 ? `-${dollars(v)}` : dollars(0));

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
    initialDraft?.employmentIncome ?? ''
  );
  const [taxDeducted, setTaxDeducted] = useState(initialDraft?.taxDeducted ?? '');
  const [cppPaid, setCppPaid] = useState(initialDraft?.cppPaid ?? '');
  const [eiPaid, setEiPaid] = useState(initialDraft?.eiPaid ?? '');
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
    setEmploymentIncome('');
    setTaxDeducted('');
    setCppPaid('');
    setEiPaid('');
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

  // The slider adds what's left of this year's room: FHSA first, then RRSP
  const fhsaRoomLeft = Math.max(0, fhsaLimit - (Number(fhsaContribution) || 0));
  const rrspRoomLeft = Math.max(0, rrspLimit - (Number(rrspContribution) || 0));
  const roomLeft = Math.floor(fhsaRoomLeft + rrspRoomLeft);
  const extra = Math.min(whatIfExtraRrsp, roomLeft);
  const extraFhsa = Math.min(extra, fhsaRoomLeft);
  const extraRrsp = extra - extraFhsa;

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
        rrspContribution: (Number(rrspContribution) || 0) + extraRrsp,
        fhsaContribution: (Number(fhsaContribution) || 0) + extraFhsa,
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
      extraRrsp,
      extraFhsa,
      fhsaContribution,
      childCareExpenses,
      wfhExpenses,
      spouseTuitionTransfer,
      otherDeductions,
      donations,
    ]
  );

  const effectiveRrspTotal = (Number(rrspContribution) || 0) + extraRrsp;
  const effectiveFhsaTotal = (Number(fhsaContribution) || 0) + extraFhsa;
  const rrspOverLimit = Math.max(0, effectiveRrspTotal - rrspLimit);
  const fhsaOverLimit = Math.max(0, effectiveFhsaTotal - fhsaLimit);

  const isRefund = taxResult.refundOrOwing >= 0;
  const refundText = `${isRefund ? '+' : '-'}${formatCurrency(Math.abs(taxResult.refundOrOwing), 'CAD')}`;


  const savedDraft = savedDrafts[String(taxYear)] || null;
  const unsaved = useMemo(() => {
    if (!savedDraft) return true;
    return Object.entries(currentDraftPayload).some(
      ([key, val]) => savedDraft[key] !== undefined && String(savedDraft[key]) !== String(val)
    );
  }, [savedDraft, currentDraftPayload]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const hasIncome = Number(employmentIncome) > 0 || Number(otherIncome) > 0;
  const closeSheet = useCallback(() => setSheetOpen(false), []);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleGroup}>
          <h1 className={styles.title}>Tax refund</h1>
          <p className={styles.subtitle}>
            See your refund or what you owe, from your T4 slip, RRSP, FHSA and other
            deductions.
          </p>
        </div>

        <div className={styles.headerControls}>
          <select
            aria-label="Province or territory"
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
            aria-label="Tax year"
            className={`${styles.selectPill} ${styles.yearPill}`}
            value={taxYear}
            onChange={(e) => handleTaxYearChange(Number(e.target.value))}
          >
            <option value={2025}>2025</option>
            <option value={2026}>2026</option>
          </select>
        </div>
      </header>

      <section
        className={`${styles.heroCard} ${!isRefund ? styles.heroCardOwing : ''}`}
        aria-label="Estimated refund or balance owing"
      >
            <span className={styles.heroLabel}>
              {isRefund ? 'Estimated refund' : 'Estimated amount owing'} · {taxYear} · {province}
            </span>
            <span
              className={`${styles.heroValue} tabular-nums ${
                isRefund ? styles.positive : styles.negative
              }`}
            >
              {refundText}
            </span>
            {taxResult.rrspFhsaTaxSavings > 0 && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Your RRSP &amp; FHSA contributions save an estimated{' '}
                <strong className={styles.positive}>
                  {dollars(taxResult.rrspFhsaTaxSavings)}
                </strong>{' '}
                in tax.
              </div>
            )}

        <button type="button" className={styles.summary} onClick={() => setSheetOpen(true)}>
          <span className={styles.summaryItems}>
            {[
              ...(hasIncome
                ? [
                    `Income ${dollars(Number(employmentIncome) + Number(otherIncome || 0))}`,
                    `Tax taken ${dollars(taxDeducted)}`,
                  ]
                : ['Add your T4 to see your refund']),
              `RRSP ${dollars(effectiveRrspTotal)}`,
              `FHSA ${dollars(effectiveFhsaTotal)}`,
            ].map((item, index) => (
              <span key={item}>
                {index > 0 && <span className={styles.dot} aria-hidden="true">·</span>}
                {item}
              </span>
            ))}
            {!hasIncome ? null : unsaved ? (
              <span className={styles.stateTemp}>Not saved</span>
            ) : (
              <span className={styles.stateSaved}>Saved</span>
            )}
          </span>
          <span className={styles.summaryEdit}>
            <SlidersHorizontal size={14} aria-hidden="true" />
            Edit numbers
          </span>
        </button>
      </section>

      <section className={styles.card} aria-label="What-if RRSP/FHSA contribution">
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>
                <Sparkles size={16} />
                <span>What if I add more to RRSP / FHSA?</span>
              </h2>
              <Badge tone="emerald">+{dollars(extra)}</Badge>
            </div>
            <input
              type="range"
              aria-label="Extra RRSP or FHSA contribution"
              min="0"
              max={roomLeft}
              step="1"
              className={styles.slider}
              value={extra}
              disabled={roomLeft === 0}
              onChange={(e) => {
                // Moves in $100 steps, but the far end is always the exact room left
                const v = Number(e.target.value);
                const stepped = Math.round(v / 100) * 100;
                setWhatIfExtraRrsp(v >= roomLeft - 50 || stepped >= roomLeft ? roomLeft : stepped);
              }}
            />
            <div className={styles.dropSub}>
              {roomLeft === 0
                ? 'No RRSP or FHSA room left this year.'
                : extra === 0
                  ? `Drag to add up to ${dollars(roomLeft)}, the room you have left. FHSA fills first, then RRSP.`
                  : `${[
                      extraFhsa > 0 && `+${dollars(extraFhsa)} FHSA`,
                      extraRrsp > 0 && `+${dollars(extraRrsp)} RRSP`,
                    ]
                      .filter(Boolean)
                      .join(' and ')} · ${dollars(roomLeft - extra)} room left`}
            </div>
      </section>

      <section className={styles.card} aria-label="Tax rates and summary">
        <div className={styles.kpiGrid}>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Marginal tax rate</span>
            <span className={`${styles.kpiVal} tabular-nums`}>
              {taxResult.marginalRatePct.toFixed(1)}%
            </span>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Effective tax rate</span>
            <span className={`${styles.kpiVal} tabular-nums`}>
              {taxResult.effectiveTaxRatePct.toFixed(1)}%
            </span>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Taxable income</span>
            <span className={`${styles.kpiVal} tabular-nums`}>
              {dollars(taxResult.taxableIncome)}
            </span>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Take-home after tax</span>
            <span className={`${styles.kpiVal} tabular-nums`}>
              {dollars(taxResult.netAfterTaxIncome)}
            </span>
          </div>
        </div>

        <div className={styles.breakdownList}>
          <div className={styles.breakdownRow}>
            <span>Income (T4 + other)</span>
            <strong className="tabular-nums">
              {dollars(taxResult.grossIncome)}
            </strong>
          </div>
          <div className={styles.breakdownRow}>
            <span>Deductions (RRSP, FHSA, child care, RPP, dues)</span>
            <strong className="tabular-nums">
              {minusDollars(taxResult.totalDeductions)}
            </strong>
          </div>
          <div className={styles.breakdownRow}>
            <span>Federal tax (after credits)</span>
            <strong className="tabular-nums">
              {dollars(taxResult.federalTax)}
            </strong>
          </div>
          <div className={styles.breakdownRow}>
            <span>Provincial tax ({province})</span>
            <strong className="tabular-nums">
              {dollars(taxResult.provincialTax)}
            </strong>
          </div>
          <div className={styles.breakdownRow}>
            <span>Total tax</span>
            <strong className="tabular-nums">
              {dollars(taxResult.totalTax)}
            </strong>
          </div>
          <div className={styles.breakdownRow}>
            <span>Already taken from pay (T4 box 22)</span>
            <strong className="tabular-nums">
              {minusDollars(taxResult.taxDeducted)}
            </strong>
          </div>
        </div>

        <p className={styles.disclaimer}>
          An estimate using 2025 federal and provincial tax brackets
          {taxYear !== 2025 ? ` (${taxYear} brackets are not in yet)` : ''}, the basic personal
          amount, the Canada employment amount and CPP/EI credits. Check with CRA or a tax
          professional before you file.
        </p>
      </section>

      <PlanSheet
        open={sheetOpen}
        onClose={closeSheet}
        title="Your numbers"
        closeLabel="Close numbers"
        action={
          unsaved ? (
            <em className={styles.tagTemp}>Not saved</em>
          ) : (
            <em className={styles.tagSaved}>Saved</em>
          )
        }
        live={
          <div className={styles.liveAnswer}>
            <span className={styles.liveLabel}>
              {isRefund ? 'Estimated refund' : 'Estimated amount owing'}
            </span>
            <span
              className={`${styles.liveValue} tabular-nums ${isRefund ? styles.positive : styles.negative}`}
            >
              {refundText}
            </span>
          </div>
        }
        footer={
          <>
            <p className={styles.saveNote} role="status">
              {saving
                ? 'Saving…'
                : saveNotice ||
                  (unsaved
                    ? 'Changes stay on this device until you save.'
                    : 'Saved. It’s used on all your devices.')}
            </p>
            <div className={styles.footButtons}>
              <button
                type="button"
                className={styles.resetBtn}
                disabled={!savedDraft}
                onClick={() => {
                  handleClearSavedDraft();
                  setSheetOpen(false);
                }}
              >
                Reset
              </button>
              <button
                type="button"
                className={styles.saveBtn}
                disabled={saving || !unsaved}
                onClick={async () => {
                  await handleSaveDraft();
                  setSheetOpen(false);
                }}
              >
                Save
              </button>
            </div>
          </>
        }
      >
        <div className={styles.sheetBody}>
          <section className={styles.sheetSection} aria-label="T4 slip upload and income">
            <h3 className={styles.sheetHeading}>
              <FileText size={15} aria-hidden="true" />
              T4 slip &amp; income
            </h3>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.txt,application/pdf,text/plain"
              className={styles.fileInput}
              onChange={handleFileChange}
            />

            <div className={styles.dropWrap}>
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
                {parsing ? 'Reading your documents…' : 'Upload T4 & tax receipts (PDF or TXT)'}
              </span>
              <span className={styles.dropSub}>
                T4, T2200 (work from home), T2202 (tuition), RRSP, FHSA, child care &amp; donations
              </span>
            </button>
            <button
              type="button"
              className={styles.pasteLink}
              aria-expanded={showPaste}
              onClick={() => setShowPaste((v) => !v)}
            >
              {showPaste ? 'Hide pasted text' : 'Or paste the text instead'}
            </button>
            </div>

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
                  Read the boxes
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
                  <span>Employment income</span>
                  <span className={styles.boxTag}>Box 14</span>
                </span>
                <MoneyInput value={employmentIncome} onChange={setEmploymentIncome} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Income tax deducted</span>
                  <span className={styles.boxTag}>Box 22</span>
                </span>
                <MoneyInput value={taxDeducted} onChange={setTaxDeducted} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>CPP / CPP2 paid</span>
                  <span className={styles.boxTag}>Box 16/16A</span>
                </span>
                <MoneyInput value={cppPaid} onChange={setCppPaid} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>EI premiums paid</span>
                  <span className={styles.boxTag}>Box 18</span>
                </span>
                <MoneyInput value={eiPaid} onChange={setEiPaid} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>RPP contributions</span>
                  <span className={styles.boxTag}>Box 20</span>
                </span>
                <MoneyInput value={rppContributions} onChange={setRppContributions} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Union dues</span>
                  <span className={styles.boxTag}>Box 44</span>
                </span>
                <MoneyInput value={unionDues} onChange={setUnionDues} />
              </label>
            </div>
          </section>

          <section className={styles.sheetSection} aria-label="Registered contributions and deductions">
            <div className={styles.sheetHeadRow}>
              <h3 className={styles.sheetHeading}>
                <ShieldCheck size={15} aria-hidden="true" />
                RRSP, FHSA &amp; other deductions
              </h3>
              <button
                type="button"
                className={styles.pasteLink}
                onClick={handleResetSynced}
                title="Restore RRSP and FHSA contributions from your synced accounts"
              >
                Use synced amounts
              </button>
            </div>
            <div className={styles.syncedNote}>
              Filled in from your {taxYear} accounts and CRA entries:{' '}
              <strong>RRSP {dollars(syncedByType.RRSP)}</strong> ·{' '}
              <strong>FHSA {dollars(syncedByType.FHSA)}</strong>
              {(syncedByType.TFSA > 0 || syncedByType.RESP > 0) && (
                <>
                  {' '}
                  (TFSA {dollars(syncedByType.TFSA)} &amp; RESP{' '}
                  {dollars(syncedByType.RESP)} are non-deductible)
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
                      <strong>RRSP over the limit:</strong>{' '}
                      {formatCurrency(effectiveRrspTotal, 'CAD')} exceeds your {taxYear} limit (
                      {formatCurrency(rrspLimit, 'CAD')}) by{' '}
                      <strong>{formatCurrency(rrspOverLimit, 'CAD')}</strong>. CRA charges
                      1%/month on excess over $2,000.
                    </div>
                  )}
                  {fhsaOverLimit > 0 && (
                    <div>
                      <strong>FHSA over the limit:</strong>{' '}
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
                  <span>RRSP contributions</span>
                  {rrspOverLimit > 0 && <Badge tone="red">Over limit</Badge>}
                </span>
                <MoneyInput value={rrspContribution} onChange={setRrspContribution} error={rrspOverLimit > 0} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>FHSA contributions</span>
                  {fhsaOverLimit > 0 && <Badge tone="red">Over limit</Badge>}
                </span>
                <MoneyInput value={fhsaContribution} onChange={setFhsaContribution} error={fhsaOverLimit > 0} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Child care expenses</span>
                </span>
                <MoneyInput value={childCareExpenses} onChange={setChildCareExpenses} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Work from home (T2200)</span>
                </span>
                <MoneyInput value={wfhExpenses} onChange={setWfhExpenses} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Spouse tuition transfer</span>
                  <span className={styles.boxTag}>Up to $5,000</span>
                </span>
                <MoneyInput value={spouseTuitionTransfer} onChange={setSpouseTuitionTransfer} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Other income (interest, side)</span>
                </span>
                <MoneyInput value={otherIncome} onChange={setOtherIncome} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Other deductions</span>
                </span>
                <MoneyInput value={otherDeductions} onChange={setOtherDeductions} />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Donations</span>
                  <span className={styles.boxTag}>Tax credit</span>
                </span>
                <MoneyInput value={donations} onChange={setDonations} />
              </label>
            </div>
          </section>
        </div>
      </PlanSheet>
    </div>
  );
}
