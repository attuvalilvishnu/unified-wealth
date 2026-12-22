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
  X,
} from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { MoneyInput } from './MoneyInput';
import { WorkFromHomeCalculator } from './WorkFromHomeCalculator';
import { calculateWorkFromHome, readWorkFromHome } from '@/lib/tax/workFromHome';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { PlanSheet } from '@/components/calculator/PlanSheet';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { buildRegisteredContributions } from '@/lib/portfolio/contributions';
import {
  buildContributionRoom,
  getRoomOverridesServerSnapshot,
  getRoomOverridesSnapshot,
  getRrspDollarLimit,
  FHSA_ANNUAL_LIMIT,
  subscribeRoomOverrides,
} from '@/lib/portfolio/contributionLimits';
import { calculateCanadianTax, PROVINCES, TAX_YEARS } from '@/lib/tax/canadianTax';
import { parseTaxDocumentText, parseTaxPhotoText, readT4FromOcrText } from '@/lib/tax/t4Parser';
import { isPhotoFile, isReadablePhoto, readPhotoText } from '@/lib/tax/readPhoto';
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

// The T4 numbers of a draft, to tell a copy of another year's
const t4Print = (draft) =>
  draft?.employmentIncome ? `${draft.employmentIncome}|${draft.taxDeducted ?? ''}|${draft.cppPaid ?? ''}` : '';

export function mergeDraftStores(serverDrafts, localDrafts) {
  const server = serverDrafts && typeof serverDrafts === 'object' ? serverDrafts : {};
  const merged = { ...server };
  const localOnly = new Set();
  for (const [yr, localVal] of Object.entries(localDrafts || {})) {
    if (!localVal || typeof localVal !== 'object') continue;
    const srvVal = merged[yr];
    if (!srvVal) localOnly.add(yr);
    if (!srvVal || Number(localVal.updatedAt || 0) >= Number(srvVal.updatedAt || 0)) {
      merged[yr] = localVal;
    }
  }
  // Switching year once saved the year shown before into a year with nothing saved. Such a copy
  // was never saved to the account, has no slips of its own, and the same T4 numbers as another
  // year: leave it out, so that year starts empty.
  for (const yr of localOnly) {
    const print = t4Print(merged[yr]);
    const slips = Array.isArray(merged[yr]?.t4Slips) ? merged[yr].t4Slips.length : 0;
    if (!print || slips > 0) continue;
    if (Object.entries(merged).some(([other, draft]) => other !== yr && t4Print(draft) === print)) delete merged[yr];
  }
  return merged;
}

const YEAR_OPTIONS = TAX_YEARS.map((y) => ({ value: y, label: String(y) }));
const PROVINCE_OPTIONS = PROVINCES.map((p) => ({ value: p.code, label: `${p.name} (${p.code})` }));

// Saves the drafts of every year to the account, out of the sign-in cookie
const saveDraftsToAccount = (drafts) =>
  fetch('/api/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taxDrafts: drafts }),
  });

const draftValue = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v));

const T4_BOXES = ['box14', 'box16', 'box16a', 'box18', 'box20', 'box22', 'box44', 'box52'];
const hasT4 = (boxes) => boxes?.box14 !== null && boxes?.box14 !== undefined;
const sameSlip = (a, b) => T4_BOXES.every((k) => (a?.[k] ?? null) === (b?.[k] ?? null));
// Says when a photo's first reading found enough of the slip
const photoReadEnough = (text) => {
  const read = readT4FromOcrText(text);
  return Boolean(read && read.boxes.box22 !== null && read.detectedCount >= 4);
};

// Whole dollars for everything but the refund itself
const dollars = (v) => formatCurrency(Math.round(Number(v) || 0), 'CAD', { decimals: 0 });
const minusDollars = (v) => (Math.round(Number(v) || 0) > 0 ? `-${dollars(v)}` : dollars(0));

const cents = (v) => formatCurrency(Number(v) || 0, 'CAD').replace('$', '');
const whole = (v) => formatCurrency(Math.floor(Number(v) || 0), 'CAD', { decimals: 0 }).replace('$', '');

// The result laid out like the Summary on page 2 of a CRA notice of assessment, line by line
function NoticeSummary({ result, province, taxYear }) {
  const where = province === 'ON' ? 'Ontario' : 'provincial';
  const refund = result.refundOrOwing >= 0;
  const rows = [
    ['15000', 'Total income', whole(result.grossIncome)],
    ['', 'Deductions from total income', whole(result.totalDeductions)],
    ['23600', 'Net income', whole(result.netIncome)],
    ['26000', 'Taxable income', whole(result.taxableIncome)],
    ['35000', 'Total federal non-refundable tax credits', whole(result.federalCredits)],
    ['61500', `Total ${where} non-refundable tax credits`, whole(result.provincialCredits)],
    ['42000', 'Net federal tax', cents(result.federalTax)],
    ['42800', `Net ${where} tax`, cents(result.provincialTax)],
    ['43500', 'Total payable', cents(result.totalTax), 'strong'],
    ['43700', 'Total income tax deducted', cents(result.taxDeducted)],
    ...(result.cppOverpayment > 0 ? [['44800', 'CPP or QPP overpayment', cents(result.cppOverpayment)]] : []),
    ...(result.eiOverpayment > 0 ? [['45000', 'Employment insurance overpayment', cents(result.eiOverpayment)]] : []),
    ['48200', 'Total credits', cents(result.totalCredits), 'strong'],
  ];
  return (
    <div className={styles.notice}>
      <h3 className={styles.noticeTitle}>Summary · {taxYear}</h3>
      <p className={styles.noticeSub}>Laid out like the Summary on your notice of assessment, to compare line by line.</p>
      <table className={styles.noticeTable}>
        <thead>
          <tr>
            <th scope="col">Line</th>
            <th scope="col">Description</th>
            <th scope="col" className={styles.noticeAmount}>$ Amount</th>
            <th scope="col" aria-label="Credit or debit" />
          </tr>
        </thead>
        <tbody>
          {rows.map(([line, label, amount, weight]) => (
            <tr key={label} className={weight ? styles.noticeStrong : undefined}>
              <td className={styles.noticeLine}>{line}</td>
              <td>
                {label}
                {line === '42800' && result.healthPremium > 0 && (
                  <span className={styles.noticeHint}> incl. health premium {cents(result.healthPremium)}</span>
                )}
              </td>
              <td className={`${styles.noticeAmount} tabular-nums`}>{amount}</td>
              <td />
            </tr>
          ))}
          <tr className={styles.noticeTotal}>
            <td />
            <td>{refund ? 'Refund' : 'Balance owing'}</td>
            <td className={`${styles.noticeAmount} tabular-nums`}>{cents(Math.abs(result.refundOrOwing))}</td>
            <td className={styles.noticeCrDr}>{refund ? 'CR' : 'DR'}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

const noChanges = () => () => {};

/**
 * The tax page, drawn once in the browser: its numbers come partly from drafts this browser kept,
 * which the server cannot see, so drawing it on the server would not match.
 */
export function TaxCalculatorClient(props) {
  const inBrowser = useSyncExternalStore(noChanges, () => true, () => false);
  if (!inBrowser) {
    return (
      <PageSkeleton
        title="Tax refund"
        subtitle="See your refund or what you owe, from your T4 slip, RRSP, FHSA and other deductions."
      />
    );
  }
  return <TaxCalculator {...props} />;
}

function TaxCalculator({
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
  // The spouse or common-law partner amount: claimed, and the partner's net income
  const [claimSpouse, setClaimSpouse] = useState(Boolean(initialDraft?.claimSpouse));
  const [spouseNetIncome, setSpouseNetIncome] = useState(initialDraft?.spouseNetIncome ?? '0');
  // The T4 slips of this year, added up into the boxes above: one per employer
  const [t4Slips, setT4Slips] = useState(() =>
    Array.isArray(initialDraft?.t4Slips) ? initialDraft.t4Slips : []
  );
  const [photoProgress, setPhotoProgress] = useState(null);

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
  // Work from home: an amount typed in, or worked out from the home and its bills
  const [wfhMode, setWfhMode] = useState(initialDraft?.wfhMode === 'calculate' ? 'calculate' : 'amount');
  const [wfhCalc, setWfhCalc] = useState(() => readWorkFromHome(initialDraft?.wfhCalc));
  const wfhClaim = wfhMode === 'calculate' ? calculateWorkFromHome(wfhCalc).total : Number(wfhExpenses) || 0;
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
      wfhMode,
      wfhCalc,
      spouseTuitionTransfer,
      otherDeductions,
      donations,
      otherIncome,
      whatIfExtraRrsp,
      t4Slips,
      claimSpouse,
      spouseNetIncome,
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
      wfhMode,
      wfhCalc,
      spouseTuitionTransfer,
      otherDeductions,
      donations,
      otherIncome,
      whatIfExtraRrsp,
      t4Slips,
      claimSpouse,
      spouseNetIncome,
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
      setWfhMode(saved.wfhMode === 'calculate' ? 'calculate' : 'amount');
      setWfhCalc(readWorkFromHome(saved.wfhCalc));
      if (saved.spouseTuitionTransfer !== undefined) {
        setSpouseTuitionTransfer(saved.spouseTuitionTransfer);
      }
      if (saved.otherDeductions !== undefined) setOtherDeductions(saved.otherDeductions);
      if (saved.donations !== undefined) setDonations(saved.donations);
      if (saved.otherIncome !== undefined) setOtherIncome(saved.otherIncome);
      if (saved.whatIfExtraRrsp !== undefined) setWhatIfExtraRrsp(Number(saved.whatIfExtraRrsp) || 0);
      setT4Slips(Array.isArray(saved.t4Slips) ? saved.t4Slips : []);
      setClaimSpouse(Boolean(saved.claimSpouse));
      setSpouseNetIncome(saved.spouseNetIncome ?? '0');
      return;
    }
    // A year with nothing saved starts empty: its income comes from its own T4 slips, never from
    // the year shown before. Province and the spouse amount carry over, as they rarely change.
    setT4Slips([]);
    setEmploymentIncome('');
    setTaxDeducted('');
    setCppPaid('');
    setEiPaid('');
    setRppContributions('0');
    setUnionDues('0');
    setChildCareExpenses('0');
    setWfhExpenses('0');
    setWfhMode('amount');
    setWfhCalc(readWorkFromHome());
    setSpouseTuitionTransfer('0');
    setOtherDeductions('0');
    setDonations('0');
    setOtherIncome('0');
    setWhatIfExtraRrsp(0);
    setRrspContribution('0');
    setFhsaContribution('0');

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
      const res = await saveDraftsToAccount(nextDrafts);
      if (!res.ok) {
        setSaveNotice('Saved locally (sync failed).');
        return;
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
    setWfhMode('amount');
    setWfhCalc(readWorkFromHome());
    setSpouseTuitionTransfer('0');
    setOtherDeductions('0');
    setDonations('0');
    setOtherIncome('0');
    setWhatIfExtraRrsp(0);
    setRrspContribution(toInputStr(syncedByType.RRSP));
    setFhsaContribution(toInputStr(syncedByType.FHSA));
    setT4Slips([]);
    setSaveNotice('Cleared saved draft');
    try {
      await saveDraftsToAccount(nextDrafts);
    } catch {
      // Ignore network errors when clearing remote draft
    }
  };

  // The T4 boxes are the sum of the year's slips
  const applySlipTotals = (slips) => {
    const sum = (key) => slips.reduce((total, slip) => total + (Number(slip.boxes?.[key]) || 0), 0);
    const any = (key) => slips.some((slip) => slip.boxes?.[key] !== null && slip.boxes?.[key] !== undefined);
    const total = (key, empty = '') => (any(key) ? toInputStr(sum(key)) : empty);
    setEmploymentIncome(total('box14'));
    setTaxDeducted(total('box22'));
    setCppPaid(any('box16') || any('box16a') ? toInputStr(sum('box16') + sum('box16a')) : '');
    setEiPaid(total('box18'));
    setRppContributions(total('box20', '0'));
    setUnionDues(total('box44', '0'));
  };

  // Adds a slip to the year's list, unless the same one is there already
  const addSlip = (slips, parsed, name, fromPhoto) => {
    if (slips.some((slip) => sameSlip(slip.boxes, parsed.boxes))) {
      setParseWarnings((prev) => [...prev, `${name} is already in the list of T4 slips.`]);
      return slips;
    }
    const boxes = Object.fromEntries(T4_BOXES.map((k) => [k, parsed.boxes?.[k] ?? null]));
    return [...slips, { id: `t4-${Date.now()}-${slips.length}`, name, boxes, fromPhoto }];
  };

  const removeSlip = (id) => {
    const next = t4Slips.filter((slip) => slip.id !== id);
    setT4Slips(next);
    applySlipTotals(next);
  };

  // Receipts, the year and warnings from a document; its T4 boxes go to the list of slips
  const applyParsedDocument = (parsed, sourceLabel) => {
    const r = parsed?.receipts || {};

    if (r.rrsp !== null && r.rrsp !== undefined) setRrspContribution(toInputStr(r.rrsp));
    if (r.fhsa !== null && r.fhsa !== undefined) setFhsaContribution(toInputStr(r.fhsa));
    if (r.childCare !== null && r.childCare !== undefined) setChildCareExpenses(toInputStr(r.childCare));
    if (r.wfh !== null && r.wfh !== undefined) {
      setWfhExpenses(toInputStr(r.wfh));
      setWfhMode('amount');
    }
    if (r.tuition !== null && r.tuition !== undefined) {
      setSpouseTuitionTransfer(toInputStr(Math.min(5000, Number(r.tuition))));
    }
    if (r.donations !== null && r.donations !== undefined) setDonations(toInputStr(r.donations));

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

  // The slips of the year a document is for, switching the page to that year first
  const slipsForYear = (year, current) => {
    if (!year || year === current.year) return current;
    handleTaxYearChange(year);
    const saved = savedDrafts[String(year)]?.t4Slips;
    return { year, slips: Array.isArray(saved) ? saved : [] };
  };

  const readDocument = async (file) => {
    if (isPhotoFile(file)) {
      if (!isReadablePhoto(file)) {
        throw new Error(
          `${file.name}: this photo format can't be read here. Take a screenshot of the slip, or save the photo as JPG, and upload that.`
        );
      }
      setPhotoProgress(0);
      const text = await readPhotoText(file, { onProgress: setPhotoProgress, enough: photoReadEnough });
      return { ...parseTaxPhotoText(text), fromPhoto: true };
    }
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch('/api/tax/parse-t4', { method: 'POST', body: formData });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.error || `Failed to parse ${file.name} (${res.status}).`);
    return json;
  };

  const handleFileChange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setParsing(true);
    setParseError('');
    setParseStatus('');
    setParseWarnings([]);

    let current = { year: taxYear, slips: t4Slips };
    const summaries = [];
    for (const file of files) {
      try {
        const parsed = await readDocument(file);
        current = slipsForYear(parsed?.taxYear, current);
        if (hasT4(parsed?.boxes)) {
          current = { ...current, slips: addSlip(current.slips, parsed, file.name, Boolean(parsed.fromPhoto)) };
        }
        const summary = applyParsedDocument(parsed, file.name);
        if (summary) summaries.push(summary);
      } catch (err) {
        setParseError(
          err instanceof TypeError ? 'Network error while parsing tax document.' : err?.message || `Could not read ${file.name}.`
        );
      } finally {
        setPhotoProgress(null);
      }
    }
    if (current.slips !== t4Slips) {
      setT4Slips(current.slips);
      applySlipTotals(current.slips);
    }
    if (summaries.length > 0) setParseStatus(`Extracted: ${summaries.join(' | ')}`);
    setParsing(false);
    e.target.value = '';
  };

  const handleParseText = () => {
    setParseError('');
    setParseStatus('');
    setParseWarnings([]);
    const parsed = parseTaxDocumentText(pasteText);
    let current = slipsForYear(parsed?.taxYear, { year: taxYear, slips: t4Slips });
    if (hasT4(parsed?.boxes)) {
      current = { ...current, slips: addSlip(current.slips, parsed, 'Pasted text', false) };
      setT4Slips(current.slips);
      applySlipTotals(current.slips);
    }
    const summary = applyParsedDocument(parsed, 'pasted text');
    if (summary) setParseStatus(`Extracted: ${summary}`);
  };

  const usingSynced =
    (Number(rrspContribution) || 0) === (Number(syncedByType.RRSP) || 0) &&
    (Number(fhsaContribution) || 0) === (Number(syncedByType.FHSA) || 0);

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
        taxYear,
        province,
        claimSpouse,
        spouseNetIncome: Number(spouseNetIncome) || 0,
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
        wfhExpenses: wfhClaim,
        spouseTuitionTransfer: Number(spouseTuitionTransfer) || 0,
        otherDeductions: Number(otherDeductions) || 0,
        donations: Number(donations) || 0,
      }),
    [
      taxYear,
      claimSpouse,
      spouseNetIncome,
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
      wfhClaim,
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
      ([key, val]) =>
        savedDraft[key] !== undefined && draftValue(savedDraft[key]) !== draftValue(val)
    );
  }, [savedDraft, currentDraftPayload]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const hasIncome = Number(employmentIncome) > 0 || Number(otherIncome) > 0;
  const closeSheet = useCallback(() => setSheetOpen(false), []);

  return (
    <div className={styles.page}>
      <PageHeader
        title="Tax refund"
        subtitle="See your refund or what you owe, from your T4 slip, RRSP, FHSA and other deductions."
      >
        <FilterPillDropdown
          ariaLabel="Province or territory"
          value={province}
          options={PROVINCE_OPTIONS}
          onChange={setProvince}
          isActive={false}
        />
        <FilterPillDropdown
          prefix="Tax year"
          ariaLabel="Tax year"
          value={taxYear}
          options={YEAR_OPTIONS}
          onChange={(y) => handleTaxYearChange(Number(y))}
          isActive={false}
        />
      </PageHeader>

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

        <NoticeSummary result={taxResult} province={province} taxYear={taxYear} />

        <p className={styles.disclaimer}>
          An estimate using the {taxYear} federal rules
          {province === 'ON' ? `, Ontario's ${taxYear} rules (with the health premium and surtax)` : ` and ${province}'s 2025 brackets`},
          the basic personal, spouse and Canada employment amounts, CPP and EI. It does not include
          medical expenses, other credits or benefits like the Ontario Trillium Benefit. Check with
          CRA or a tax professional before you file.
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
          <div className={styles.sheetYear}>
            <span>These amounts are for</span>
            <FilterPillDropdown
              prefix="Tax year"
              ariaLabel="Tax year for these amounts"
              value={taxYear}
              options={YEAR_OPTIONS}
              onChange={(y) => handleTaxYearChange(Number(y))}
              isActive={false}
            />
          </div>
          <section className={styles.sheetSection} aria-label="T4 slip upload and income">
            <h3 className={styles.sheetHeading}>
              <FileText size={15} aria-hidden="true" />
              T4 slip &amp; income
            </h3>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.txt,application/pdf,text/plain,image/*"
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
                {photoProgress !== null
                  ? `Reading the photo on your device… ${photoProgress}%`
                  : parsing
                    ? 'Reading your documents…'
                    : 'Upload T4 & tax receipts (PDF, photo or TXT)'}
              </span>
              <span className={styles.dropSub}>
                One T4 per employer, added up. Also T2200, T2202, RRSP, FHSA, child care &amp;
                donations. Photos are read on your device.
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

            {t4Slips.length > 0 && (
              <ul className={styles.slipList} aria-label={`T4 slips for ${taxYear}`}>
                {t4Slips.map((slip) => (
                  <li key={slip.id} className={styles.slipRow}>
                    <span className={styles.slipName}>
                      {slip.name}
                      {slip.fromPhoto && <span className={styles.slipTag}>Photo · check</span>}
                    </span>
                    <span className={`${styles.slipAmounts} tabular-nums`}>
                      Box 14 {dollars(slip.boxes?.box14)} · Box 22 {dollars(slip.boxes?.box22)}
                    </span>
                    <button
                      type="button"
                      className={styles.slipRemove}
                      aria-label={`Remove ${slip.name}`}
                      onClick={() => removeSlip(slip.id)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
                {t4Slips.length > 1 && (
                  <li className={styles.slipNote}>The boxes below are the total of these {t4Slips.length} slips.</li>
                )}
              </ul>
            )}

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
              {usingSynced ? (
                <span className={styles.syncedInUse}>Using synced amounts</span>
              ) : (
                <button
                  type="button"
                  className={styles.pasteLink}
                  onClick={handleResetSynced}
                  title="Restore RRSP and FHSA contributions from your synced accounts"
                >
                  Use synced amounts
                </button>
              )}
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

              <div className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span id="wfh-label">Work from home (T2200)</span>
                  <span className={styles.modeToggle} role="group" aria-label="Work from home amount">
                    {[
                      ['amount', 'Enter'],
                      ['calculate', 'Calculate'],
                    ].map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={wfhMode === mode}
                        onClick={() => setWfhMode(mode)}
                      >
                        {label}
                      </button>
                    ))}
                  </span>
                </span>
                {wfhMode === 'calculate' ? (
                  <span className={`${styles.wfhFigure} tabular-nums`} aria-labelledby="wfh-label">
                    {formatCurrency(wfhClaim, 'CAD')}
                  </span>
                ) : (
                  <MoneyInput value={wfhExpenses} onChange={setWfhExpenses} />
                )}
              </div>
              {wfhMode === 'calculate' && <WorkFromHomeCalculator value={wfhCalc} onChange={setWfhCalc} />}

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

            <label className={styles.checkRow}>
              <input
                type="checkbox"
                checked={claimSpouse}
                onChange={(e) => setClaimSpouse(e.target.checked)}
              />
              <span>I claim the spouse or common-law partner amount</span>
            </label>
            {claimSpouse && (
              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Spouse or partner&apos;s net income</span>
                  <span className={styles.boxTag}>Line 23600</span>
                </span>
                <MoneyInput value={spouseNetIncome} onChange={setSpouseNetIncome} />
              </label>
            )}
          </section>
        </div>
      </PlanSheet>
    </div>
  );
}
