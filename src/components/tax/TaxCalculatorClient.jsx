'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  ClipboardList,
  Check,
  FileOutput,
  FileText,
  Loader2,
  Lock,
  LockOpen,
  RotateCcw,
  Save,
  ShieldCheck,
  Info,
  TrendingUp,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { MoneyInput } from './MoneyInput';
import { PillSwitch } from '@/components/common/PillSwitch';
import {
  BUSINESS_FIELDS,
  BUSINESS_GROUPS,
  BUSINESS_HINTS,
  BUSINESS_KINDS,
  businessNumbers,
  hasBusinessIncome,
  readBusiness,
  rentalIncomeOf,
  selfEmploymentOf,
} from '@/lib/tax/businessIncome';
import {
  CREDIT_FIELDS,
  CREDIT_FLAGS,
  CREDIT_GROUPS,
  CREDIT_HINTS,
  creditNumbers,
  readCredits,
} from '@/lib/tax/credits';
import { WorkFromHomeCalculator } from './WorkFromHomeCalculator';
import { calculateWorkFromHome, readWorkFromHome } from '@/lib/tax/workFromHome';
import { carryOverItems, carryOverYear, itemsStillToCopy } from '@/lib/tax/carryOver';
import { stableJson } from '@/lib/tax/stableJson';
import { CarryOverModal } from './CarryOverModal';
import { FilingHelperModal } from './FilingHelperModal';
import { BrokerageGains } from './BrokerageGains';
import { FamilyBenefit, familyBenefit } from './FamilyBenefit';
import { familyFromSpouse, ontarioReductionChildren, readFamily } from '@/lib/tax/childBenefit';
import { childrenUnder19, groceriesBenefit } from '@/lib/tax/groceriesBenefit';
import { childrenUnder18, ontarioBenefits } from '@/lib/tax/ontarioBenefits';
import { earnedIncomeOf, provenInputsFromDraft, taxResultFromDraft } from '@/lib/tax/draftInputs';
import { instalmentPlan } from '@/lib/tax/instalments';
import { albertaChildFamilyBenefit, bcFamilyBenefit } from '@/lib/tax/provincialBenefits';
import { readResidence, residenceNumbers, residenceProblem } from '@/lib/tax/residence';
import { CLAIM_OF_INPUT, DOCUMENTED, namesOnDocument, partCWeeks, readProof, readProofs, studyPeriodIn, tuitionTransferable, WEEKS_PER_MONTH } from '@/lib/tax/proofs';
import { provenClaims } from '@/lib/tax/provenClaims';
import { ProofList } from './ProofList';
import { useSpouseLink } from './useSpouseLink';
import {
  INVESTMENT_FIELDS,
  INVESTMENT_GROUPS,
  INVESTMENT_HINTS,
  hasInvestments,
  investmentNumbers,
  readInvestments,
  cleanSales,
  salesMatch,
} from '@/lib/tax/investments';
import {
  INCOME_SLIP_FIELDS,
  INCOME_SLIP_GROUPS,
  INCOME_SLIP_HINTS,
  hasIncomeSlips,
  incomeSlipNumbers,
  readIncomeSlips,
} from '@/lib/tax/incomeSlips';
import { noticeRows } from '@/lib/tax/summaryPdf';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { PlanSheet } from '@/components/calculator/PlanSheet';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { buildRegisteredContributions, isSpousalRrsp } from '@/lib/portfolio/contributions';
import {
  buildContributionRoom,
  getRoomOverridesServerSnapshot,
  getRoomOverridesSnapshot,
  getRrspDollarLimit,
  FHSA_ANNUAL_LIMIT,
  subscribeRoomOverrides,
} from '@/lib/portfolio/contributionLimits';
import { calculateCanadianTax, PROVINCES, TAX_YEARS } from '@/lib/tax/canadianTax';
import { tfsaExcess } from '@/lib/tax/tfsaExcess';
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

// The numbers panel's tabs: [value, label, shorter label for a phone].
const SHEET_TABS = [
  ['income', 'T4 & income', 'Income'],
  ['deductions', 'Deductions'],
  ['investments', 'Investments'],
  ['family', 'Family'],
];
const tabPanel = (value, current) => ({
  role: 'tabpanel',
  id: `tax-tab-${value}`,
  'aria-labelledby': `tax-tab-${value}-button`,
  hidden: value !== current,
});

/** The family of the nearest year before `year` that has children, to copy from: { year, family } or null. */
function earlierFamilyIn(drafts, year) {
  const years = Object.keys(drafts || {})
    .map(Number)
    .filter((y) => y < Number(year))
    .sort((a, b) => b - a);
  for (const y of years) {
    const family = readFamily(drafts[String(y)]?.family);
    if (family.children.some((c) => c.birth)) return { year: y, family };
  }
  return null;
}

/** The RRSP accounts and entries with money in this year whose name does not say spousal. */
function rrspSources(rrsp, year) {
  const key = String(year);
  return [
    ...(rrsp?.accounts || [])
      .filter((a) => Number(a.byYearMap?.[key]?.contributions) > 0)
      .map((a) => ({
        id: String(a.accountId),
        kind: 'account',
        name: `${a.brokerageName} ${a.accountName}`,
        amount: Number(a.byYearMap[key].contributions),
        item: a,
      })),
    ...(rrsp?.manualEntries || [])
      .filter((e) => e.id && Number(e.taxYear) === Number(year) && e.amount > 0)
      .map((e) => ({
        id: e.id,
        kind: 'entry',
        name:
          e.description || e.institution || (e.source?.startsWith('cra') ? 'From your CRA notice' : 'Entered by hand'),
        amount: e.amount,
        item: e,
      })),
  ].filter((source) => !isSpousalRrsp(source.item));
}

/**
 * Those with the amount the linked spouse said they paid into a spousal RRSP: taken as it, when
 * there is one account and at most one entry (the same money, seen twice) with that amount.
 */
function matchSpousePaid(sources, paid) {
  if (!(paid > 0)) return [];
  const same = sources.filter((source) => Math.abs(source.amount - paid) < 1);
  const accounts = same.filter((source) => source.kind === 'account');
  const entries = same.filter((source) => source.kind === 'entry');
  return accounts.length <= 1 && entries.length <= 1 ? same.map((source) => source.id) : [];
}

/**
 * Whether an RRSP account or entry is spousal by the member's own marks: an id ticked by hand,
 * or one matched from the spouse's answer unless untick'd ("!id").
 */
function markedSpousal(id, marks, matched) {
  return marks.includes(id) || (matched.includes(id) && !marks.includes(`!${id}`));
}

/**
 * The RRSP accounts and entries with money in this year, to mark the ones that are a spousal RRSP
 * when their name does not say so. Those with a name that says so are left out: already known.
 */
function SpousalMarks({ year, rrsp, marked, matched = [], onMark }) {
  const sources = rrspSources(rrsp, year);
  if (sources.length === 0) return null;
  const toggle = (id) => {
    const on = markedSpousal(id, marked, matched);
    const rest = marked.filter((m) => m !== id && m !== `!${id}`);
    // Off again where the spouse's answer would tick it: kept off.
    onMark(on ? (matched.includes(id) ? [...rest, `!${id}`] : rest) : matched.includes(id) ? rest : [...rest, id]);
  };
  return (
    <details
      className={styles.spousalMarks}
      open={sources.some((s) => markedSpousal(s.id, marked, matched)) || undefined}
    >
      <summary>Is any of this a spousal RRSP?</summary>
      <span className={styles.fieldHint}>
        Tick it if your spouse pays into it: then it is not your own contribution.
      </span>
      {sources.map((source) => (
        <label key={source.id} className={styles.spousalMark}>
          <input
            type="checkbox"
            checked={markedSpousal(source.id, marked, matched)}
            onChange={() => toggle(source.id)}
          />
          <span>
            {source.name} · {dollars(source.amount)}
            {matched.includes(source.id) && (
              <small className={styles.fieldHint}> · your spouse said they paid this in</small>
            )}
          </span>
        </label>
      ))}
    </details>
  );
}

/**
 * A spousal RRSP in this member's accounts. Both spouses may see it, and only the one who pays in
 * deducts it, so the page asks; then it offers to put the amount in or take it out of the RRSP.
 */
function SpousalRrspNote({ amount, pays, onPays, rrsp, own, setRrsp, ownFrom = 'auto' }) {
  const near = (a, b) => Math.abs(a - b) < 0.01;
  const ask = (
    <span className={styles.modeToggle} role="group" aria-label="Who pays into the spousal RRSP">
      {[
        ['me', 'Me'],
        ['spouse', 'My spouse'],
      ].map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={pays === value}
          onClick={(e) => {
            e.preventDefault();
            onPays(value);
          }}
        >
          {label}
        </button>
      ))}
    </span>
  );
  const fix = (label, value) => (
    <button
      type="button"
      className={styles.pasteLink}
      onClick={(e) => {
        e.preventDefault();
        setRrsp(value);
      }}
    >
      {label}
    </button>
  );
  return (
    <small className={styles.fieldHint}>
      A spousal RRSP received {dollars(amount)}. Who pays into it? {ask}{' '}
      {pays === 'me' &&
        (near(rrsp, own) && ownFrom !== 'auto' ? (
          // CRA's figures, and receipts, count a spousal RRSP under the one who paid in.
          <>
            Then it&apos;s your deduction, and your {dollars(own)}{' '}
            {ownFrom === 'cra' ? 'from your CRA notice' : 'as entered'} already counts it.{' '}
            {fix('Not in there? Add it', own + amount)}
          </>
        ) : near(rrsp, own) ? (
          <>Then it&apos;s your deduction. {fix('Add it', own + amount)}</>
        ) : (
          'It counts here, as your deduction.'
        ))}
      {pays === 'spouse' &&
        (near(rrsp, own + amount) ? (
          <>Then your spouse deducts it, not you. {fix('Take it out', own)}</>
        ) : (
          'Not counted here: your spouse deducts it on their return.'
        ))}
    </small>
  );
}

/** Tabs over the numbers panel; the arrow keys move between them, as tabs do. */
function SheetTabs({ value, onChange, filled = {} }) {
  const onKeyDown = (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const index = SHEET_TABS.findIndex(([tab]) => tab === value);
    const [next] = SHEET_TABS[(index + step + SHEET_TABS.length) % SHEET_TABS.length];
    onChange(next);
    document.getElementById(`tax-tab-${next}-button`)?.focus();
  };
  return (
    <div className={styles.sheetTabsBar}>
    <div className={styles.sheetTabs} role="tablist" aria-label="Your numbers" onKeyDown={onKeyDown}>
      {SHEET_TABS.map(([tab, label, short]) => (
        <button
          key={tab}
          id={`tax-tab-${tab}-button`}
          type="button"
          role="tab"
          aria-selected={tab === value}
          aria-controls={`tax-tab-${tab}`}
          tabIndex={tab === value ? 0 : -1}
          className={`${styles.sheetTab} ${tab === value ? styles.sheetTabOn : ''}`}
          title={filled[tab] ? `${label}: has amounts` : undefined}
          aria-label={label}
          onClick={() => onChange(tab)}
        >
          <span className={styles.sheetTabLabel}>
            {short ? (
              <>
                <span className={styles.sheetTabLong}>{label}</span>
                <span className={styles.sheetTabShort}>{short}</span>
              </>
            ) : (
              label
            )}
            {filled[tab] && <span className={styles.sheetTabDot} aria-hidden="true" />}
          </span>
        </button>
      ))}
    </div>
    </div>
  );
}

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
const provinceName = (code) => PROVINCES.find((p) => p.code === code)?.name || code;
const provinceOption = (p) => ({ value: p.code, label: `${p.name} (${p.code})`, shortLabel: p.code });
// Quebec's own tax is a separate return (the TP-1, with Revenu Québec), which this page doesn't do.
// It only stays in the list for a draft saved with it before, so that one can still be changed.
const PROVINCE_OPTIONS = PROVINCES.filter((p) => p.code !== 'QC').map(provinceOption);
const PROVINCE_OPTIONS_WITH_QC = PROVINCES.map(provinceOption);

// Saves the drafts of every year to the account, out of the sign-in cookie
const saveDraftsToAccount = (drafts) =>
  fetch('/api/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taxDrafts: drafts }),
  });

const draftValue = (v) => (v !== null && typeof v === 'object' ? stableJson(v) : String(v));

// A year marked as filed keeps its numbers as they were then. The what-if slider and the slips
// list are left out: only the amounts the return was worked out from count.
// The family is for the child benefit, which is not on the return.
const NOT_FILED_AMOUNTS = new Set(['proofs', 'whatIfExtraRrsp', 't4Slips', 'updatedAt', 'filed', 'family', 'spousalRrsp', 'spousalPaid', 'spousalPays', 'spousalAccounts']);
const filedAmountsOf = (payload) =>
  Object.fromEntries(Object.entries(payload).filter(([key]) => !NOT_FILED_AMOUNTS.has(key)));
// The fields whose amounts differ from those filed, by name
// The parts of a draft kept as objects, each read the way the page reads it: one saved before a
// field was added has no key for it, which is the same as the field left at its default.
const DRAFT_READERS = {
  investments: readInvestments,
  incomeSlips: readIncomeSlips,
  business: readBusiness,
  credits: readCredits,
  residence: readResidence,
  wfhCalc: readWorkFromHome,
  family: readFamily,
  proofs: readProofs,
};
const sameDraftPart = (key, a, b) => draftValue(DRAFT_READERS[key](a)) === draftValue(DRAFT_READERS[key](b));
const changedSinceFiled = (filed, payload) => {
  if (!filed?.amounts) return [];
  const now = filedAmountsOf(payload);
  return Object.keys({ ...filed.amounts, ...now }).filter((key) => {
    // A year filed before investments were asked for has none: blank is the same as none.
    if (key in DRAFT_READERS) return !sameDraftPart(key, filed.amounts[key], now[key]);
    // The spouse's income is on the return only with the spouse amount claimed (it is also typed
    // for the child benefit, which is not on the return).
    if (key === 'spouseNetIncome' && !filed.amounts.claimSpouse && !now.claimSpouse) return false;
    // A field asked for only after the year was filed, still at its default, is no change.
    if (!(key in filed.amounts) && isBlankDraftValue(now[key])) return false;
    if (!(key in now) && isBlankDraftValue(filed.amounts[key])) return false;
    return draftValue(filed.amounts[key] ?? '') !== draftValue(now[key] ?? '');
  });
};

// What the filed banner calls each field
const FIELD_NAMES = {
  province: 'province',
  employmentIncome: 'employment income',
  taxDeducted: 'tax deducted',
  cppPaid: 'CPP paid',
  eiPaid: 'EI paid',
  rppContributions: 'RPP contributions',
  unionDues: 'union dues',
  rrspContribution: 'RRSP',
  fhsaContribution: 'FHSA',
  childCareExpenses: 'child care',
  wfhExpenses: 'work from home',
  wfhMode: 'work from home',
  wfhCalc: 'work from home',
  spouseTuitionTransfer: 'tuition transfer',
  otherDeductions: 'other deductions',
  donations: 'donations',
  otherIncome: 'other income',
  investments: 'investments',
  incomeSlips: 'pensions and benefits',
  business: 'rental and self-employment',
  credits: 'credits',
  residence: 'dates of entry and departure',
  proofs: 'documents',
  claimSpouse: 'spouse amount',
  spouseNetIncome: "spouse's net income",
  noT4: 'No T4',
  family: 'family',
  spousalPays: 'who pays into the spousal RRSP',
  spousalAccounts: 'spousal RRSP accounts',
  t4Slips: 'T4 slips',
  whatIfExtraRrsp: 'what-if contribution',
  filed: 'marked as filed',
};
const changedNames = (keys) => [...new Set(keys.map((key) => FIELD_NAMES[key] || key))];
// A field a saved year never had is the same as an empty one: nothing typed, the default kept.
const BLANK_WFH = draftValue(readWorkFromHome());
const BLANK_INVESTMENTS = draftValue(readInvestments());
const BLANK_INCOME_SLIPS = draftValue(readIncomeSlips());
const BLANK_BUSINESS = draftValue(readBusiness());
const BLANK_CREDITS = draftValue(readCredits());
const BLANK_RESIDENCE = draftValue(readResidence());
const BLANK_FAMILY = draftValue(readFamily());
const BLANK_PROOFS = draftValue(readProofs());
const isBlankDraftValue = (v) =>
  v === undefined ||
  v === null ||
  v === false ||
  v === 'amount' ||
  Number(v) === 0 ||
  (Array.isArray(v) && v.length === 0) ||
  draftValue(v) === BLANK_WFH ||
  draftValue(v) === BLANK_INVESTMENTS ||
  draftValue(v) === BLANK_INCOME_SLIPS ||
  draftValue(v) === BLANK_BUSINESS ||
  draftValue(v) === BLANK_CREDITS ||
  draftValue(v) === BLANK_RESIDENCE ||
  draftValue(v) === BLANK_FAMILY ||
  draftValue(v) === BLANK_PROOFS;

const T4_BOXES = ['box14', 'box16', 'box16a', 'box18', 'box20', 'box22', 'box44', 'box52'];
const hasT4 = (boxes) => boxes?.box14 !== null && boxes?.box14 !== undefined;
const sameSlip = (a, b) => T4_BOXES.every((k) => (a?.[k] ?? null) === (b?.[k] ?? null));
// Says when a photo's first reading found enough of the slip
const photoReadEnough = (text) => {
  const read = readT4FromOcrText(text);
  return Boolean(read && read.boxes.box22 !== null && read.detectedCount >= 4);
};

// Whole dollars for everything but the refund itself
const formatSignedCurrency = (v) => `${v >= 0 ? '+' : '-'}${formatCurrency(Math.abs(v), 'CAD')}`;
const dollars = (v) => formatCurrency(Math.round(Number(v) || 0), 'CAD', { decimals: 0 });
const minusDollars = (v) => (Math.round(Number(v) || 0) > 0 ? `-${dollars(v)}` : dollars(0));

const cents = (v) => formatCurrency(Number(v) || 0, 'CAD').replace('$', '');
const whole = (v) => formatCurrency(Math.floor(Number(v) || 0), 'CAD', { decimals: 0 }).replace('$', '');

// The result laid out like the Summary on page 2 of a CRA notice of assessment, line by line
function NoticeSummary({ result, province, taxYear }) {
  const refund = result.refundOrOwing >= 0;
  const rows = noticeRows(result, province).map((row) => [
    row.line,
    row.label,
    row.kind === 'whole' ? whole(row.amount) : cents(row.amount),
    row.strong ? 'strong' : undefined,
  ]);
  return (
    <div className={styles.notice}>
      <div className={styles.noticeHead}>
        <h3 className={styles.noticeTitle}>Summary · {taxYear}</h3>
      </div>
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

  const [taxYear, setTaxYear] = useState(currentYear);
  const spouseLink = useSpouseLink();
  const linkedSpouse = spouseLink.link?.status === 'accepted' ? spouseLink.spouse : null;

  // Every RRSP account and entry, to mark which are spousal.
  const allRrsp = useMemo(
    () =>
      (buildRegisteredContributions({ accounts, transactions, manualEntries: contributionEntries, fxRate }).byType ||
        []).find((g) => g.accountType === 'RRSP'),
    [accounts, transactions, contributionEntries, fxRate]
  );
  // RRSP accounts and entries the member marked as spousal, where the name does not say so.
  const [spousalAccounts, setSpousalAccounts] = useState(() => {
    const marked = mergeDraftStores(initialSavedDrafts, readLocalDrafts())?.[String(currentYear)]?.spousalAccounts;
    return Array.isArray(marked) ? marked : [];
  });
  // What the linked spouse said they paid into this member's spousal RRSP: the one with that amount.
  const spousePaid = Number(linkedSpouse?.drafts?.[String(taxYear)]?.spousalPaid) || 0;
  const matchedSpousal = useMemo(
    () => matchSpousePaid(rrspSources(allRrsp, taxYear), spousePaid),
    [allRrsp, taxYear, spousePaid]
  );
  const isSpousal = useCallback(
    (item) => isSpousalRrsp(item) || markedSpousal(String(item?.id), spousalAccounts, matchedSpousal),
    [spousalAccounts, matchedSpousal]
  );

  // A spousal RRSP in this member's name is paid into by their spouse, who deducts it: left out
  // of this return's RRSP, and counted on its own so the spouse's return can be told.
  const syncedSummary = useMemo(
    () =>
      buildRegisteredContributions({
        accounts: accounts.filter((a) => !isSpousal(a)),
        transactions,
        manualEntries: contributionEntries.filter((e) => !isSpousal(e)),
        fxRate,
      }),
    [accounts, transactions, contributionEntries, fxRate, isSpousal]
  );
  const spousalSummary = useMemo(
    () =>
      buildRegisteredContributions({
        accounts: accounts.filter(isSpousal).map((a) => ({ ...a, accountType: 'RRSP' })),
        transactions,
        manualEntries: contributionEntries.filter(isSpousal).map((e) => ({ ...e, accountType: 'RRSP' })),
        fxRate,
      }),
    [accounts, transactions, contributionEntries, fxRate, isSpousal]
  );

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

  // TFSA over-contribution, only on the room CRA states: this year's limit alone leaves out the
  // unused room of earlier years, so it would warn wrongly.
  const tfsaOver = useMemo(() => {
    const room = roomByType.TFSA;
    if (!room || room.overContributed <= 0) return null;
    if (!room.isPersonal) return { estimate: true, amount: room.overContributed };
    const group = (syncedSummary.byType || []).find((g) => g.accountType === 'TFSA');
    const result = tfsaExcess({ year: taxYear, roomAtJan1: room.limit, transactions: group?.transactions || [] });
    return { estimate: false, amount: room.overContributed, ...result };
  }, [roomByType, syncedSummary, taxYear]);

  const rrspLimit = Number(roomByType.RRSP?.limit ?? roomByType.RRSP?.estimatedLimit ?? getRrspDollarLimit(taxYear));
  const fhsaLimit = Number(roomByType.FHSA?.limit ?? roomByType.FHSA?.estimatedLimit ?? FHSA_ANNUAL_LIMIT);

  const [savedDrafts, setSavedDrafts] = useState(() =>
    mergeDraftStores(initialSavedDrafts, readLocalDrafts())
  );
  // What the account has: changes stay on this device until the save button on the page sends them
  const [accountDrafts, setAccountDrafts] = useState(() =>
    initialSavedDrafts && typeof initialSavedDrafts === 'object' ? initialSavedDrafts : {}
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

  // Where this return's own RRSP figure comes from: the accounts ('auto'), CRA, or typed in.
  const ownRrspFrom = useMemo(() => {
    const group = (syncedSummary.byType || []).find((g) => g.accountType === 'RRSP');
    const mode = group?.byYearMap?.[String(taxYear)]?.sourceMode || 'auto';
    if (mode === 'auto') return 'auto';
    return mode === 'cra' || mode === 'verified' ? 'cra' : 'typed';
  }, [syncedSummary, taxYear]);

  const spousalRrsp = useMemo(() => {
    const group = (spousalSummary.byType || []).find((g) => g.accountType === 'RRSP');
    return Number(group?.byYearMap?.[String(taxYear)]?.contributions || 0);
  }, [spousalSummary, taxYear]);
  const [addedSpouseRrsp, setAddedSpouseRrsp] = useState({});
  // Both spouses may see a spousal RRSP; whoever pays into it deducts it. Asked once a year.
  const [spousalPays, setSpousalPays] = useState(initialDraft?.spousalPays || '');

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
  // { at, amounts }: the year is filed and matched the notice of assessment with these amounts
  const [filed, setFiled] = useState(initialDraft?.filed || null);
  // A filed year is locked until unlocked here; the unlock lasts while the year stays open
  const [unlockedYear, setUnlockedYear] = useState(null);
  const [spouseNetIncome, setSpouseNetIncome] = useState(initialDraft?.spouseNetIncome ?? '0');
  // Filing together: with the spouse's account linked, their net income comes from what they saved
  // A spouse who hides their figures (Settings) sends only their net income, used but not shown
  const spouseHidden = Boolean(linkedSpouse?.hidden);
  const linkedSpouseResult = useMemo(() => {
    const draft = linkedSpouse?.drafts?.[String(taxYear)];
    return draft && !spouseHidden ? taxResultFromDraft(draft, taxYear) : null;
  }, [linkedSpouse, taxYear, spouseHidden]);
  const hiddenSpouseIncome = spouseHidden ? linkedSpouse?.drafts?.[String(taxYear)]?.netIncome : undefined;
  const linkedSpouseIncome = linkedSpouseResult
    ? linkedSpouseResult.netIncome
    : hiddenSpouseIncome !== undefined
      ? Number(hiddenSpouseIncome) || 0
      : null;
  const spouseIncomeUsed = linkedSpouseIncome ?? spouseNetIncome;
  // What the linked spouse's spousal RRSP received: contributions this member may have made
  const spouseSpousalRrsp = Number(linkedSpouse?.drafts?.[String(taxYear)]?.spousalRrsp) || 0;
  // Not answered here: the linked spouse's answer, turned round
  const spouseSaidPays = linkedSpouse?.drafts?.[String(taxYear)]?.spousalPays;
  const spousalPaysNow = spousalPays || (spouseSaidPays === 'me' ? 'spouse' : spouseSaidPays === 'spouse' ? 'me' : '');
  // The T4 slips of this year, added up into the boxes above: one per employer
  const [t4Slips, setT4Slips] = useState(() =>
    Array.isArray(initialDraft?.t4Slips) ? initialDraft.t4Slips : []
  );
  const [photoProgress, setPhotoProgress] = useState(null);

  // Contributions & Additional Deductions (pre-filled from saved draft or synced RRSP/FHSA)
  const [rrspContribution, setRrspContribution] = useState(
    () => initialDraft?.rrspContribution ?? toInputStr(syncedByType.RRSP)
  );
  // Once the spouse's answer marks the spousal RRSP, it comes out of this return's RRSP: here
  // the figure still has it in, as it was before. Once a year and amount, so a later edit stays.
  // Done while drawing, as React allows for this component's own state.
  const [tookOutSpousal, setTookOutSpousal] = useState('');
  const spousalDone = `${taxYear}:${spousalRrsp}`;
  if (
    matchedSpousal.length > 0 &&
    spousalPaysNow === 'spouse' &&
    spousalRrsp > 0 &&
    tookOutSpousal !== spousalDone
  ) {
    setTookOutSpousal(spousalDone);
    const own = Number(syncedByType.RRSP) || 0;
    if (Math.abs((Number(rrspContribution) || 0) - (own + spousalRrsp)) < 0.01) {
      setRrspContribution(toInputStr(own));
    }
  }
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
  const [carryNotice, setCarryNotice] = useState('');
  const [carryOpen, setCarryOpen] = useState(false);
  const wfhClaim = wfhMode === 'calculate' ? calculateWorkFromHome(wfhCalc).total : Number(wfhExpenses) || 0;
  const [spouseTuitionTransfer, setSpouseTuitionTransfer] = useState(
    initialDraft?.spouseTuitionTransfer ?? '0'
  );
  const [otherDeductions, setOtherDeductions] = useState(
    initialDraft?.otherDeductions ?? '0'
  );
  const [donations, setDonations] = useState(initialDraft?.donations ?? '0');
  const [otherIncome, setOtherIncome] = useState(initialDraft?.otherIncome ?? '0');
  // Interest, dividends and capital gains, from the T5, T3 and T5008 slips
  const [investments, setInvestments] = useState(() => readInvestments(initialDraft?.investments));
  // Pensions, benefits and other slips: T4A(OAS), T4A(P), T4A, T4RIF, T4E and T4RSP
  const [incomeSlips, setIncomeSlips] = useState(() => readIncomeSlips(initialDraft?.incomeSlips));
  const setIncomeSlip = (key) => (value) => setIncomeSlips((before) => ({ ...before, [key]: value }));
  // Spousal RRSP withdrawals within 3 years of a deposit (Form T2205), from each other's saved
  // numbers when linked: what the spouse paid into a spousal RRSP for this member, this year and
  // the 2 before, and what the spouse took out of a spousal RRSP this member paid into.
  const lastThreeYears = [taxYear, taxYear - 1, taxYear - 2].map(String);
  const spouseDrafts = linkedSpouse?.drafts || null;
  const spouseDepositsForMe = spouseDrafts
    ? lastThreeYears.reduce((sum, yr) => sum + (Number(spouseDrafts[yr]?.spousalPaid) || 0), 0)
    : null;
  const myDepositsForSpouse = spouseDrafts
    ? lastThreeYears.reduce(
        (sum, yr, i) =>
          sum +
          (i === 0
            ? spousalPaysNow === 'me'
              ? Number(spousalRrsp) || 0
              : 0
            : Number(savedDrafts[yr]?.spousalPaid) || 0),
        0
      )
    : null;
  const spouseSlips = spouseDrafts?.[String(taxYear)]?.incomeSlips || {};
  const taxedToMe = spouseDrafts
    ? Math.min(
        Number(spouseSlips.spousalRrspWithdrawal) || 0,
        Number(spouseSlips.rrspIncome) || 0,
        myDepositsForSpouse
      )
    : null;
  // The spouse's return as they saved it, for pension splitting: what they give this member (at
  // most half of their eligible pension), and how much of it counts for this member's pension
  // amount: all of it at 65 or older, else only the registered pension part (T1032, Step 4).
  const spouseInputs = useMemo(
    () => (spouseDrafts?.[String(taxYear)] ? provenInputsFromDraft(spouseDrafts[String(taxYear)], taxYear) : null),
    [spouseDrafts, taxYear]
  );
  const spouseEligible = spouseInputs ? spouseInputs.pensionIncome + (spouseInputs.age65 ? spouseInputs.rrifIncome : 0) : 0;
  const splitToMe = spouseInputs ? Math.min(spouseInputs.pensionSplitOut, spouseEligible / 2) : null;
  const splitToMeEligible =
    splitToMe === null
      ? null
      : incomeSlips.age65 || !(spouseEligible > 0)
        ? splitToMe
        : (splitToMe * spouseInputs.pensionIncome) / spouseEligible;
  // The slips as worked out: the spousal RRSP amounts and the pension split to this member come
  // from the link when there is one.
  const slipsNow = useMemo(
    () =>
      spouseDrafts === null
        ? incomeSlips
        : {
            ...incomeSlips,
            spouseSpousalContributions: String(spouseDepositsForMe),
            attributedRrspIncome: String(taxedToMe),
            pensionSplitIn: String(splitToMe ?? 0),
          },
    [incomeSlips, spouseDrafts, spouseDepositsForMe, taxedToMe, splitToMe]
  );
  // Rental (T776) and self-employment (T2125)
  const [business, setBusiness] = useState(() => readBusiness(initialDraft?.business));
  // Part-year residents: the dates of entry and departure (T1, page 1)
  const [residence, setResidence] = useState(() => readResidence(initialDraft?.residence));
  const setBusinessField = (key) => (value) => setBusiness((before) => ({ ...before, [key]: value }));
  // Medical, disability, tuition, the eligible dependant and the like (Phase 4)
  const [credits, setCredits] = useState(() => readCredits(initialDraft?.credits));
  const setCredit = (key) => (value) => setCredits((before) => ({ ...before, [key]: value }));
  const [family, setFamily] = useState(() => readFamily(initialDraft?.family));
  // Documents behind child care and the tuition transfer, read on this device (only what was read is kept)
  const [proofs, setProofs] = useState(() => readProofs(initialDraft?.proofs));
  // No T4 for the year: didn't work, or only other income. The return is still made, from the rest.
  const [noT4, setNoT4] = useState(Boolean(initialDraft?.noT4));
  const setInvestment = (key) => (value) => setInvestments((before) => ({ ...before, [key]: value }));
  // The numbers panel in tabs, so each part fits without a long scroll
  const [sheetTab, setSheetTab] = useState('income');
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
      investments,
      incomeSlips: slipsNow,
      business,
      residence,
      credits,
      proofs,
      family,
      whatIfExtraRrsp,
      t4Slips,
      noT4,
      // Told to the linked spouse only when they are the one who pays in
      spousalRrsp: spousalPaysNow === 'spouse' ? toInputStr(spousalRrsp) : '0',
      // What this member paid into their spouse's spousal RRSP, so the spouse's return leaves it out
      spousalPaid: spousalPaysNow === 'me' ? toInputStr(spousalRrsp) : '0',
      spousalPays,
      spousalAccounts,
      claimSpouse,
      spouseNetIncome,
      filed,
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
      investments,
      slipsNow,
      business,
      residence,
      credits,
      proofs,
      family,
      whatIfExtraRrsp,
      t4Slips,
      noT4,
      spousalRrsp,
      spousalPaysNow,
      spousalPays,
      spousalAccounts,
      claimSpouse,
      spouseNetIncome,
      filed,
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
      setInvestments(readInvestments(saved.investments));
      setIncomeSlips(readIncomeSlips(saved.incomeSlips));
      setBusiness(readBusiness(saved.business));
      setResidence(readResidence(saved.residence));
      setCredits(readCredits(saved.credits));
      setProofs(readProofs(saved.proofs));
      setFamily(readFamily(saved.family));
      if (saved.whatIfExtraRrsp !== undefined) setWhatIfExtraRrsp(Number(saved.whatIfExtraRrsp) || 0);
      setT4Slips(Array.isArray(saved.t4Slips) ? saved.t4Slips : []);
      setNoT4(Boolean(saved.noT4));
      setSpousalPays(saved.spousalPays || '');
      // Marked once, kept for the years saved before it was.
      if (Array.isArray(saved.spousalAccounts)) setSpousalAccounts(saved.spousalAccounts);
      setClaimSpouse(Boolean(saved.claimSpouse));
      setFiled(saved.filed || null);
      setSpouseNetIncome(saved.spouseNetIncome ?? '0');
      return;
    }
    // A year with nothing saved starts empty: its income comes from its own T4 slips, never from
    // the year shown before. Province carries over; the spouse amount starts off, and comes with
    // Copy from an earlier year when wanted.
    setClaimSpouse(false);
    setSpouseNetIncome('0');
    setFiled(null);
    setT4Slips([]);
    setNoT4(false);
    // Who pays into the spousal RRSP stays the same from year to year
    setSpousalPays(draftsMap?.[String(Number(yr) - 1)]?.spousalPays || '');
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
    setInvestments(readInvestments());
    setIncomeSlips(readIncomeSlips());
    setBusiness(readBusiness());
    setResidence(readResidence());
    setCredits(readCredits());
    setProofs(readProofs());
    // The children are the same from one year to the next; the spouse's income is not.
    setFamily(earlierFamilyIn(draftsMap, yr)?.family || readFamily());
    setWhatIfExtraRrsp(0);
    setRrspContribution('0');
    setFhsaContribution('0');

    // Paid into a spousal RRSP by this member: their deduction too
    const paysSpousal = draftsMap?.[String(Number(yr) - 1)]?.spousalPays === 'me';
    const spousalGroup = (spousalSummary.byType || []).find((g) => g.accountType === 'RRSP');
    const spousalThisYear = paysSpousal ? Number(spousalGroup?.byYearMap?.[yrKey]?.contributions || 0) : 0;
    for (const group of syncedSummary.byType || []) {
      if (group.accountType === 'RRSP') {
        setRrspContribution(toInputStr(Number(group.byYearMap?.[yrKey]?.contributions || 0) + spousalThisYear));
      } else if (group.accountType === 'FHSA') {
        setFhsaContribution(toInputStr(group.byYearMap?.[yrKey]?.contributions || 0));
      }
    }
  };

  const handleTaxYearChange = (nextYear) => {
    setCarryNotice('');
    setUnlockedYear(null);
    const nextDrafts = {
      ...savedDrafts,
      [String(taxYear)]: { ...currentDraftPayload, updatedAt: Date.now() },
    };
    setSavedDrafts(nextDrafts);
    writeLocalDrafts(nextDrafts);
    setTaxYear(nextYear);
    applyDraftForYear(nextYear, nextDrafts);
  };

  // Every year as this device has it, with the year shown as it is now
  const savedDraft = savedDrafts[String(taxYear)] || null;
  const deviceDrafts = useMemo(
    () => ({ ...savedDrafts, [String(taxYear)]: { ...savedDraft, ...currentDraftPayload } }),
    [savedDrafts, savedDraft, taxYear, currentDraftPayload]
  );
  const syncedRrsp = toInputStr(syncedByType.RRSP);
  const syncedFhsa = toInputStr(syncedByType.FHSA);
  // Whether this device has numbers the account does not. A year the account never had counts
  // once something is filled in beyond the amounts synced from the accounts.
  // [{ year, fields }]: what this device has that the account does not, shown on the save button
  const unsavedChanges = useMemo(() => {
    const years = new Set([...Object.keys(deviceDrafts), ...Object.keys(accountDrafts)]);
    return [...years].sort().flatMap((yr) => {
      const mine = deviceDrafts[yr];
      const theirs = accountDrafts[yr];
      if (!mine) return theirs ? [{ year: yr, fields: ['cleared'] }] : [];
      const keys = new Set([...Object.keys(mine), ...(theirs ? Object.keys(theirs) : [])]);
      keys.delete('updatedAt');
      const fields = [...keys].filter((key) => {
        const val = mine[key];
        // Worked out from the accounts, not typed: saved along with the rest, never a reason to save
        if (key === 'spousalRrsp') return false;
        // What the spouse's return is told it was paid: a reason to save once it differs
        if (key === 'spousalPaid') return Boolean(theirs) && Number(val || 0) !== Number(theirs[key] || 0);
        if (!theirs) {
          // Carried over or worked out, not typed: a year is not unsaved for these alone
          if (key === 'province' || key === 'family' || key === 'spousalRrsp') return false;
          if (key === 'rrspContribution' && Number(yr) === taxYear) return String(val ?? '') !== syncedRrsp;
          if (key === 'fhsaContribution' && Number(yr) === taxYear) return String(val ?? '') !== syncedFhsa;
          return !isBlankDraftValue(val);
        }
        // Saved before a field was added, the account's copy has no key for it: not a change
        if (key in DRAFT_READERS) return !sameDraftPart(key, val, theirs[key]);
        if (val === undefined || theirs[key] === undefined) {
          return !isBlankDraftValue(val ?? theirs[key]);
        }
        return draftValue(val) !== draftValue(theirs[key]);
      });
      return fields.length ? [{ year: yr, fields }] : [];
    });
  }, [deviceDrafts, accountDrafts, taxYear, syncedRrsp, syncedFhsa]);
  const needsSave = unsavedChanges.length > 0;
  const unsavedText = unsavedChanges.map(({ year, fields }) => `${year}: ${changedNames(fields).join(', ')}`).join('; ');

  // Sends every year's numbers to the account
  const saveToAccount = async () => {
    const stamped = { ...deviceDrafts, [String(taxYear)]: { ...currentDraftPayload, updatedAt: Date.now() } };
    setSavedDrafts(stamped);
    writeLocalDrafts(stamped);
    setSaving(true);
    setSaveNotice('');
    try {
      const res = await saveDraftsToAccount(stamped);
      if (!res.ok) throw new Error('not saved');
      setAccountDrafts(stamped);
      setSaveNotice('Saved to your account');
    } catch {
      setSaveNotice('Could not save. Your numbers are still on this device.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearSavedDraft = () => {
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
    setInvestments(readInvestments());
    setIncomeSlips(readIncomeSlips());
    setBusiness(readBusiness());
    setResidence(readResidence());
    setCredits(readCredits());
    setProofs(readProofs());
    setFamily(readFamily());
    setWhatIfExtraRrsp(0);
    setRrspContribution(toInputStr(syncedByType.RRSP));
    setFhsaContribution(toInputStr(syncedByType.FHSA));
    setT4Slips([]);
    setNoT4(false);
    setClaimSpouse(false);
    setSpouseNetIncome('0');
    setFiled(null);
    // Cleared on this device; the save button on the page clears it in the account too
    setSaveNotice('');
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
    return [
      ...slips,
      { id: `t4-${Date.now()}-${slips.length}`, name, boxes, fromPhoto, provinceOfEmployment: parsed.provinceOfEmployment || null },
    ];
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
  // Copies the amounts that repeat (work from home, child care, donations…) from an earlier year
  const carryFrom = carryOverYear(savedDrafts, taxYear);
  // Only what is not already in this year: once all of it is, the button shows it is done
  const carryAll = carryFrom ? carryOverItems(savedDrafts[String(carryFrom)]) : [];
  const carryLeft = itemsStillToCopy(carryAll, currentDraftPayload);
  const carryYear = carryFrom;
  const carryDone = carryLeft.length === 0;
  const copyFromEarlierYear = (items) => {
    const values = Object.assign({}, ...items.map((item) => item.values));
    const names = items.map((item) => item.name || item.label.toLowerCase());
    setCarryOpen(false);
    if (values.wfhExpenses !== undefined) setWfhExpenses(values.wfhExpenses);
    if (values.wfhMode) setWfhMode(values.wfhMode);
    if (values.wfhCalc) setWfhCalc(values.wfhCalc);
    if (values.childCareExpenses !== undefined) setChildCareExpenses(values.childCareExpenses);
    if (values.donations !== undefined) setDonations(values.donations);
    if (values.otherDeductions !== undefined) setOtherDeductions(values.otherDeductions);
    if (values.claimSpouse) {
      setClaimSpouse(true);
      setSpouseNetIncome(values.spouseNetIncome);
    }
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
    setCarryNotice(`Copied ${list} from ${carryYear}. Check they still apply for ${taxYear}.`);
  };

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

  // Linked, with no children here: the ones the spouse saved on their Tax page
  const spouseFamily = useMemo(() => (linkedSpouse ? familyFromSpouse(linkedSpouse.drafts, taxYear) : null), [linkedSpouse, taxYear]);
  const usingSpouseChildren = Boolean(spouseFamily) && !family.children.some((c) => c.birth);
  const familyNow = useMemo(
    () => (linkedSpouse ? { ...(usingSpouseChildren ? spouseFamily : family), partner: true } : family),
    [linkedSpouse, usingSpouseChildren, spouseFamily, family]
  );
  // What was entered; child care and the tuition transfer count only as far as documents back them (below)
  const enteredInputs = useMemo(
    () => ({
        taxYear,
        province,
        claimSpouse,
        spouseNetIncome: Number(spouseIncomeUsed) || 0,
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
        ...investmentNumbers(investments),
        ...incomeSlipNumbers(slipsNow),
        ...businessNumbers(business),
        ...creditNumbers(credits),
        ...residenceNumbers(residence, taxYear),
        pensionSplitInEligible: splitToMeEligible,
        hasSpouse: Boolean(linkedSpouse) || claimSpouse || Boolean(family.partner),
        ontarioChildren: ontarioReductionChildren(familyNow.children, taxYear),
      }),
    [
      investments,
      slipsNow,
      splitToMeEligible,
      business,
      residence,
      credits,
      linkedSpouse,
      family,
      familyNow,
      taxYear,
      claimSpouse,
      spouseIncomeUsed,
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

  // Child care (Form T778) and the spouse's tuition transfer, as far as checked documents back them
  const withoutChildCare = useMemo(() => calculateCanadianTax({ ...enteredInputs, childCareExpenses: 0 }), [enteredInputs]);
  const spouseDraftNow = linkedSpouse?.drafts?.[String(taxYear)];
  const spouseTransferable = !linkedSpouse
    ? null
    : spouseHidden
      ? (spouseDraftNow?.tuitionTransferable ?? null)
      : Number(readCredits(spouseDraftNow?.credits).tuition) > 0
        ? tuitionTransferable(readCredits(spouseDraftNow?.credits), linkedSpouseResult?.parts?.tuitionUsed)
        : null;
  const livesWithPartner = Boolean(linkedSpouse) || claimSpouse || Boolean(family.partner);
  const proven = useMemo(
    () =>
      provenClaims({
        year: taxYear,
        proofs,
        childCareEntered: childCareExpenses,
        tuitionEntered: spouseTuitionTransfer,
        children: familyNow.children,
        earnedIncome: earnedIncomeOf(enteredInputs, withoutChildCare),
        netIncome: withoutChildCare.netIncomeBeforeAdjustments,
        // The spouse's net income without their own child care claim, as T778 compares them
        otherNetIncome: livesWithPartner ? (Number(spouseIncomeUsed) || 0) + (Number(spouseInputs?.childCareExpenses) || 0) : null,
        transferable: spouseTransferable,
        spouseName: linkedSpouse?.name || '',
        wfhEntered: wfhClaim,
        entered: { ...enteredInputs, fhsaContribution: Number(fhsaContribution) || 0 },
      }),
    [
      taxYear,
      proofs,
      childCareExpenses,
      spouseTuitionTransfer,
      familyNow,
      enteredInputs,
      withoutChildCare,
      livesWithPartner,
      spouseIncomeUsed,
      spouseInputs,
      spouseTransferable,
      linkedSpouse,
      wfhClaim,
      fhsaContribution,
    ]
  );
  const taxInputs = useMemo(
    () => ({
      ...enteredInputs,
      ...proven.inputs,
      // The what-if slider's FHSA adds to what documents back
      fhsaContribution: proven.inputs.fhsaContribution + extraFhsa,
      childCareExpenses: proven.childCare.deduction,
      spouseTuitionTransfer: proven.tuition.transfer,
      wfhExpenses: proven.wfh.deduction,
    }),
    [enteredInputs, proven, extraFhsa]
  );
  const taxResult = useMemo(() => calculateCanadianTax(taxInputs), [taxInputs]);

  // Adding a document: read on this device, checked, and only what was read kept
  const [proofBusy, setProofBusy] = useState('');
  const [proofError, setProofError] = useState({ claim: '', text: '' });
  const addProof = (claim) => async (kind, file) => {
    setProofBusy(`${claim}:${kind}`);
    setProofError({ claim: '', text: '' });
    try {
      const { readDocumentFile } = await import('@/lib/tax/readDocument');
      const { text, fingerprint } = await readDocumentFile(file);
      const read = {
        ...readProof(kind, text),
        ...namesOnDocument(text, {
          childNames: familyNow.children.map((child) => child.name).filter(Boolean),
          spouseName: linkedSpouse?.name || '',
        }),
      };
      const doc = {
        id: `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        kind,
        fileName: file.name,
        fingerprint,
        addedAt: Date.now(),
        amount: Number(read.amount) > 0 ? String(read.amount) : '',
        typed: false,
        read,
      };
      setProofs((before) => {
        const next = { ...before, [claim]: [...before[claim], doc] };
        // The spouse's T2202 shows the months they studied: fill T778 Part C with them, if empty
        if (kind === 't2202' && !before.otherWeeks && Number(read.fullTimeMonths) > 0) {
          Object.assign(next, { otherWeeksIn: 'months', otherWeeks: String(read.fullTimeMonths) });
        }
        if (kind === 't2202' && !before.otherMonths && Number(read.partTimeMonths) > 0) {
          next.otherMonths = String(read.partTimeMonths);
        }
        // An enrolment letter: its weeks at school full time, or its months part time
        if (kind === 'enrolment') {
          const period = studyPeriodIn(read.start, read.end, taxYear);
          if (read.status === 'full' && !before.otherWeeks && period.weeks > 0) Object.assign(next, { otherWeeksIn: 'weeks', otherWeeks: String(period.weeks) });
          if (read.status !== 'full' && !before.otherMonths && period.months > 0) next.otherMonths = String(period.months);
        }
        return next;
      });
    } catch (error) {
      setProofError({
        claim,
        text:
          error?.message === 'unreadable-photo'
            ? 'This browser can’t read that photo (HEIC from an iPhone usually can’t be): save it as JPEG or PDF.'
            : 'Could not read that file. Try a PDF, a photo (JPEG or PNG) or a text file.',
      });
    } finally {
      setProofBusy('');
    }
  };
  const setProofAmount = (claim) => (id, value) =>
    setProofs((before) => ({ ...before, [claim]: before[claim].map((doc) => (doc.id === id ? { ...doc, amount: value, typed: true } : doc)) }));
  const removeProof = (claim) => (id) => setProofs((before) => ({ ...before, [claim]: before[claim].filter((doc) => doc.id !== id) }));
  const proofProps = (claim) => ({
    claim,
    docs: proven[claim].docs,
    held: proven[claim].held,
    busy: proofBusy.startsWith(`${claim}:`) ? proofBusy.split(':')[1] : '',
    error: proofError.claim === claim ? proofError.text : '',
    onAdd: addProof(claim),
    onAmount: setProofAmount(claim),
    onRemove: removeProof(claim),
    taxYear,
  });

  // A documented deduction or credit (DOCUMENTED): what counts, why some doesn't, and its documents
  const docShown = (claim) => Boolean(proven[claim].entered) || proofs[claim].length > 0;
  const docBadge = (claim) =>
    docShown(claim) &&
    (DOCUMENTED[claim][2] ? (
      <Badge tone={proven[claim].counted ? 'emerald' : 'amber'}>{proven[claim].counted ? 'Counts' : 'Doesn’t count yet'}</Badge>
    ) : (
      <Badge tone={proven[claim].counted > 0 ? 'emerald' : 'amber'}>Counts {formatCurrency(proven[claim].counted, 'CAD')}</Badge>
    ));
  const docHeld = (claim) =>
    proven[claim].held.length > 0 && (
      <small className={styles.heldReason} role="status">
        {proven[claim].held[0]}
      </small>
    );
  // "Include proof", one setting for the whole return, shown on the Deductions and Investments tabs
  const proofToggle = (tab) => (
    <>
      <label className={styles.checkRow}>
        <input
          type="checkbox"
          checked={proofs.required}
          onChange={(e) => setProofs((before) => ({ ...before, required: e.target.checked }))}
        />
        <span>
          {tab === 'investments'
            ? 'Include proof: capital losses count only once a T5008 or your broker’s realized gain/loss report is added and checked (or your linked brokerage’s trades show them), and losses of earlier years once your notice of assessment is. Gains need no document.'
            : 'Include proof: deductions and credits CRA can ask a receipt or certificate for (child care, tuition, work from home, medical, donations, FHSA…) count only once the document is added and checked'}
        </span>
      </label>
      {!proofs.required && (
        <p className={styles.minimumTaxWarning} role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            Proof isn’t checked: {tab === 'investments' ? 'capital losses count' : 'deductions and credits count'} as you
            enter them. If CRA asks and your receipts, slips or certificates don’t back the amounts, the claims can be
            denied, with interest and possibly penalties. That risk is yours.
          </span>
        </p>
      )}
    </>
  );
  const docList = (claim) => docShown(claim) && <ProofList {...proofProps(claim)} held={[]} label={`Documents for ${DOCUMENTED[claim][1].replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}`} />;

  // Pension splitting with a linked spouse: the split of this member's pension that leaves the
  // least tax for the two of them, by whole percent up to half (Form T1032).
  const bestSplit = useMemo(() => {
    if (!spouseInputs) return null;
    const mine = Number(taxInputs.pensionIncome) + (taxInputs.age65 ? Number(taxInputs.rrifIncome) : 0);
    if (!(mine > 0)) return null;
    const registeredShare = mine > 0 ? Number(taxInputs.pensionIncome) / mine : 0;
    const together = (out) =>
      calculateCanadianTax({ ...taxInputs, pensionSplitOut: out }).totalTax +
      calculateCanadianTax({
        ...spouseInputs,
        pensionSplitIn: out,
        pensionSplitInEligible: spouseInputs.age65 ? out : out * registeredShare,
        spouseNetIncome: spouseInputs.spouseNetIncome,
      }).totalTax;
    const now = together(Math.min(Number(taxInputs.pensionSplitOut) || 0, mine / 2));
    let best = { amount: 0, total: together(0) };
    for (let pct = 1; pct <= 50; pct += 1) {
      const out = Math.round(mine * pct) / 100;
      const total = together(out);
      if (total < best.total - 0.005) best = { amount: out, total };
    }
    return { ...best, saves: now - best.total };
  }, [taxInputs, spouseInputs]);

  const effectiveRrspTotal = (Number(rrspContribution) || 0) + extraRrsp;
  const effectiveFhsaTotal = (Number(fhsaContribution) || 0) + extraFhsa;
  // HBP and LLP repayments are RRSP contributions that use no RRSP room.
  const planRepaid = (Number(incomeSlips.hbpRepaid) || 0) + (Number(incomeSlips.llpRepaid) || 0);
  const rrspOverLimit = Math.max(0, effectiveRrspTotal - planRepaid - rrspLimit);
  const fhsaOverLimit = Math.max(0, effectiveFhsaTotal - fhsaLimit);

  // Filed and matching the notice of assessment: a change afterwards is pointed out
  const filedChanges = changedSinceFiled(filed, currentDraftPayload);
  const locked = Boolean(filed) && unlockedYear !== taxYear;
  const markFiled = (on) => {
    setFiled(on ? { at: new Date().toISOString(), amounts: filedAmountsOf(currentDraftPayload) } : null);
    setUnlockedYear(null);
  };
  const putBackFiled = () => {
    const a = filed?.amounts || {};
    const text = (v, empty = '0') => (v === undefined || v === null ? empty : String(v));
    setProvince(a.province || province);
    setEmploymentIncome(text(a.employmentIncome, ''));
    setTaxDeducted(text(a.taxDeducted, ''));
    setCppPaid(text(a.cppPaid, ''));
    setEiPaid(text(a.eiPaid, ''));
    setRppContributions(text(a.rppContributions));
    setUnionDues(text(a.unionDues));
    setRrspContribution(text(a.rrspContribution));
    setFhsaContribution(text(a.fhsaContribution));
    setChildCareExpenses(text(a.childCareExpenses));
    setWfhExpenses(text(a.wfhExpenses));
    setWfhMode(a.wfhMode === 'calculate' ? 'calculate' : 'amount');
    setWfhCalc(readWorkFromHome(a.wfhCalc));
    setSpouseTuitionTransfer(text(a.spouseTuitionTransfer));
    setOtherDeductions(text(a.otherDeductions));
    setDonations(text(a.donations));
    setOtherIncome(text(a.otherIncome));
    setInvestments(readInvestments(a.investments));
    setIncomeSlips(readIncomeSlips(a.incomeSlips));
    setBusiness(readBusiness(a.business));
    setResidence(readResidence(a.residence));
    setCredits(readCredits(a.credits));
    setClaimSpouse(Boolean(a.claimSpouse));
    setSpouseNetIncome(text(a.spouseNetIncome));
  };
  const filedBanner =
    filed && filedChanges.length > 0 ? (
      <div className={styles.filedWarning} role="alert">
        <AlertTriangle size={16} aria-hidden="true" />
        <div>
          <strong>{taxYear} is marked as filed.</strong> These numbers no longer match the ones that
          matched your notice of assessment. Changed: {changedNames(filedChanges).join(', ')}.
          <span className={styles.filedActions}>
            <button type="button" className={styles.pasteLink} onClick={putBackFiled}>
              Put back the filed numbers
            </button>
            <button type="button" className={styles.pasteLink} onClick={() => markFiled(false)}>
              Unmark as filed
            </button>
          </span>
        </div>
      </div>
    ) : null;

  // The PDF is offered once the year has its T4 amounts: what the summary is worked out from.
  // With no T4 for the year, the return is made from the rest.
  const missingForPdf = (noT4 ? [] : [
    [employmentIncome, 'employment income'],
    [taxDeducted, 'income tax deducted'],
    [cppPaid, 'CPP paid'],
    [eiPaid, 'EI paid'],
  ])
    .filter(([value]) => !(Number(value) > 0))
    .map(([, name]) => name);
  const pdfReady = missingForPdf.length === 0;

  // The numbers to copy into filing software, apart from the summary.
  const [filingOpen, setFilingOpen] = useState(false);
  const filingValues = {
    employmentIncome,
    taxDeducted,
    cppPaid,
    eiPaid,
    rppContributions,
    unionDues,
    otherIncome,
    rrspContribution: (Number(rrspContribution) || 0) + extraRrsp,
    fhsaContribution: (Number(fhsaContribution) || 0) + extraFhsa,
    childCareExpenses: proven.childCare.deduction,
    wfhClaim: proven.wfh.deduction,
    spouseTuitionTransfer: proven.tuition.transfer,
    otherDeductions,
    donations,
    claimSpouse,
    spouseNetIncome: spouseIncomeUsed,
    ...investmentNumbers(investments),
    ...incomeSlipNumbers(slipsNow),
    ...businessNumbers(business),
    ...creditNumbers(credits),
    ...residenceNumbers(residence, taxYear),
    ...proven.inputs,
    fhsaContribution: proven.inputs.fhsaContribution + extraFhsa,
    // For the forms: a spouse at the year's end (LIFT, low-income reductions) and children under 19
    hasSpouse: enteredInputs.hasSpouse,
    ontarioChildren: enteredInputs.ontarioChildren,
    // The brokerage's sales, while they still add up to the gains and losses entered
    sales: salesMatch(investments) ? cleanSales(investments.sales) : [],
  };
  // What the summary PDF lists as entered
  const summaryInputs = [
    ['Employment income (box 14)', employmentIncome],
    ['Income tax deducted (box 22)', taxDeducted],
    ['CPP / CPP2 paid', cppPaid],
    ['EI premiums paid', eiPaid],
    ['RPP contributions', rppContributions],
    ['Union dues', unionDues],
    ['Other income', otherIncome],
    ['RRSP contributions', (Number(rrspContribution) || 0) + extraRrsp],
    ['FHSA contributions', proven.inputs.fhsaContribution + extraFhsa],
    ['Child care expenses (Form T778, as documents back them)', proven.childCare.deduction],
    ['Work from home (with the T2200)', proven.wfh.deduction],
    ['Spouse tuition transfer (T2202)', proven.tuition.transfer],
    ['Other deductions', otherDeductions],
    ['Donations', proven.inputs.donations],
    ...(claimSpouse ? [["Spouse's net income (spouse amount claimed)", spouseIncomeUsed]] : []),
    ...INVESTMENT_FIELDS.filter(([key]) => Number(investments[key]) > 0).map(([key, label]) => [
      label,
      CLAIM_OF_INPUT[key] ? proven.inputs[key] : investments[key],
    ]),
    ...INCOME_SLIP_FIELDS.filter(([key]) => Number(incomeSlips[key]) > 0).map(([key, label, where]) => [
      `${label} (${where})`,
      incomeSlips[key],
    ]),
    ...BUSINESS_FIELDS.filter(([key]) => key !== 'rentSharePct' && Number(business[key]) > 0).map(([key, label, where]) => [
      `${label} (${where})`,
      business[key],
    ]),
    ...CREDIT_FIELDS.filter(([key]) => Number(credits[key]) > 0).map(([key, label, where]) => [
      `${label} (${where})`,
      CLAIM_OF_INPUT[key] ? proven.inputs[key] : credits[key],
    ]),
  ];

  // The linked spouse's return as their own page works it out: with this member's net income as theirs
  const spouseReturn = useMemo(() => {
    const draft = linkedSpouse?.drafts?.[String(taxYear)];
    if (!draft || spouseHidden) return null;
    return calculateCanadianTax({ ...provenInputsFromDraft(draft, taxYear), spouseNetIncome: taxResult.netIncome });
  }, [linkedSpouse, taxYear, taxResult.netIncome, spouseHidden]);
  // The Family tab as the account has it, for Undo changes
  const accountYear = accountDrafts[String(taxYear)] || null;
  const familyChanged =
    Boolean(accountYear) &&
    (draftValue(readFamily(accountYear.family)) !== draftValue(family) ||
      (Number(accountYear.spouseNetIncome) || 0) !== (Number(spouseNetIncome) || 0));
  const revertFamily = () => {
    setFamily(readFamily(accountYear?.family));
    setSpouseNetIncome(accountYear?.spouseNetIncome ?? '0');
  };
  const childBenefit = familyBenefit({ family: familyNow, netIncome: taxResult.netIncome, spouseNetIncome: spouseIncomeUsed, taxYear });
  // The GST/HST credit, now the Canada Groceries and Essentials Benefit, from July next year.
  const groceries = taxResult.grossIncome > 0
    ? groceriesBenefit({
        baseYear: taxYear,
        afni: taxResult.netIncome + (familyNow.partner ? Number(spouseIncomeUsed) || 0 : 0),
        ownNetIncome: taxResult.netIncome,
        partner: Boolean(familyNow.partner),
        children: childrenUnder19(familyNow.children, taxYear),
      })
    : null;
  // Ontario's benefits from the return: the Ontario Child Benefit and the Trillium Benefit
  const ontario =
    province === 'ON' && taxResult.grossIncome > 0
      ? ontarioBenefits({
          baseYear: taxYear,
          afni: taxResult.netIncome + (familyNow.partner ? Number(spouseIncomeUsed) || 0 : 0),
          partner: Boolean(familyNow.partner),
          childrenUnder18: childrenUnder18(familyNow.children, taxYear),
          childrenUnder19: childrenUnder19(familyNow.children, taxYear),
          // The OEPTC's seniors are 64 or older at the year's end; the page asks "65 or older"
          senior: Boolean(incomeSlips.age65),
          rent: Number(credits.onRent) || 0,
          propertyTax: Number(credits.onPropertyTax) || 0,
          studentResidence: credits.onStudentResidence === true,
          northern: credits.onNorthern === true,
        })
      : null;
  // BC's and Alberta's child benefits, on the family's adjusted net income
  const familyAfni = taxResult.netIncome + (familyNow.partner ? Number(spouseIncomeUsed) || 0 : 0);
  const under18 = childrenUnder18(familyNow.children, taxYear);
  const bcBenefit =
    province === 'BC' && taxResult.grossIncome > 0 && under18 > 0
      ? bcFamilyBenefit({ baseYear: taxYear, afni: familyAfni, children: under18, singleParent: !familyNow.partner })
      : null;
  const abBenefit =
    province === 'AB' && taxResult.grossIncome > 0 && under18 > 0
      ? albertaChildFamilyBenefit({
          baseYear: taxYear,
          afni: familyAfni,
          children: under18,
          // The family's working income: this member's (a spouse's isn't known here)
          workingIncome: (Number(employmentIncome) || 0) + Math.max(0, Number(taxResult.selfEmploymentIncome) || 0),
        })
      : null;
  // Instalments: this year's net tax owing, and the 2 years before from their saved returns
  const earlierOwing = useMemo(() => {
    const out = {};
    for (const y of [taxYear - 1, taxYear - 2]) {
      try {
        out[y] = taxResultFromDraft(savedDrafts[String(y)], y)?.netTaxOwing ?? null;
      } catch {
        out[y] = null;
      }
    }
    return out;
  }, [savedDrafts, taxYear]);
  const instalments = instalmentPlan({
    year: taxYear,
    province,
    owingByYear: { ...earlierOwing, [taxYear]: taxResult.netTaxOwing },
    amountDue: taxResult.instalmentTotal,
  });
  const isRefund = taxResult.refundOrOwing >= 0;
  const refundText = `${isRefund ? '+' : '-'}${formatCurrency(Math.abs(taxResult.refundOrOwing), 'CAD')}`;


  const [sheetOpen, setSheetOpen] = useState(false);
  // Asking before Reset clears the year shown.
  const [confirmReset, setConfirmReset] = useState(false);
  const hasIncome =
    Number(employmentIncome) > 0 || Number(otherIncome) > 0 || hasIncomeSlips(incomeSlips) || hasBusinessIncome(business);
  // Provinces of employment on the slips (box 10) other than the year's province of residence
  const workedElsewhere = [
    ...new Set(t4Slips.map((slip) => slip.provinceOfEmployment).filter((code) => code && !['ZZ', 'US', province].includes(code))),
  ];
  const closeSheet = useCallback(() => setSheetOpen(false), []);

  // A tooltip near the screen's edge moves sideways to stay fully on screen (phones especially).
  // Worked out from its button and its width, not its box: that moves while it fades in.
  const keepTipOnScreen = (event) => {
    const wrap = event.target.closest?.(`.${styles.tipWrap}`);
    const tip = wrap?.querySelector(`.${styles.tip}`);
    if (!tip) return;
    const anchor = wrap.getBoundingClientRect();
    const width = tip.offsetWidth;
    const screen = document.documentElement.clientWidth;
    const left = anchor.left + anchor.width / 2 - width / 2;
    const shift = left < 8 ? 8 - left : left + width > screen - 8 ? screen - 8 - (left + width) : 0;
    tip.style.setProperty('--tip-shift', `${Math.round(shift)}px`);
  };

  return (
    <div className={styles.page} onMouseOver={keepTipOnScreen} onFocus={keepTipOnScreen}>
      <PageHeader
        title="Tax refund"
        subtitle="See your refund or what you owe, from your T4 slip, RRSP, FHSA and other deductions."
        className={styles.header}
      >
        <FilterPillDropdown
          phoneShort
          ariaLabel="Province or territory"
          value={province}
          options={province === 'QC' ? PROVINCE_OPTIONS_WITH_QC : PROVINCE_OPTIONS}
          onChange={setProvince}
          isActive={false}
          disabled={locked}
        />
        <FilterPillDropdown
          phoneShort
          prefix="Tax year"
          ariaLabel="Tax year"
          value={taxYear}
          options={YEAR_OPTIONS}
          onChange={(y) => handleTaxYearChange(Number(y))}
          isActive={false}
        />
        <span className={styles.tipWrap}>
          <button
            type="button"
            className={styles.saveIconBtn}
            onClick={() => setFilingOpen(true)}
            aria-label="Export"
            aria-describedby="export-tip"
          >
            <FileOutput size={16} aria-hidden="true" />
          </button>
          <span id="export-tip" role="tooltip" className={styles.tip}>
            Export {taxYear}: the summary PDF, or the T1 worksheet as PDF, Excel or JSON, with the numbers by
            return line to copy into your filing software
          </span>
        </span>
        <span className={styles.tipWrap}>
          <button
            type="button"
            className={styles.saveIconBtn}
            onClick={saveToAccount}
            disabled={saving || !needsSave}
            aria-label={needsSave ? 'Save to your account' : 'Saved in your account'}
            aria-describedby="save-tip"
          >
            {saving ? (
              <Loader2 size={16} className={styles.spin} aria-hidden="true" />
            ) : needsSave ? (
              <Save size={16} aria-hidden="true" />
            ) : (
              <Check size={16} aria-hidden="true" />
            )}
            {needsSave && !saving && <span className={styles.saveDot} aria-hidden="true" />}
          </button>
          <span id="save-tip" role="tooltip" className={styles.tip}>
            {needsSave ? `Save to your account. Not in it yet: ${unsavedText}` : 'Saved in your account'}
          </span>
        </span>
        {saveNotice && (
          <span className={styles.saveStatus} role="status">
            {saveNotice}
          </span>
        )}
      </PageHeader>

      {filedBanner}
      {province === 'QC' && (
        <p className={styles.bannerWarn} role="alert">
          Quebec residents file their provincial tax on a separate return (the TP-1) with Revenu Québec, and this page
          doesn&apos;t do that one. The federal part here is right; the Quebec part is only a rough estimate. If you
          lived somewhere else on December 31, pick that province.
        </p>
      )}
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
            {spouseReturn && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                {linkedSpouse.name}&apos;s estimated {spouseReturn.refundOrOwing >= 0 ? 'refund' : 'amount owing'}:{' '}
                <strong className={spouseReturn.refundOrOwing >= 0 ? styles.positive : styles.negative}>
                  {formatSignedCurrency(spouseReturn.refundOrOwing)}
                </strong>
                , from their Tax page.
              </div>
            )}
            {groceries && groceries.amount > 0 && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Canada Groceries and Essentials Benefit (formerly the GST/HST credit) from July {taxYear + 1}: about{' '}
                <strong className={styles.positive}>{formatCurrency(groceries.amount, 'CAD')}</strong> a year, paid every 3
                months{groceries.estimate ? `, on ${groceries.tableYear}'s amounts until the ${taxYear} ones are out` : ''}
                {familyNow.partner ? ' (one of you receives it)' : ''}.
              </div>
            )}
            {ontario && ontario.otb > 0 && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Ontario Trillium Benefit from July {taxYear + 1}: about{' '}
                <strong className={styles.positive}>{formatCurrency(ontario.otb, 'CAD')}</strong> a year (sales tax credit{' '}
                {formatCurrency(ontario.ostc, 'CAD')}
                {ontario.oeptc > 0 ? `, energy and property tax credit ${formatCurrency(ontario.oeptc, 'CAD')}` : ''}
                {ontario.noec > 0 ? `, Northern Ontario energy credit ${formatCurrency(ontario.noec, 'CAD')}` : ''})
                {ontario.estimate ? `, on ${ontario.tableYear}'s amounts until the ${taxYear} ones are out` : ''}
                {!(Number(credits.onRent) > 0 || Number(credits.onPropertyTax) > 0)
                  ? '. Add rent or property tax paid (Deductions, ON-BEN) for the energy and property tax credit'
                  : ''}
                .
              </div>
            )}
            {ontario && ontario.ocb > 0 && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Ontario Child Benefit from July {taxYear + 1}: about{' '}
                <strong className={styles.positive}>{formatCurrency(ontario.ocbMonthly, 'CAD')}</strong> a month, paid with the
                Canada Child Benefit
                {ontario.estimate ? `, on ${ontario.tableYear}'s amounts until the ${taxYear} ones are out` : ''}.
              </div>
            )}
            {bcBenefit && bcBenefit.yearly > 0 && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                BC family benefit from July {taxYear + 1}: about{' '}
                <strong className={styles.positive}>{formatCurrency(bcBenefit.monthly, 'CAD')}</strong> a month, paid with the
                Canada Child Benefit
                {bcBenefit.estimate ? `, on ${bcBenefit.tableYear}'s amounts until the ${taxYear} ones are out` : ''}.
              </div>
            )}
            {abBenefit && (abBenefit.yearly > 0 || abBenefit.workingReduced) && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Alberta child and family benefit from July {taxYear + 1}:{' '}
                {abBenefit.yearly > 0 ? (
                  <>
                    about <strong className={styles.positive}>{formatCurrency(abBenefit.quarterly, 'CAD')}</strong> in each of
                    August, November, February and May
                  </>
                ) : (
                  'no base component at this income'
                )}
                {abBenefit.workingReduced
                  ? '. The working component is reduced at this income: not estimated here'
                  : familyNow.partner
                    ? ' (the working component from your working income only)'
                    : ''}
                {abBenefit.estimate ? `, on ${abBenefit.tableYear}'s amounts until the ${taxYear} ones are out` : ''}.
              </div>
            )}
            {instalments.nextYear && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }} role="note" aria-label="Instalments">
                Your net tax owing is {formatCurrency(taxResult.netTaxOwing, 'CAD')}, over{' '}
                {formatCurrency(instalments.threshold, 'CAD')}
                {instalments.thisYear
                  ? `, as in ${taxYear - 1} or ${taxYear - 2}: tax for ${taxYear} was due by instalments, and CRA charges interest if it sent reminders that weren't paid`
                  : instalments.thisYearUnknown
                    ? `. If it was over ${formatCurrency(instalments.threshold, 'CAD')} in ${taxYear - 1} or ${taxYear - 2} too, tax for ${taxYear} was due by instalments`
                    : ''}
                . CRA may ask for instalments for {instalments.nextYear.year}: with this return (the prior-year option),{' '}
                <strong>{formatCurrency(instalments.nextYear.payment, 'CAD')}</strong> on each of{' '}
                {new Intl.ListFormat('en-CA').format(instalments.nextYear.dates)}, {instalments.nextYear.year}. They&apos;re only
                owed if {instalments.nextYear.year}&apos;s net tax owing is over {formatCurrency(instalments.threshold, 'CAD')}{' '}
                too; more tax deducted at source (Form TD1) avoids them.
              </div>
            )}
            {childBenefit && (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Canada Child Benefit from {childBenefit.from}: about{' '}
                <strong className={styles.positive}>{formatCurrency(childBenefit.firstMonth, 'CAD')}</strong> a month
                {familyNow.partner && familyNow.recipient === 'spouse' ? ', paid to your spouse' : ''}.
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
                : [noT4 ? 'No T4 this year' : 'Add your T4 to see your refund']),
              `RRSP ${dollars(effectiveRrspTotal)}`,
              `FHSA ${dollars(effectiveFhsaTotal)}`,
            ].map((item, index) => (
              <span key={item}>
                {index > 0 && <span className={styles.dot} aria-hidden="true">·</span>}
                {item}
              </span>
            ))}
            {!hasIncome ? null : needsSave ? (
              <span className={styles.stateTemp} title={unsavedText}>
                {unsavedChanges.some(({ year }) => year === String(taxYear))
                  ? 'Not saved'
                  : `${unsavedChanges.map(({ year }) => year).join(', ')} not saved`}
              </span>
            ) : (
              <span className={styles.stateSaved}>Saved</span>
            )}
            {filed && (
              <span className={filedChanges.length ? styles.stateTemp : styles.stateSaved}>
                {filedChanges.length ? 'Filed · changed since' : 'Filed'}
              </span>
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

        {/* Whether the year is ready to file: its T4 amounts are in, so the PDF can be made */}
        {!filed && (
          <p
            className={`${styles.readyNote} ${pdfReady ? styles.readyNoteOn : ''}`}
            role="status"
          >
            {pdfReady ? (
              <>
                <Check size={15} aria-hidden="true" />
                <span>
                  <strong>Ready to file with CRA.</strong> Your {taxYear} summary PDF and T1 worksheet are ready in Export at the top.
                </span>
              </>
            ) : (
              <span>
                To get {taxYear} ready to file, add {missingForPdf.join(', ')}. The summary PDF and T1 worksheet in Export turn on then.
              </span>
            )}
          </p>
        )}
        <NoticeSummary
          result={taxResult}
          province={province}
          taxYear={taxYear}
        />

        <label className={`${styles.checkRow} ${styles.filedRow}`}>
          <input type="checkbox" checked={Boolean(filed)} onChange={(e) => markFiled(e.target.checked)} />
          <span>
            Filed with CRA, and these numbers match my notice of assessment (locks the year)
            {filed && (
              <span className={styles.boxTag}>
                {' '}
                · marked {new Date(filed.at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })}
              </span>
            )}
          </span>
        </label>

        <p className={styles.disclaimer}>
          An estimate using the {taxYear} federal rules
          {province === 'QC'
            ? ', with Quebec only roughly estimated'
            : ` and ${provinceName(province)}'s ${taxYear} rules${province === 'ON' ? ' (with the health premium and surtax)' : ''}`},
          the basic personal, age, pension, spouse and Canada employment amounts, CPP and EI. It does not include
          medical expenses, other credits or benefits like the Ontario Trillium Benefit. Check with
          CRA or a tax professional before you file.
        </p>
      </section>

      {filingOpen && (
        <FilingHelperModal
          taxYear={taxYear}
          province={province}
          result={taxResult}
          values={filingValues}
          summary={{ inputs: summaryInputs, missing: missingForPdf }}
          spouseName={linkedSpouse?.name || ''}
          unproven={proven.unproven}
          onClose={() => setFilingOpen(false)}
        />
      )}
      <PlanSheet
        open={sheetOpen}
        onClose={closeSheet}
        title="Your numbers"
        closeLabel="Close numbers"
        wide
        action={
          <span className={styles.sheetHeadActions}>
            {needsSave ? (
              <em className={styles.tagTemp}>Not saved</em>
            ) : (
              <em className={styles.tagSaved}>Saved</em>
            )}
            {/* Clears the whole year: asked first, below. */}
            <button
              type="button"
              className={styles.resetIcon}
              aria-label="Reset"
              title={`Reset ${taxYear}`}
              aria-expanded={confirmReset}
              disabled={!savedDraft || locked}
              onClick={() => setConfirmReset(!confirmReset)}
            >
              <RotateCcw size={16} aria-hidden="true" />
            </button>
          </span>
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
              {needsSave
                ? 'Changes are kept on this device. Save on the page to keep them in your account.'
                : 'Everything here is saved in your account.'}
            </p>
          </>
        }
      >
        <div className={styles.sheetBody}>
          {confirmReset && (
            <div className={styles.resetConfirm} role="alertdialog" aria-label="Reset the year?">
              <p>
                Clear all of {taxYear}&apos;s numbers? They&apos;re only removed from your account if you then save.
              </p>
              <div className={styles.resetConfirmButtons}>
                <button type="button" className={styles.resetCancel} onClick={() => setConfirmReset(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.resetClear}
                  onClick={() => {
                    setConfirmReset(false);
                    handleClearSavedDraft();
                    setSheetOpen(false);
                  }}
                >
                  Clear
                </button>
              </div>
            </div>
          )}
          {filedBanner}
          {filed && (
            <div className={styles.lockNote}>
              {locked ? <Lock size={15} aria-hidden="true" /> : <LockOpen size={15} aria-hidden="true" />}
              <span>
                {locked
                  ? `${taxYear} is filed, so its numbers are locked.`
                  : `${taxYear} is filed. Unlocked to edit until you switch year.`}
              </span>
              {locked && (
                <button type="button" className={styles.pasteLink} onClick={() => setUnlockedYear(taxYear)}>
                  Unlock to edit
                </button>
              )}
            </div>
          )}
          <div className={styles.sheetYear}>
            <span>These amounts are for</span>
            <span className={styles.sheetYearPickers}>
              <FilterPillDropdown
                prefix="Tax year"
                ariaLabel="Tax year for these amounts"
                value={taxYear}
                options={YEAR_OPTIONS}
                onChange={(y) => handleTaxYearChange(Number(y))}
                isActive={false}
              />
              {/* Each year keeps its own province: someone who moved files with a different one */}
              <FilterPillDropdown
                ariaLabel={`Province or territory for ${taxYear}`}
                value={province}
                options={province === 'QC' ? PROVINCE_OPTIONS_WITH_QC : PROVINCE_OPTIONS}
                onChange={setProvince}
                isActive={false}
                disabled={locked}
              />
            </span>
          </div>
          <SheetTabs
            value={sheetTab}
            onChange={setSheetTab}
            filled={{
              income:
                Number(employmentIncome) > 0 || t4Slips.length > 0 || hasIncomeSlips(incomeSlips) || hasBusinessIncome(business),
              deductions: [rrspContribution, fhsaContribution, childCareExpenses, wfhClaim, otherDeductions, donations, otherIncome, spouseTuitionTransfer].some(
                (value) => Number(value) > 0
              ),
              investments: hasInvestments(investments),
              family: family.partner || family.children.length > 0,
            }}
          />
          <fieldset className={styles.lockSet} disabled={locked}>
          <section
            className={styles.sheetSection}
            aria-label="T4 slip upload and income"
            {...tabPanel('income', sheetTab)}
          >
            <h3 className={styles.sheetHeading}>
              <FileText size={15} aria-hidden="true" />
              T4 slip &amp; income
            </h3>
            {(noT4 || (t4Slips.length === 0 && !(Number(employmentIncome) > 0))) && (
              <label className={styles.checkRow}>
                <input type="checkbox" checked={noT4} onChange={(e) => setNoT4(e.target.checked)} />
                <span>No T4 for {taxYear}: I didn&apos;t work, or had only other income</span>
              </label>
            )}
            {noT4 ? (
              <p className={styles.provinceNote} role="note">
                <Info size={15} aria-hidden="true" />
                <span>
                  Your {taxYear} return is made from the rest: pensions and benefits (below), other income and deductions, investments, and family.
                  Filing with little or no income still matters: it keeps the Canada Child Benefit and the GST/HST credit
                  coming, and it adds to your RRSP room.
                </span>
              </p>
            ) : (
              <>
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
                  aria-label="Text to paste from your slip"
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
                      {slip.provinceOfEmployment && ` · Box 10 ${slip.provinceOfEmployment}`}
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
            {workedElsewhere.length > 0 && (
              <p className={styles.provinceNote} role="note">
                <Info size={15} aria-hidden="true" />
                <span>
                  {workedElsewhere.length === 1 ? 'A T4 shows' : 'Your T4s show'} work in{' '}
                  {workedElsewhere.map(provinceName).join(' and ')} (box 10), and {taxYear} is set to{' '}
                  {provinceName(province)}. Your provincial tax goes by where you lived on December 31, {taxYear}, for all
                  your income: keep {provinceName(province)} if you lived there then, or change the province above.
                  {workedElsewhere.includes('QC') &&
                    ' Work in Quebec also comes with an RL-1 and Quebec tax withheld, which this page doesn’t handle yet.'}
                </span>
              </p>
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
              </>
            )}
          </section>

          <section
            className={styles.sheetSection}
            aria-label="Pensions, benefits and other slips"
            // Part of the Income tab, under the T4: that tab's panel is the section above.
            hidden={sheetTab !== 'income'}
          >
            <h3 className={styles.sheetHeading}>
              <FileText size={15} aria-hidden="true" />
              Pensions, benefits &amp; other slips
            </h3>
            <p className={styles.sectionNote}>
              OAS, CPP, pensions, RRIF, EI and RRSP withdrawals, from your T4A(OAS), T4A(P), T4A, T4RIF, T4E and T4RSP
              slips. Add up the same box when you have more than one slip. Home Buyers&apos; Plan and Lifelong
              Learning Plan repayments are at the end.
            </p>
            {INCOME_SLIP_GROUPS.map(([title, keys]) => (
              <div key={title} className={styles.fieldGroup} role="group" aria-label={title}>
                <h4 className={styles.fieldGroupTitle}>{title}</h4>
                <div className={styles.fieldsGrid}>
                  {keys.map((key) => {
                    const [, label, where] = INCOME_SLIP_FIELDS.find(([k]) => k === key);
                    return (
                      <label key={key} className={styles.field}>
                        <span className={styles.fieldLabel}>
                          <span>{label}</span>
                          <span className={styles.boxTag}>{where}</span>
                        </span>
                        {spouseDrafts !== null &&
                        (key === 'spouseSpousalContributions' || key === 'attributedRrspIncome' || key === 'pensionSplitIn') ? (
                          <span className={`${styles.numberInput} tabular-nums`} aria-label={label}>
                            {formatCurrency(Number(slipsNow[key]) || 0, 'CAD')}
                          </span>
                        ) : (
                          <MoneyInput value={incomeSlips[key]} onChange={setIncomeSlip(key)} />
                        )}
                        {INCOME_SLIP_HINTS[key] && <small className={styles.fieldHint}>{INCOME_SLIP_HINTS[key]}</small>}
                      </label>
                    );
                  })}
                </div>
                {title === 'Pension splitting' && bestSplit && Math.abs(bestSplit.saves) >= 1 && (
                  <p className={styles.sectionNote} role="status">
                    Giving {linkedSpouse?.name || 'your spouse'} {formatCurrency(bestSplit.amount, 'CAD')} of your pension
                    would leave the two of you about {formatCurrency(bestSplit.saves, 'CAD')} less tax, from what you both
                    saved.{' '}
                    <button
                      type="button"
                      className={styles.pasteLink}
                      onClick={() => setIncomeSlip('pensionSplitOut')(String(bestSplit.amount))}
                    >
                      Use {formatCurrency(bestSplit.amount, 'CAD')}
                    </button>
                  </p>
                )}
                {title === 'Pensions & RRIF' && (
                  <label className={styles.checkRow}>
                    <input
                      type="checkbox"
                      checked={incomeSlips.age65}
                      onChange={(e) => setIncomeSlips((before) => ({ ...before, age65: e.target.checked }))}
                    />
                    <span>
                      I was 65 or older on December 31, {taxYear}
                      <small className={styles.fieldHint}>
                        For the age amount (line 30100), and RRIF payments count as pension income.
                      </small>
                    </span>
                  </label>
                )}
              </div>
            ))}
            {taxResult.socialBenefitsRepayment > 0 && (
              <p className={styles.sectionNote} role="status">
                {[
                  taxResult.eiRepayment > 0 && `${formatCurrency(taxResult.eiRepayment, 'CAD')} of EI benefits to pay back`,
                  taxResult.oasRecovery > 0 && `${formatCurrency(taxResult.oasRecovery, 'CAD')} of OAS to pay back (the OAS recovery tax)`,
                ]
                  .filter(Boolean)
                  .join(', and ')}
                : net income is over the year&apos;s threshold. It comes off net income (line 23500) and is added to
                what you owe (line 42200).
              </p>
            )}
          </section>

          <section
            className={styles.sheetSection}
            aria-label="Rental and self-employment income"
            hidden={sheetTab !== 'income'}
          >
            <h3 className={styles.sheetHeading}>
              <FileText size={15} aria-hidden="true" />
              Rental &amp; self-employment
            </h3>
            <p className={styles.sectionNote}>
              Rental properties (Form T776) and a business of your own (Form T2125), all together. Keep your receipts:
              the CRA may ask for them.
            </p>
            {BUSINESS_GROUPS.map(([title, keys]) => {
              const rental = title === 'Rental income' ? rentalIncomeOf(business) : null;
              const se = rental ? null : selfEmploymentOf(business);
              return (
                <div key={title} className={styles.fieldGroup} role="group" aria-label={title}>
                  <h4 className={styles.fieldGroupTitle}>{title}</h4>
                  {se && (
                    <PillSwitch
                      label="Kind of self-employment"
                      value={business.seKind}
                      onChange={(kind) => setBusiness((before) => ({ ...before, seKind: kind }))}
                      options={BUSINESS_KINDS.map(([kind, name]) => [kind, name])}
                    />
                  )}
                  <div className={styles.fieldsGrid}>
                    {keys.map((key) => {
                      const [, label, where] = BUSINESS_FIELDS.find(([k]) => k === key);
                      return (
                        <label key={key} className={styles.field}>
                          <span className={styles.fieldLabel}>
                            <span>{label}</span>
                            <span className={styles.boxTag}>{where}</span>
                          </span>
                          {key === 'rentSharePct' ? (
                            <div className={styles.inputWrap}>
                              <input
                                type="text"
                                inputMode="decimal"
                                className={`${styles.numberInput} tabular-nums`}
                                value={business[key]}
                                placeholder="100"
                                onChange={(e) => setBusinessField(key)(e.target.value.replace(/[^0-9.]/g, ''))}
                              />
                              <span className={styles.prefix}>%</span>
                            </div>
                          ) : (
                            <MoneyInput value={business[key]} onChange={setBusinessField(key)} />
                          )}
                          {BUSINESS_HINTS[key] && <small className={styles.fieldHint}>{BUSINESS_HINTS[key]}</small>}
                        </label>
                      );
                    })}
                  </div>
                  {rental && (rental.gross > 0 || rental.expenses > 0) && (
                    <p className={styles.sectionNote} role="status">
                      Net rental {rental.net < 0 ? 'loss' : 'income'} (line 12600):{' '}
                      <strong>{formatCurrency(rental.net, 'CAD')}</strong>
                      {rental.cca < Number(business.rentCca || 0)
                        ? `. CCA of ${formatCurrency(Number(business.rentCca) - rental.cca, 'CAD')} is left out: it cannot make a rental loss.`
                        : '.'}
                      {rental.net < 0 ? ' A rental loss comes off your other income.' : ''}
                    </p>
                  )}
                  {se && se.gross > 0 && (
                    <label className={styles.checkRow}>
                      <input
                        type="checkbox"
                        checked={business.otherJurisdictions}
                        onChange={(e) => setBusiness((before) => ({ ...before, otherJurisdictions: e.target.checked }))}
                      />
                      <span>Some of it was earned at a permanent establishment outside {provinceName(province)} or Canada</span>
                    </label>
                  )}
                  {se && se.gross > 0 && business.otherJurisdictions && (
                    <p className={styles.provinceNote} role="note" aria-label="Form T2203">
                      Then the provincial tax is worked out on Form T2203, Provincial and Territorial Taxes for Multiple
                      Jurisdictions, instead of Form {province}428: each province&apos;s tax on all your income, shared by the
                      income allocated to it. This page doesn&apos;t do T2203: its provincial tax, and the CRA form, take all of
                      it as earned in {provinceName(province)}.
                    </p>
                  )}
                  {se && se.gross > 0 && (
                    <p className={styles.sectionNote} role="status">
                      Net {se.kind} income (line {se.netLine}): <strong>{formatCurrency(se.net, 'CAD')}</strong>.
                      {se.homeOfficeCarried > 0
                        ? ` ${formatCurrency(se.homeOfficeCarried, 'CAD')} of business use of home carries to next year: it cannot make a loss.`
                        : ''}
                      {taxResult.selfEmployedCppPayable > 0
                        ? ` CPP on it: ${formatCurrency(taxResult.selfEmployedCppPayable, 'CAD')}, both shares (Schedule 8), paid with your tax; half the base part is a credit and the rest a deduction.`
                        : ''}
                    </p>
                  )}
                </div>
              );
            })}
          </section>

          <section
            className={styles.sheetSection}
            aria-label="Moved to or from Canada"
            hidden={sheetTab !== 'income'}
          >
            <h3 className={styles.sheetHeading}>
              <FileText size={15} aria-hidden="true" />
              Moved to or from Canada in {taxYear}
            </h3>
            <p className={styles.sectionNote}>
              Only if you became or stopped being a resident of Canada in {taxYear} (T1, page 1). Then enter your world
              income while you were resident, and only Canadian income for the rest of the year.
            </p>
            <div className={styles.fieldsGrid}>
              {[
                ['enteredOn', 'Date of entry into Canada'],
                ['leftOn', 'Date of departure from Canada'],
              ].map(([key, label]) => (
                <label key={key} className={styles.field}>
                  <span className={styles.fieldLabel}>
                    <span>{label}</span>
                  </span>
                  <div className={styles.inputWrap}>
                    <input
                      type="date"
                      className={`${styles.numberInput} tabular-nums`}
                      min={`${taxYear}-01-01`}
                      max={`${taxYear}-12-31`}
                      value={residence[key]}
                      onChange={(e) => setResidence((before) => ({ ...before, [key]: e.target.value }))}
                    />
                  </div>
                </label>
              ))}
            </div>
            {(residence.enteredOn || residence.leftOn) && (
              <label className={styles.checkRow}>
                <input
                  type="checkbox"
                  checked={residence.mostlyCanadian}
                  onChange={(e) => setResidence((before) => ({ ...before, mostlyCanadian: e.target.checked }))}
                />
                <span>
                  While not resident, 90% or more of my net world income was Canadian income on this return (attach a
                  note with that net world income)
                </span>
              </label>
            )}
            {residenceProblem(residence, taxYear) ? (
              <p className={styles.provinceNote} role="alert">
                {residenceProblem(residence, taxYear)}
              </p>
            ) : (
              taxResult.partYearResident && (
                <p className={styles.sectionNote} role="status">
                  Resident {taxResult.residentDays} of {taxResult.daysInYear} days.{' '}
                  {taxResult.residentShare < 1
                    ? `The basic personal, age, spouse, eligible dependant, disability and transferred tuition amounts are claimed for those days (${(taxResult.residentShare * 100).toFixed(1)}%), federal and provincial.`
                    : 'Those amounts are claimed in full.'}{' '}
                  No Canada workers benefit: it is for residents of Canada throughout the year.
                </p>
              )
            )}
          </section>

          <section
            className={styles.sheetSection}
            aria-label="Registered contributions and deductions"
            {...tabPanel('deductions', sheetTab)}
          >
            <div className={styles.sheetHeadRow}>
              <h3 className={styles.sheetHeading}>
                <ShieldCheck size={15} aria-hidden="true" />
                RRSP, FHSA &amp; other deductions
              </h3>
              <span className={styles.headActions}>
                {carryYear && (
                  <button
                    type="button"
                    className={styles.pasteLink}
                    onClick={() => setCarryOpen(true)}
                    disabled={carryDone}
                    title={
                      carryDone
                        ? `Everything from ${carryYear} is already in ${taxYear}`
                        : 'Copy work from home, child care, donations, other deductions and the spouse amount'
                    }
                  >
                    {carryDone ? `Copied from ${carryYear}` : `Copy from ${carryYear}`}
                  </button>
                )}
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
              </span>
            </div>
            {carryOpen && (
              <CarryOverModal
                open
                fromYear={carryYear}
                toYear={taxYear}
                items={carryAll}
                alreadyIn={carryAll.filter((item) => !carryLeft.includes(item)).map((item) => item.id)}
                onCopy={copyFromEarlierYear}
                onClose={() => setCarryOpen(false)}
              />
            )}
            {carryNotice && (
              <p className={styles.carryNotice} role="status">
                {carryNotice}
              </p>
            )}
            {proofToggle('deductions')}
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

            {tfsaOver && (
              <div className={tfsaOver.estimate ? styles.sectionNote : styles.bannerErr} role={tfsaOver.estimate ? 'status' : 'alert'}>
                {tfsaOver.estimate ? (
                  <>
                    Your {taxYear} TFSA contributions are {formatCurrency(tfsaOver.amount, 'CAD')} over the {taxYear}{' '}
                    limit alone. Unused room from earlier years may cover it: paste your TFSA room from CRA My Account
                    on the Accounts page to check.
                  </>
                ) : (
                  <>
                    <strong>TFSA over-contribution:</strong> your {taxYear} contributions are{' '}
                    <strong>{formatCurrency(tfsaOver.amount, 'CAD')}</strong> over your CRA room. The CRA charges 1% a
                    month on the highest excess in each month while it stays in the account
                    {tfsaOver.tax > 0 ? <> (about {formatCurrency(tfsaOver.tax, 'CAD')} so far)</> : null}. Withdraw the
                    excess, and file a TFSA Return (RC243) by June 30, {taxYear + 1}. Withdrawing does not give the room
                    back until next year.
                  </>
                )}
              </div>
            )}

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
                {spousalRrsp > 0 && (
                  <SpousalRrspNote
                    amount={spousalRrsp}
                    pays={spousalPaysNow}
                    onPays={setSpousalPays}
                    rrsp={Number(rrspContribution) || 0}
                    own={Number(syncedByType.RRSP) || 0}
                    setRrsp={(value) => setRrspContribution(toInputStr(value))}
                    ownFrom={ownRrspFrom}
                  />
                )}
                {spouseSpousalRrsp > 0 && !(spousalRrsp > 0 && spousalPaysNow === 'me') && (
                  <small className={styles.fieldHint}>
                    {linkedSpouse.name}&apos;s spousal RRSP received {dollars(spouseSpousalRrsp)} for {taxYear}. If you
                    paid it in, it&apos;s your deduction.{' '}
                    {addedSpouseRrsp[taxYear] ? (
                      'Added.'
                    ) : (
                      <button
                        type="button"
                        className={styles.pasteLink}
                        onClick={(e) => {
                          e.preventDefault();
                          setRrspContribution(toInputStr((Number(rrspContribution) || 0) + spouseSpousalRrsp));
                          setAddedSpouseRrsp((before) => ({ ...before, [taxYear]: true }));
                        }}
                      >
                        Add it to mine
                      </button>
                    )}
                  </small>
                )}
              </label>

              {/* Its own line under the RRSP field: not inside the field's label. */}
              <SpousalMarks
                year={taxYear}
                rrsp={allRrsp}
                marked={spousalAccounts}
                matched={matchedSpousal}
                onMark={setSpousalAccounts}
              />

              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>FHSA contributions</span>
                  {fhsaOverLimit > 0 ? <Badge tone="red">Over limit</Badge> : docBadge('fhsa')}
                </span>
                <MoneyInput value={fhsaContribution} onChange={setFhsaContribution} error={fhsaOverLimit > 0} />
                {docHeld('fhsa')}
              </label>
              {docList('fhsa')}


              <label className={styles.field}>
                <span className={styles.fieldLabel}>
                  <span>Other income (side work, tips)</span>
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
                  {docBadge('donations') || <span className={styles.boxTag}>Tax credit</span>}
                </span>
                <MoneyInput value={donations} onChange={setDonations} />
                {docHeld('donations')}
              </label>
              {docList('donations')}
            </div>

            <div className={styles.fieldGroup} role="group" aria-label="Work from home">
              <div className={styles.claimHead}>
                <h4 className={styles.fieldGroupTitle}>Work from home</h4>
                <span className={styles.boxTag}>Line 22900 · T2200 · T777</span>
              </div>
              <div className={styles.fieldsGrid}>
                <div className={styles.field}>
                  <span className={styles.fieldLabel}>
                    <span id="wfh-label">Expenses for the year</span>
                    <span className={styles.modeToggle} role="group" aria-label="Work from home amount">
                      {[
                        ['amount', 'Enter'],
                        ['calculate', 'Calculate'],
                      ].map(([mode, label]) => (
                        <button key={mode} type="button" aria-pressed={wfhMode === mode} onClick={() => setWfhMode(mode)}>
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
                  {(wfhClaim > 0 || proofs.wfh.length > 0) && (
                    <span>
                      <Badge tone={proven.wfh.deduction > 0 ? 'emerald' : 'amber'}>Counts {formatCurrency(proven.wfh.deduction, 'CAD')}</Badge>
                    </span>
                  )}
                  {wfhClaim > 0 && proven.wfh.deduction < wfhClaim && proven.wfh.held.length > 0 ? (
                    <small className={styles.heldReason} role="status">
                      {proven.wfh.held[0]}
                    </small>
                  ) : (
                    <small className={styles.fieldHint}>
                      Detailed method only: your employer must fill in and sign Form T2200 for the year.
                    </small>
                  )}
                </div>
              </div>
              {wfhMode === 'calculate' && <WorkFromHomeCalculator value={wfhCalc} onChange={setWfhCalc} />}
              {(wfhClaim > 0 || proofs.wfh.length > 0) && <ProofList {...proofProps('wfh')} label="Work from home documents" />}
            </div>

            <div className={styles.fieldGroup} role="group" aria-label="Spouse’s tuition transfer">
              <div className={styles.claimHead}>
                <h4 className={styles.fieldGroupTitle}>Spouse’s tuition transfer</h4>
                <span className={styles.boxTag}>Line 32600 · T2202</span>
              </div>
              <div className={styles.fieldsGrid}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>
                    <span>Amount transferred to you</span>
                    <span className={styles.boxTag}>
                      {proven.tuition.transferable !== null
                        ? `Up to ${formatCurrency(Math.min(5000, proven.tuition.transferable), 'CAD')}`
                        : 'Up to $5,000'}
                    </span>
                    {(Number(spouseTuitionTransfer) > 0 || proofs.tuition.length > 0) && (
                      <Badge tone={proven.tuition.transfer > 0 ? 'emerald' : 'amber'}>
                        Counts {formatCurrency(proven.tuition.transfer, 'CAD')}
                      </Badge>
                    )}
                  </span>
                  <MoneyInput value={spouseTuitionTransfer} onChange={setSpouseTuitionTransfer} />
                  {Number(spouseTuitionTransfer) > 0 && proven.tuition.transfer < Number(spouseTuitionTransfer) && proven.tuition.held.length > 0 && (
                    <small className={styles.heldReason} role="status">
                      {proven.tuition.held[0]}
                    </small>
                  )}
                  <small className={styles.fieldHint}>
                    {proven.tuition.transferable !== null
                      ? `From ${linkedSpouse?.name || 'your spouse'}’s return: ${formatCurrency(proven.tuition.transferable, 'CAD')} left after the tuition they need for their own tax.`
                      : 'At most $5,000, less the tuition your spouse needs to bring their own tax to zero. Line 32600 counts it once their T2202 is added.'}
                  </small>
                </label>
              </div>
              {Number(spouseTuitionTransfer) > 0 ? (
                <ProofList {...proofProps('tuition')} />
              ) : (
                <ProofList
                  {...proofProps('tuition')}
                  held={[]}
                  amounts={false}
                  badges={{ t2202: 'For child care too' }}
                  notes={{
                    t2202:
                      'Their Tuition and Enrolment Certificate. Without a transfer, it still shows the months they studied (boxes 24 and 25): child care reads them.',
                  }}
                />
              )}

            </div>

            <div className={styles.fieldGroup} role="group" aria-label="Child care">
              <div className={styles.claimHead}>
                <h4 className={styles.fieldGroupTitle}>Child care</h4>
                <span className={styles.boxTag}>Line 21400 · Form T778</span>
              </div>
              <div className={styles.fieldsGrid}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>
                    <span>What you paid for the year</span>
                    {(Number(childCareExpenses) > 0 || proofs.childCare.length > 0) && (
                      <Badge tone={proven.childCare.deduction > 0 ? 'emerald' : 'amber'}>
                        Counts {formatCurrency(proven.childCare.deduction, 'CAD')}
                      </Badge>
                    )}
                  </span>
                  <MoneyInput value={childCareExpenses} onChange={setChildCareExpenses} />
                  {Number(childCareExpenses) > 0 && proven.childCare.deduction < Number(childCareExpenses) && proven.childCare.held.length > 0 ? (
                    <small className={styles.heldReason} role="status">
                      {proven.childCare.held[0]}
                    </small>
                  ) : (
                    <small className={styles.fieldHint}>
                      Counts as far as receipts back it, within Form T778’s limits.
                    </small>
                  )}
                </label>
              </div>
              {(Number(childCareExpenses) > 0 || proofs.childCare.length > 0) && (
                <>
                  <ProofList {...proofProps('childCare')} />
                  {proven.childCare.rule.role === 'higher' && (
                    <div className={styles.partC} role="group" aria-labelledby="part-c-title">
                      <div>
                        <h4 id="part-c-title" className={styles.fieldGroupTitle}>
                          When your spouse couldn’t care for the children
                        </h4>
                        <small className={styles.fieldHint}>
                          T778 Part C: as the higher income spouse, you can claim for the time your spouse was at school,
                          unable to care for them (with a doctor’s note), in prison, or living apart.
                        </small>
                        <small className={proven.studyMonths ? styles.fieldHint : styles.heldReason}>
                          {proven.studyMonths
                            ? `From ${linkedSpouse?.name ? `${linkedSpouse.name}’s` : 'your spouse’s'} ${proven.studyMonths.from.join(' and ')}${
                                proven.studyMonths.from.includes('T2202') ? ' (added under Spouse’s tuition transfer)' : ''
                              }: ${proven.studyMonths.full} full-time months (up to ${proven.studyMonths.fullWeeks} weeks), ${proven.studyMonths.part} part-time months.`
                            : 'Add your spouse’s T2202 under Spouse’s tuition transfer above (no transfer needed), or the school’s enrolment confirmation letter here.'}
                        </small>
                      </div>
                      {(proofs.tuition.length === 0 || proofs.partC.length > 0) && (
                        <ProofList
                          {...proofProps('partC')}
                          held={[]}
                          label="Enrolment letter for child care"
                          amounts={false}
                          badges={{ enrolment: proofs.tuition.length ? 'Optional' : 'If no T2202' }}
                        />
                      )}
                      <div className={styles.partCFields}>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>
                            <span id="part-c-full-label">Full time at school, or couldn’t care</span>
                            <span className={styles.modeToggle} role="group" aria-label="Count full time school in">
                              {[
                                ['weeks', 'Weeks'],
                                ['months', 'Months'],
                              ].map(([unit, label]) => (
                                <button
                                  key={unit}
                                  type="button"
                                  aria-pressed={proofs.otherWeeksIn === unit}
                                  onClick={(e) => {
                                    e.preventDefault();
                                    setProofs((before) => ({
                                      ...before,
                                      otherWeeksIn: unit,
                                      otherWeeks: String(Math.min(unit === 'months' ? 12 : 52, Number(before.otherWeeks) || 0) || ''),
                                    }));
                                  }}
                                >
                                  {label}
                                </button>
                              ))}
                            </span>
                          </span>
                          <div className={styles.inputWrap}>
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-labelledby="part-c-full-label"
                              className={`${styles.numberInput} tabular-nums`}
                              value={proofs.otherWeeks}
                              placeholder="0"
                              onChange={(e) =>
                                setProofs((before) => ({
                                  ...before,
                                  otherWeeks: String(
                                    Math.min(before.otherWeeksIn === 'months' ? 12 : 52, Number(e.target.value.replace(/\D/g, '')) || 0) || ''
                                  ),
                                }))
                              }
                            />
                            <span className={styles.inputUnit}>{proofs.otherWeeksIn === 'months' ? 'months' : 'weeks'}</span>
                          </div>
                          <small className={styles.fieldHint}>
                            {proofs.otherWeeksIn === 'months'
                              ? `From the T2202, box 25. Each month counts as ${WEEKS_PER_MONTH} weeks${
                                  Number(proofs.otherWeeks) > 0 ? ` (${partCWeeks(proofs)} weeks)` : ''
                                }; switch to weeks for the exact number.`
                              : 'The weeks of full-time study, or of the other reasons above.'}
                          </small>
                        </label>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>
                            <span id="part-c-part-label">Part time at school</span>
                          </span>
                          <div className={styles.inputWrap}>
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-labelledby="part-c-part-label"
                              className={`${styles.numberInput} tabular-nums`}
                              value={proofs.otherMonths}
                              placeholder="0"
                              onChange={(e) =>
                                setProofs((before) => ({ ...before, otherMonths: String(Math.min(12, Number(e.target.value.replace(/\D/g, '')) || 0) || '') }))
                              }
                            />
                            <span className={styles.inputUnit}>months</span>
                          </div>
                          <small className={styles.fieldHint}>From the T2202, box 24. Don’t count a month twice.</small>
                        </label>
                      </div>
                    </div>
                  )}
                </>
              )}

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
                {linkedSpouseIncome !== null ? (
                  <span className={`${styles.wfhFigure} tabular-nums`}>
                    {formatCurrency(linkedSpouseIncome, 'CAD')} · from {linkedSpouse.name}&apos;s Tax page
                  </span>
                ) : (
                  <MoneyInput value={spouseNetIncome} onChange={setSpouseNetIncome} />
                )}
              </label>
            )}
            {CREDIT_GROUPS.filter(([, , , onlyIn]) => !onlyIn || onlyIn === province).map(([title, keys, flagKeys]) => (
              <div key={title} className={styles.fieldGroup} role="group" aria-label={title}>
                <h4 className={styles.fieldGroupTitle}>{title}</h4>
                {flagKeys.map((flag) => (
                  <Fragment key={flag}>
                    <label className={styles.checkRow}>
                      <input
                        type="checkbox"
                        checked={credits[flag]}
                        onChange={(e) => setCredits((before) => ({ ...before, [flag]: e.target.checked }))}
                      />
                      <span>
                        {CREDIT_FLAGS.find(([k]) => k === flag)[1]} {CLAIM_OF_INPUT[flag] && docBadge(CLAIM_OF_INPUT[flag])}
                      </span>
                    </label>
                    {CLAIM_OF_INPUT[flag] && docHeld(CLAIM_OF_INPUT[flag])}
                    {CLAIM_OF_INPUT[flag] && docList(CLAIM_OF_INPUT[flag])}
                  </Fragment>
                ))}
                <div className={styles.fieldsGrid}>
                  {keys
                    .filter((key) => key !== 'dependantNetIncome' || credits.claimDependant)
                    .map((key) => {
                      const [, label, where] = CREDIT_FIELDS.find(([k]) => k === key);
                      const claim = CLAIM_OF_INPUT[key];
                      return (
                        <Fragment key={key}>
                          <label className={styles.field}>
                            <span className={styles.fieldLabel}>
                              <span>{label}</span>
                              {(claim && docBadge(claim)) || <span className={styles.boxTag}>{where}</span>}
                            </span>
                            <MoneyInput value={credits[key]} onChange={setCredit(key)} />
                            {(claim && docHeld(claim)) || (CREDIT_HINTS[key] && <small className={styles.fieldHint}>{CREDIT_HINTS[key]}</small>)}
                          </label>
                          {claim && docList(claim)}
                        </Fragment>
                      );
                    })}
                </div>
                {title === 'Family & home' && credits.claimDependant && claimSpouse && (
                  <p className={styles.sectionNote} role="status">
                    The eligible dependant can&apos;t be claimed with the spouse amount: only the spouse amount counts.
                  </p>
                )}
                {title === 'School' && taxResult.tuitionLeft > 0 && (
                  <p className={styles.sectionNote} role="status">
                    {formatCurrency(taxResult.tuitionLeft, 'CAD')} of federal tuition is left to carry forward.
                  </p>
                )}
              </div>
            ))}
            {taxResult.canadaWorkersBenefit > 0 && (
              <p className={styles.sectionNote} role="status">
                Canada workers benefit (line 45300): about {formatCurrency(taxResult.canadaWorkersBenefit, 'CAD')}, added to
                your refund. For 19 or older and not a full-time student for more than 13 weeks of the year.
              </p>
            )}
          </section>

          <section
            className={styles.sheetSection}
            aria-label="Investments and capital gains"
            {...tabPanel('investments', sheetTab)}
          >
            <div className={styles.sheetHeadRow}>
              <h3 className={styles.sheetHeading}>
                <TrendingUp size={15} aria-hidden="true" />
                Investments &amp; capital gains
              </h3>
            </div>
            <p className={styles.sectionNote}>
              From your T5, T3 and T5008 slips and your broker&apos;s realized gains report. Leave out TFSA, RRSP and
              FHSA accounts.
            </p>
            {proofToggle('investments')}
            <BrokerageGains
              transactions={transactions}
              accounts={accounts}
              year={Number(taxYear)}
              fallbackRate={fxRate?.rate}
              gainsInUse={investments.capitalGains}
              lossesInUse={investments.capitalLosses}
              onUse={(gains, losses, sales) => {
                setInvestments((current) => ({
                  ...current,
                  capitalGains: gains ? String(gains) : '',
                  capitalLosses: losses ? String(losses) : '',
                  // Each sale, for Schedule 3 and its attached list
                  sales: cleanSales(sales),
                }));
                // Losses from the brokerage's own trades count without a document
                setProofs((before) => ({ ...before, brokerageLoss: Number(losses) || 0 }));
              }}
            />
            {INVESTMENT_GROUPS.map(([title, keys]) => (
              <div key={title} className={styles.fieldGroup} role="group" aria-label={title}>
                <h4 className={styles.fieldGroupTitle}>{title}</h4>
                <div className={styles.fieldsGrid}>
                  {keys.map((key) => {
                    const [, label, where] = INVESTMENT_FIELDS.find(([k]) => k === key);
                    const claim = CLAIM_OF_INPUT[key];
                    return (
                      <Fragment key={key}>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>
                            <span>{label}</span>
                            {(claim && docBadge(claim)) || <span className={styles.boxTag}>{where}</span>}
                          </span>
                          <MoneyInput value={investments[key]} onChange={setInvestment(key)} />
                          {(claim && docHeld(claim)) || (INVESTMENT_HINTS[key] && <small className={styles.fieldHint}>{INVESTMENT_HINTS[key]}</small>)}
                        </label>
                        {claim && docList(claim)}
                      </Fragment>
                    );
                  })}
                </div>
              </div>
            ))}
            {(taxResult.taxableCapitalGains > 0 || taxResult.newNetCapitalLoss > 0) && (
              <p className={styles.sectionNote} role="status">
                {taxResult.taxableCapitalGains > 0
                  ? `Half of the net gain is taxed: ${formatCurrency(taxResult.taxableCapitalGains, 'CAD')} on line 12700.`
                  : `A net capital loss of ${formatCurrency(taxResult.newNetCapitalLoss, 'CAD')} this year, to use against gains in other years.`}
                {taxResult.netCapitalLossesLeft > 0 &&
                  ` Net capital losses left for later years: ${formatCurrency(taxResult.netCapitalLossesLeft, 'CAD')}.`}
              </p>
            )}
            {taxResult.minimumTax.possible && (
              <p className={styles.minimumTaxWarning} role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                With this much in capital gains you may owe the alternative minimum tax (about{' '}
                {formatCurrency(taxResult.minimumTax.amount, 'CAD')} federally, more than the regular tax). It isn&apos;t
                in the estimate: check it with Form T691 or a tax professional.
              </p>
            )}
          </section>

          <section
            className={styles.sheetSection}
            aria-label="Family and child benefit"
            {...tabPanel('family', sheetTab)}
          >
            <div className={styles.sheetHeadRow}>
              <h3 className={styles.sheetHeading}>
                <Users size={15} aria-hidden="true" />
                Family &amp; child benefit
              </h3>
              {familyChanged && (
                <span className={styles.headActions}>
                  <button
                    type="button"
                    className={styles.pasteLink}
                    onClick={revertFamily}
                    title="Put the family back as it is saved in your account"
                  >
                    Undo changes
                  </button>
                </span>
              )}
            </div>
            <FamilyBenefit
              family={family}
              sharedFamily={usingSpouseChildren ? spouseFamily : null}
              earlierFamily={earlierFamilyIn(deviceDrafts, taxYear)}
              setFamily={setFamily}
              spouseNetIncome={spouseNetIncome}
              spouseLink={spouseLink}
              linkedSpouseIncome={linkedSpouseIncome}
              setSpouseNetIncome={setSpouseNetIncome}
              netIncome={taxResult.netIncome}
              grossIncome={taxResult.grossIncome}
              spouseGrossIncome={linkedSpouseResult ? linkedSpouseResult.grossIncome : null}
              refund={taxResult.refundOrOwing}
              spouseHidden={spouseHidden}
              spouseRefund={spouseReturn ? spouseReturn.refundOrOwing : null}
              taxYear={taxYear}
            />
          </section>
          </fieldset>
        </div>
      </PlanSheet>
    </div>
  );
}
