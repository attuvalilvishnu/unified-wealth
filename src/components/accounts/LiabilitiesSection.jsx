'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Goal,
  HandCoins,
  ListOrdered,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { PlanSheet } from '@/components/calculator/PlanSheet';
import { Card } from '@/components/common/Card';
import { PillSwitch } from '@/components/common/PillSwitch';
import { LoanExport } from './LoanExport';
import { PageHeader } from '@/components/common/PageHeader';
import { Modal } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import {
  PAYMENT_FREQUENCIES,
  extraPaidSoFar,
  loanHistory,
  loanPayoff,
  loanSchedule,
  loanTargetPlan,
  targetExtra,
  threePaydayDates,
  buildTarget,
  targetProgress,
  loanToday,
  parseLoanText,
  termEndOf,
} from '@/lib/portfolio/liabilities';
import { statementDate } from '@/lib/portfolio/planAccounts';
import { isPhotoFile, isReadablePhoto, readPhotoText } from '@/lib/tax/readPhoto';
import { formatCurrency, inView } from '@/utils/format';
import styles from './LiabilitiesSection.module.css';

const HIDDEN = '••••';
const EMPTY = {
  name: 'Car loan',
  lender: '',
  balance: '',
  interestRate: '',
  payment: '',
  paymentFrequency: 'monthly',
  nextPaymentDate: '',
  startDate: '',
  endDate: '',
  termMonths: '',
  originalAmount: '',
  asOf: '',
  source: 'manual',
};
const frequencyLabel = (value) =>
  (
    PAYMENT_FREQUENCIES.find((f) => f.value === value) || PAYMENT_FREQUENCIES[0]
  ).label.toLowerCase();
const today = () => new Date().toISOString().slice(0, 10);

/**
 * The form with one field changed. Changing the start date, the term or the payment day works the
 * term's end out again; the end can still be typed over afterwards.
 */
function withTermEnd(form, key, value) {
  const next = { ...form, [key]: value };
  if (key === 'endDate') return { ...next, endAuto: false };
  if (key === 'startDate' || key === 'termMonths' || key === 'nextPaymentDate') {
    const end = termEndOf(
      next.startDate,
      String(next.termMonths).replace(/[^\d]/g, ''),
      next.nextPaymentDate,
    );
    if (end) return { ...next, endDate: end, endAuto: true };
  }
  return next;
}

/** The figures read from a screenshot or statement, over what the form already has. */
function withRead(form, read, source) {
  const next = { ...form, source };
  for (const key of Object.keys(EMPTY)) {
    if (read[key] !== null && read[key] !== undefined && key !== 'source')
      next[key] = String(read[key]);
  }
  if (!read.asOf) next.asOf = today();
  return next;
}

const amountOf = (text) => {
  const n = Number(String(text || '').replace(/[$,\s]/g, ''));
  return n > 0 ? n : 0;
};
// A typed figure as a number, with any $, commas or % left out; null when empty or not a number
const numberOf = (text) => {
  const cleaned = String(text ?? '').replace(/[$,%\s]/g, '');
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};
// Whole months from one day to a later one (0 when it is not later)
const monthsSooner = (from, to) => {
  if (!from || !to) return 0;
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return Math.max(0, (ty - fy) * 12 + (tm - fm));
};
// A day without its year, for a list within one year
const shortDate = (day) => statementDate(day).replace(/,\s*\d{4}$/, '');
const monthsText = (n) => `${n} ${n === 1 ? 'month' : 'months'}`;

/**
 * Where each payment goes and when the loan is paid off: the next payment split into interest and
 * what pays the loan down; a popup to plan paying it off sooner (paying extra, or a day to have it
 * paid off by) and save that as the target; and every payment still to come.
 */
function LoanPlan({ loan, money, typeNote, showAll, onClose, onSaveTarget, onRemoveTarget, saving }) {
  const [planOpen, setPlanOpen] = useState(false);
  const [extraNow, setExtraNow] = useState('');
  const [extraEach, setExtraEach] = useState('');
  // An amount paid in each month with three paydays (paid every two weeks), and one payday
  const [extraPaycheque, setExtraPaycheque] = useState('');
  const [payday, setPayday] = useState('');
  const [target, setTarget] = useState(''); // the day to have it paid off by
  const [view, setView] = useState('now'); // every payment: 'history', 'now' or 'target'
  const [choice, setChoice] = useState('each'); // how to reach that day: 'each', 'yearly' or 'lump'
  const closePlan = useCallback(() => setPlanOpen(false), []);
  // The popup opens on the saved target, if there is one: its day and the way chosen to reach it
  const openPlan = () => {
    const saved = loan.target;
    if (saved?.mode === 'paycheque') {
      setTarget('');
      setExtraNow(saved.lumpNow ? String(saved.lumpNow) : '');
      setExtraEach(saved.extraEach ? String(saved.extraEach) : '');
      setExtraPaycheque(saved.lumps?.[0] ? String(saved.lumps[0].amount) : '');
      setPayday(saved.payday || '');
    } else if (saved?.mode === 'both') {
      setTarget('');
      setExtraNow(saved.lumpNow ? String(saved.lumpNow) : '');
      setExtraEach(saved.extraEach ? String(saved.extraEach) : '');
    } else if (saved) {
      setExtraNow('');
      setExtraEach('');
      setTarget(saved.date);
      setChoice(saved.mode === 'lump' ? 'lump' : saved.mode === 'yearly' ? 'yearly' : 'each');
    }
    setPlanOpen(true);
  };
  const day = today();
  const asItStands = loanPayoff(loan, day);
  const paychequeAmount = amountOf(extraPaycheque);
  const lumps =
    paychequeAmount > 0 && payday && asItStands
      ? threePaydayDates(payday, day, asItStands.paidOffOn).map((date) => ({
          date,
          amount: paychequeAmount,
        }))
      : [];
  const extra = { extraNow: amountOf(extraNow), extraEach: amountOf(extraEach), lumps };
  const plan = loanPayoff(loan, day, extra);
  if (!plan) return null;
  const faster = plan.withExtra;
  // Every payment: as it stands, or with the saved target's extra
  const showTarget = view === 'target' && Boolean(loan.target);
  const shown = showAll
    ? loanSchedule(loan, day, showTarget ? targetExtra(loan, day) || {} : {})
    : [];
  const shownEnd = shown.at(-1);
  // The payments made so far, newest first
  const history = showAll && view === 'history' ? loanHistory(loan, day) : null;
  const historyRows = history?.rows || [];
  const historySum = (key) => historyRows.reduce((sum, r) => sum + r[key], 0);
  const shownInterest = shown.reduce((sum, r) => sum + r.interest, 0);
  const shownExtra = shown.reduce((sum, r) => sum + r.extra, 0);
  const goal = target ? loanTargetPlan(loan, day, target) : null;
  const { next } = plan;
  const principalPct = next.payment > 0 ? Math.round((next.principal / next.payment) * 100) : 0;

  // What Save sets: the day picked and the way chosen to reach it, else the extra typed in
  let toSave = null;
  if (goal && !goal.alreadyBy) {
    toSave = {
      date: target,
      extra:
        choice === 'lump'
          ? { extraNow: goal.lumpNow, extraEach: 0 }
          : choice === 'yearly'
            ? { lumps: goal.lumpDates.map((date) => ({ date, amount: goal.yearlyLump })) }
            : { extraNow: 0, extraEach: goal.extraEach },
    };
  } else if (!target && faster) {
    toSave = {
      date: faster.paidOffOn,
      extra: lumps.length ? { ...extra, mode: 'paycheque', payday } : extra,
    };
  }
  const lumpsUsed = faster ? lumps.filter((l) => l.date <= faster.paidOffOn) : [];
  const saveText = toSave
    ? [
        toSave.extra.lumps?.length
          ? toSave.extra.mode === 'paycheque'
            ? `${money(paychequeAmount)} in each month with three paydays (${lumpsUsed.length} times)`
            : `${money(toSave.extra.lumps[0].amount)} once a year, ${toSave.extra.lumps.length} times`
          : null,
        toSave.extra.extraNow > 0 ? `${money(toSave.extra.extraNow)} now` : null,
        toSave.extra.extraEach > 0 ? `${money(toSave.extra.extraEach)} extra each payment` : null,
      ]
        .filter(Boolean)
        .join(' and ')
    : '';
  const save = async () => {
    await onSaveTarget(buildTarget(loan, day, toSave.date, toSave.extra));
    setPlanOpen(false);
  };
  // Typing an amount clears the day, and picking a day clears the amounts: one plan at a time
  const typeExtra = (setter) => (e) => {
    setter(e.target.value);
    setTarget('');
  };

  return (
    <div className={styles.plan}>
      <div className={styles.panels}>
        <section className={styles.panel} aria-label="Next payment">
          <span className={styles.panelLabel}>Next payment · {statementDate(next.date)}</span>
          <strong className={`${styles.panelValue} tabular-nums`}>{money(next.payment)}</strong>
          <div
            className={styles.splitBar}
            role="img"
            aria-label={`${principalPct}% of the payment pays down the loan, ${100 - principalPct}% is interest`}
          >
            <div className={styles.principalPart} style={{ width: `${principalPct}%` }} />
            <div className={styles.interestPart} style={{ width: `${100 - principalPct}%` }} />
          </div>
          <ul className={`${styles.legend} tabular-nums`}>
            <li>
              <span className={styles.principalInk}>Pays down the loan</span>
              <span>{money(next.principal)}</span>
            </li>
            <li>
              <span className={styles.interestInk}>Interest</span>
              <span className={styles.interestAmount}>{money(next.interest)}</span>
            </li>
            <li className={styles.legendTotal}>
              <span>Left to pay after it</span>
              <span>{money(next.balance)}</span>
            </li>
            <li className={styles.legendNote}>
              <span>Payments left after it</span>
              <span>{plan.payments - 1}</span>
            </li>
          </ul>
        </section>

        <section className={styles.panel} aria-label="Pay it off sooner">
          <span className={styles.panelLabel}>Pay it off sooner</span>
          <p className={styles.whatIfResult}>
            {loan.target
              ? 'Your target is below. Plan again to change it.'
              : 'See what paying extra does, or what it takes to close the loan by a day you pick.'}
          </p>
          <Button size="sm" variant="primary" onClick={openPlan} aria-haspopup="dialog">
            <Goal size={14} aria-hidden="true" /> {loan.target ? 'Change the target' : 'Plan it'}
          </Button>
        </section>
      </div>

      <PlanSheet
        open={planOpen}
        onClose={closePlan}
        title={`Pay it off sooner · ${loan.name}`}
        closeLabel="Close without saving"
        wide
        live={
          <p className={`${styles.sheetLive} tabular-nums`}>
            {toSave ? (
              <>
                Target: paid off by <strong>{statementDate(toSave.date)}</strong>, with {saveText}.
              </>
            ) : loan.target ? (
              <>
                Your target: paid off by <strong>{statementDate(loan.target.date)}</strong>. Type an
                extra amount or pick a day to change it.
              </>
            ) : (
              <>
                As it stands: paid off <strong>{statementDate(plan.paidOffOn)}</strong>. Type an
                extra amount or pick a day.
              </>
            )}
          </p>
        }
        footer={
          <div className={styles.sheetFoot}>
            {loan.target && (
              <Button
                size="sm"
                className={styles.clearTarget}
                onClick={() => {
                  setPlanOpen(false);
                  onRemoveTarget();
                }}
                disabled={saving}
              >
                Clear target
              </Button>
            )}
            <Button size="sm" onClick={closePlan} disabled={saving}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={save} disabled={saving || !toSave}>
              {saving ? 'Saving…' : 'Save as my target'}
            </Button>
          </div>
        }
      >
        <div className={styles.sheetForm}>
          <section className={styles.panel} aria-label="What if I pay extra?">
            <span className={styles.panelLabel}>What if I pay extra?</span>
            {typeNote && <p className={styles.muted}>{typeNote}</p>}
            <div className={styles.whatIfInputs}>
              <label className={styles.field}>
                <span>Lump sum now</span>
                <input
                  inputMode="decimal"
                  placeholder="0"
                  value={extraNow}
                  onChange={typeExtra(setExtraNow)}
                />
              </label>
              <label className={styles.field}>
                <span>Extra each payment</span>
                <input
                  inputMode="decimal"
                  placeholder="0"
                  value={extraEach}
                  onChange={typeExtra(setExtraEach)}
                />
              </label>
            </div>
            <div className={styles.whatIfInputs}>
              <label className={styles.field}>
                <span>Extra in months with 3 paydays</span>
                <input
                  inputMode="decimal"
                  placeholder="0"
                  value={extraPaycheque}
                  onChange={typeExtra(setExtraPaycheque)}
                />
              </label>
              <label className={styles.field}>
                <span>One of your paydays (every 2 weeks)</span>
                <input type="date" value={payday} onChange={typeExtra(setPayday)} />
              </label>
            </div>
            {paychequeAmount > 0 && !payday && (
              <p className={styles.muted}>Add a payday to find the months with three.</p>
            )}
            {lumpsUsed.length > 0 && (
              <p className={styles.muted}>
                {money(paychequeAmount)} on {lumpsUsed.map((l) => statementDate(l.date)).join(', ')}{' '}
                ({lumpsUsed.length} times, {money(paychequeAmount * lumpsUsed.length)} in all).
              </p>
            )}
            <p className={styles.whatIfResult} aria-live="polite">
              {faster ? (
                <>
                  Paid off <strong>{statementDate(faster.paidOffOn)}</strong>,{' '}
                  {faster.paymentsSooner} {faster.paymentsSooner === 1 ? 'payment' : 'payments'}{' '}
                  sooner, saving{' '}
                  <strong className={styles.interestAmount}>{money(faster.interestSaved)}</strong>{' '}
                  in interest.
                </>
              ) : (
                <span className={styles.muted}>
                  Type an amount to see how much sooner it is paid off and the interest saved.
                </span>
              )}
            </p>
          </section>

          <section className={styles.panel} aria-label="Pay it off by a date">
            <span className={styles.panelLabel}>Or pay it off by a date</span>
            <label className={`${styles.field} ${styles.dateField}`}>
              <span>Paid off by</span>
              <input
                type="date"
                value={target}
                min={next.date}
                onChange={(e) => {
                  setTarget(e.target.value);
                  setExtraNow('');
                  setExtraEach('');
                  setExtraPaycheque('');
                }}
              />
            </label>
            {target && !goal && <p className={styles.muted}>Pick a day after the next payment.</p>}
            {goal?.alreadyBy && (
              <p className={styles.whatIfResult}>
                No extra needed: the regular payments pay it off by{' '}
                <strong>{statementDate(goal.alreadyBy)}</strong>.
              </p>
            )}
            {goal && !goal.alreadyBy && (
              <>
                <p className={styles.muted}>
                  {goal.payments} {goal.payments === 1 ? 'payment' : 'payments'}, the last on{' '}
                  {statementDate(goal.lastPayment)}. Pick one:
                </p>
                <div
                  className={`${styles.goalOptions} tabular-nums`}
                  role="radiogroup"
                  aria-label="How to reach it"
                >
                  <label
                    className={`${styles.goalOption} ${choice === 'each' ? styles.goalChosen : ''}`}
                  >
                    <input
                      type="radio"
                      name={`goal-${loan.id}`}
                      checked={choice === 'each'}
                      onChange={() => setChoice('each')}
                    />
                    <span className={styles.panelLabel}>Extra each payment</span>
                    <strong>{money(goal.extraEach)}</strong>
                    <span className={styles.statNote}>
                      {money(goal.extraPerYear)} a year · saves{' '}
                      <span className={styles.interestAmount}>{money(goal.interestSavedEach)}</span>{' '}
                      interest
                    </span>
                  </label>
                  {goal.lumpDates.length > 1 && (
                    <label
                      className={`${styles.goalOption} ${choice === 'yearly' ? styles.goalChosen : ''}`}
                    >
                      <input
                        type="radio"
                        name={`goal-${loan.id}`}
                        checked={choice === 'yearly'}
                        onChange={() => setChoice('yearly')}
                      />
                      <span className={styles.panelLabel}>The same lump sum each year</span>
                      <strong>{money(goal.yearlyLump)}</strong>
                      <span className={styles.statNote}>
                        {goal.lumpDates.length} times, on{' '}
                        {goal.lumpDates.map((d) => statementDate(d)).join(', ')} · saves{' '}
                        <span className={styles.interestAmount}>
                          {money(goal.interestSavedYearly)}
                        </span>{' '}
                        interest
                      </span>
                    </label>
                  )}
                  <label
                    className={`${styles.goalOption} ${choice === 'lump' ? styles.goalChosen : ''}`}
                  >
                    <input
                      type="radio"
                      name={`goal-${loan.id}`}
                      checked={choice === 'lump'}
                      onChange={() => setChoice('lump')}
                    />
                    <span className={styles.panelLabel}>One lump sum now</span>
                    <strong>{money(goal.lumpNow)}</strong>
                    <span className={styles.statNote}>
                      saves{' '}
                      <span className={styles.interestAmount}>{money(goal.interestSavedLump)}</span>{' '}
                      interest
                    </span>
                  </label>
                </div>
              </>
            )}
          </section>
        </div>
      </PlanSheet>

      <PlanSheet
        open={showAll}
        onClose={onClose}
        title={`Payments · ${loan.name}`}
        closeLabel="Close the payments"
        wide
        actionBelow
        action={
          <PillSwitch
            label="Which payments"
            value={view === 'target' && !loan.target ? 'now' : view}
            options={[
              ['history', 'History'],
              ['now', 'Upcoming'],
              ...(loan.target ? [['target', 'Target']] : []),
            ]}
            onChange={setView}
          />
        }
        live={
          history ? (
            <p className={`${styles.sheetLive} tabular-nums`}>
              {historyRows.length === 0 ? (
                'No payments yet.'
              ) : (
                <>
                  {historyRows.length} {historyRows.length === 1 ? 'payment' : 'payments'} so far:{' '}
                  <strong>{money(historySum('payment'))}</strong> paid
                  {history.needsStart ? (
                    ' extra'
                  ) : (
                    <>
                      ,{' '}
                      <strong className={styles.interestAmount}>{money(historySum('interest'))}</strong>{' '}
                      interest and{' '}
                      <strong className={styles.principalAmount}>{money(historySum('principal'))}</strong>{' '}
                      off the loan
                    </>
                  )}
                  .
                </>
              )}
            </p>
          ) : (
          <p className={`${styles.sheetLive} tabular-nums`}>
            Paid off <strong>{statementDate(shownEnd?.date || plan.paidOffOn)}</strong> after{' '}
            {shown.filter((r) => r.payment > 0).length} payments, with{' '}
            <strong className={styles.interestAmount}>{money(shownInterest)}</strong> interest
            {showTarget
              ? ` · ${money(shownExtra)} extra, ${monthsText(
                  monthsSooner(shownEnd?.date, plan.paidOffOn),
                )} sooner than as it stands`
              : ''}
            .
          </p>
          )
        }
      >
        {history ? (
          <div className={styles.sheetTable}>
            <p className={styles.muted}>
              {history.needsStart
                ? 'Payments made so far: the extra ones you recorded. Add the loan’s start date to see the regular payments too.'
                : 'Payments made so far: the regular ones on their due days since the loan started, and the extra ones you recorded. About: worked back from what is owed today, so the lender’s own figures may differ by a few cents.'}
            </p>
            {historyRows.length > 0 && (
              <table className={`${styles.table} tabular-nums`}>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Payment</th>
                    <th scope="col">
                      <span className={styles.interestInk}>Interest</span>
                    </th>
                    <th scope="col">
                      <span className={styles.principalInk}>Pays down</span>
                    </th>
                    <th scope="col">Left to pay</th>
                  </tr>
                </thead>
                <tbody>
                  {historyRows.map((r, i) => (
                    <tr
                      key={`${r.date}-${r.kind}-${i}`}
                      className={r.kind === 'extra' ? styles.extraRow : undefined}
                    >
                      <td>
                        {statementDate(r.date)}
                        {r.kind === 'extra' && <span className={styles.historyKind}>Extra</span>}
                      </td>
                      <td>{money(r.payment)}</td>
                      <td className={styles.interestAmount}>
                        {r.interest > 0 ? money(r.interest) : '—'}
                      </td>
                      <td className={styles.principalAmount}>{money(r.principal)}</td>
                      <td>{r.balance === null ? '—' : money(r.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ) : (
        <div className={styles.sheetTable}>
          <p className={styles.muted}>
            {showTarget
              ? 'Payments to come with your target: its extra on each payment, and its lump sums not yet recorded. '
              : 'Payments to come, with the regular payments only. '}
            About: the lender’s own figures may differ by a few cents.
          </p>
          <table className={`${styles.table} tabular-nums`}>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Payment</th>
                {showTarget && <th scope="col">Extra</th>}
                <th scope="col">
                  <span className={styles.interestInk}>Interest</span>
                </th>
                <th scope="col">
                  <span className={styles.principalInk}>Pays down</span>
                </th>
                <th scope="col">Left to pay</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr
                  key={r.date}
                  className={r.extra > 0 && showTarget ? styles.extraRow : undefined}
                >
                  <td>{statementDate(r.date)}</td>
                  <td>{money(showTarget ? r.regular : r.payment)}</td>
                  {showTarget && <td>{r.extra > 0 ? money(r.extra) : '—'}</td>}
                  <td className={styles.interestAmount}>{money(r.interest)}</td>
                  <td className={styles.principalAmount}>
                    {money(r.principal + (showTarget ? r.lump : 0))}
                  </td>
                  <td>{money(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </PlanSheet>
    </div>
  );
}

/**
 * A saved payoff target and how it is going: ahead of the plan or behind it, and for each year the
 * extra the plan pays against the extra recorded as paid.
 */
function TargetProgress({ loan, money, saving, onRemove, onRecord }) {
  const progress = targetProgress(loan, today());
  if (!progress) return null;
  // The plan against the regular payments alone: interest still to pay, and how much sooner
  const regularRows = loanSchedule(loan, today());
  const planRows = loanSchedule(loan, today(), targetExtra(loan, today()) || {});
  const interestOf = (rows) => rows.reduce((sum, r) => sum + r.interest, 0);
  const planInterest = interestOf(planRows);
  const interestSaved = interestOf(regularRows) - planInterest;
  const planEnd = planRows.at(-1)?.date;
  const regularEnd = regularRows.at(-1)?.date;
  const sooner = monthsSooner(planEnd, regularEnd);
  const extraPaidInterest = extraPaidSoFar(loan, today())?.interestPaid ?? null;
  const ahead = progress.ahead >= -1;
  const totalPct =
    progress.totalPlanned > 0
      ? Math.min(100, (progress.totalPaid / progress.totalPlanned) * 100)
      : null;
  return (
    <section className={styles.target} aria-label="Payoff target">
      <div className={styles.targetHead}>
        <div>
          <span className={styles.panelLabel}>Target</span>
          <strong className={styles.targetDate}>Paid off by {statementDate(progress.date)}</strong>
          <span className={styles.statNote}>
            With{' '}
            {[
              loan.target.lumps?.length
                ? loan.target.mode === 'paycheque'
                  ? `${money(loan.target.lumps[0].amount)} in each month with three paydays (${loan.target.lumps.length} times)`
                  : `${money(loan.target.lumps[0].amount)} once a year (${loan.target.lumps.length} times)`
                : null,
              progress.lumpNow > 0 ? `a lump sum of ${money(progress.lumpNow)}` : null,
              progress.extraEach > 0 ? `${money(progress.extraEach)} extra each payment` : null,
            ]
              .filter(Boolean)
              .join(' and ')}
          </span>
        </div>
        <div className={styles.targetStatus}>
          <LoanExport loan={loan} initial="years" />
          <span
            className={`${styles.statusPill} ${ahead ? styles.statusGood : styles.statusBehind}`}
          >
            {ahead ? 'On track' : 'Behind'}
          </span>
          <span className={`${styles.statNote} tabular-nums`}>
            {Math.abs(progress.ahead) < 1
              ? `Owing ${money(progress.owed)}, as planned`
              : ahead
                ? `${money(progress.ahead)} ahead of the plan`
                : `${money(-progress.ahead)} behind the plan`}
          </span>
        </div>
      </div>

      {planEnd && (
        <dl className={`${styles.stats} tabular-nums`}>
          <div className={`${styles.highlight} ${styles.highlightGood}`}>
            <dt>Paid off with this plan</dt>
            <dd>{statementDate(planEnd)}</dd>
            <span className={styles.statNote}>
              {sooner > 0
                ? `${monthsText(sooner)} sooner than ${statementDate(regularEnd)}`
                : 'No sooner than the regular payments'}
            </span>
          </div>
          <div className={`${styles.highlight} ${styles.highlightGood}`}>
            <dt>Interest saved</dt>
            <dd>{money(Math.max(0, interestSaved))}</dd>
            <span className={styles.statNote}>Against the regular payments alone</span>
          </div>
          <div className={`${styles.highlight} ${styles.highlightWarn}`}>
            <dt>Interest still to pay with it</dt>
            <dd>{money(planInterest)}</dd>
            <span className={styles.statNote}>
              Instead of {money(planInterest + Math.max(0, interestSaved))}
            </span>
          </div>
          {extraPaidInterest !== null && (
            <div className={`${styles.highlight} ${styles.highlightWarn} ${styles.phoneHide}`}>
              <dt>Total interest over the loan (about)</dt>
              <dd>{money(extraPaidInterest + planInterest)}</dd>
              <span className={styles.statNote}>
                {money(extraPaidInterest)} paid so far + {money(planInterest)} to come
              </span>
            </div>
          )}
        </dl>
      )}

      {totalPct !== null && (
        <div className={styles.extraProgress}>
          <div className={styles.extraProgressHead}>
            <div>
              <span className={styles.panelLabel}>Extra paid so far</span>
              <strong className={`${styles.extraProgressValue} tabular-nums`}>
                {money(progress.totalPaid)}{' '}
                <span className={styles.extraProgressOf}>
                  of {money(progress.totalPlanned)} target
                </span>
              </strong>
            </div>
            <div className={`${styles.extraProgressSide} tabular-nums`}>
              <strong>{Math.round(totalPct)}%</strong>
              <span className={styles.statNote}>
                {progress.totalPaid >= progress.totalPlanned
                  ? 'All the extra is paid'
                  : `${money(progress.totalPlanned - progress.totalPaid)} still to pay`}
              </span>
            </div>
          </div>
          <div
            className={`${styles.track} ${styles.extraTrack}`}
            role="img"
            aria-label={`${Math.round(totalPct)}% of the extra paid`}
          >
            <div className={styles.fill} style={{ width: `${totalPct}%` }} />
          </div>
        </div>
      )}

      <table className={`${styles.table} ${styles.yearTable} tabular-nums`}>
        <thead>
          <tr>
            <th scope="col">Year</th>
            <th scope="col">Extra to pay</th>
            <th scope="col">Extra paid</th>
            <th scope="col" aria-label="Progress" className={styles.phoneHide} />
            <th scope="col" className={styles.phoneHide}>
              Owed at year end (plan)
            </th>
          </tr>
        </thead>
        <tbody>
          {progress.years.map((y) => (
            <tr key={y.year} className={y.current ? styles.currentYear : undefined}>
              <td>
                {y.year}
                {y.current ? ' · this year' : ''}
              </td>
              <td>
                {money(y.planned)}
                {y.due.length > 0 && (
                  <span className={styles.dueList}>
                    {y.due.map((d) =>
                      d.paidOn ? (
                        <span
                          key={d.date}
                          className={styles.duePaid}
                          title={`Paid ${statementDate(d.paidOn)}`}
                        >
                          <Check size={12} aria-hidden="true" /> {shortDate(d.date)}
                        </span>
                      ) : (
                        <button
                          key={d.date}
                          type="button"
                          className={styles.dueButton}
                          onClick={() => onRecord(d)}
                          aria-haspopup="dialog"
                          aria-label={`Record ${money(d.amount)} due ${statementDate(d.date)}`}
                          title="Record this payment"
                        >
                          {shortDate(d.date)} · Record
                        </button>
                      ),
                    )}
                  </span>
                )}
              </td>
              <td>{money(y.paid)}</td>
              <td className={`${styles.yearBarCell} ${styles.phoneHide}`}>
                {y.pct !== null && (
                  <div
                    className={styles.track}
                    role="img"
                    aria-label={`${Math.round(y.pct)}% paid`}
                  >
                    <div
                      className={`${styles.fill} ${y.past && y.pct < 100 ? styles.fillShort : ''}`}
                      style={{ width: `${y.pct}%` }}
                    />
                  </div>
                )}
              </td>
              <td className={styles.phoneHide}>{money(y.endBalance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.muted}>
        Extra paid counts what you record with Record a payment from{' '}
        {statementDate(loan.target.setOn)}.{' '}
        <button type="button" className={styles.linkButton} onClick={onRemove} disabled={saving}>
          Remove target
        </button>
      </p>
    </section>
  );
}

/**
 * Whether an extra payment is already in the loan's balance: as ticked, else when it was paid
 * before the day the balance was updated (a statement or an update after it counts it). One paid
 * on that day is taken as after it, as the update may have come first.
 */
function paidInBalance(loan, paying) {
  if (!loan || !paying) return false;
  if (typeof paying.inBalance === 'boolean') return paying.inBalance;
  return Boolean(loan.asOf && (paying.paidOn || today()) < loan.asOf);
}

/** A payment besides the regular ones, in a side panel: what is owed before and after it. */
function PaymentSheet({
  loan,
  amount,
  onAmount,
  paidOn,
  onPaidOn,
  inBalance,
  onInBalance,
  onSave,
  onClose,
  saving,
  error,
  money,
  typeNote,
}) {
  const now = loan ? loanToday(loan) : null;
  const paid = amountOf(amount);
  const balanceDay = loan?.asOf ? statementDate(loan.asOf) : null;
  return (
    <PlanSheet
      open={Boolean(loan)}
      onClose={onClose}
      title={loan ? `Record a payment · ${loan.name}` : 'Record a payment'}
      closeLabel="Close without saving"
      footer={
        loan && (
          <div className={styles.sheetFoot}>
            <Button size="sm" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => onSave(loan)}
              disabled={saving || !(paid > 0)}
            >
              {saving ? 'Saving…' : inBalance ? 'Save for History' : 'Take it off the balance'}
            </Button>
          </div>
        )
      }
    >
      {loan && (
        <div className={styles.sheetForm}>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <p className={styles.muted}>
            A lump sum or any amount paid on top of the regular payments, listed in History. One
            paid since your balance was updated comes off it; the regular payments are counted on
            their own.
            {typeNote ? ` ${typeNote}` : ''}
          </p>
          <label className={styles.field}>
            <span>Extra payment</span>
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => onAmount(e.target.value)}
              disabled={saving}
              autoFocus
            />
          </label>
          <label className={styles.field}>
            <span>Paid on</span>
            <input
              type="date"
              value={paidOn}
              max={today()}
              onChange={(e) => onPaidOn(e.target.value || today())}
              disabled={saving}
            />
          </label>
          <label className={styles.checkField}>
            <input
              type="checkbox"
              checked={inBalance}
              onChange={(e) => onInBalance(e.target.checked)}
              disabled={saving}
            />
            <span>
              Already in my balance
              <span className={styles.muted}>
                {inBalance
                  ? `Kept for History only: the balance stays as it is${balanceDay ? ` (updated ${balanceDay})` : ''}.`
                  : `Paid after the balance was last updated${balanceDay ? ` (${balanceDay})` : ''}: it comes off it.`}
              </span>
            </span>
          </label>
          <dl className={`${styles.stats} tabular-nums`}>
            <div>
              <dt>Owed today</dt>
              <dd>{money(now.balance)}</dd>
            </div>
            <div>
              <dt>Owed after it</dt>
              <dd>{money(inBalance ? now.balance : Math.max(0, now.balance - paid))}</dd>
            </div>
          </dl>
        </div>
      )}
    </PlanSheet>
  );
}

/**
 * What the user owes: each car loan's balance today (kept up from its rate and payment between
 * updates), its payment, what is left and when it is paid off. A loan is typed in, or read from a
 * screenshot of the lender's app (on this device) or a PDF statement (only its figures are kept).
 */
export function LiabilitiesSection({ fxRate = null }) {
  const { hideBalances, displayCurrency } = usePreferences();
  const refreshPages = useRefreshPages();
  const [loans, setLoans] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null); // { ...fields, id? } while adding or updating
  // A saved loan's figures open locked, so they are not changed by mistake
  const [unlocked, setUnlocked] = useState(false);
  const [reading, setReading] = useState('');
  const [saving, setSaving] = useState(false);
  const [paying, setPaying] = useState(null); // { id, amount }
  const [scheduleFor, setScheduleFor] = useState(null); // the loan whose payments are shown
  const [deleting, setDeleting] = useState(null); // the loan asked to be deleted, until confirmed
  const [removingTarget, setRemovingTarget] = useState(null); // the loan whose target goes, once confirmed
  const fileRef = useRef(null);
  const formRef = useRef(null);
  // When the form opens, the cursor goes in the field asked for
  const [focusField, setFocusField] = useState(null);
  const formOpen = Boolean(form);
  useEffect(() => {
    if (!formOpen || !formRef.current) return;
    const input = formRef.current.querySelector(`[name="${focusField || 'balance'}"]`);
    input?.focus({ preventScroll: true });
  }, [formOpen, focusField]);
  // Loans are in Canadian dollars: shown in US dollars with the page in USD, typed in CAD
  const money = (n) => {
    if (hideBalances) return HIDDEN;
    const shown = inView(n, 'CAD', displayCurrency, fxRate?.rate);
    return formatCurrency(shown.amount, shown.currency);
  };
  const typeNote =
    displayCurrency === 'USD' && fxRate?.rate > 0
      ? 'Type amounts in Canadian dollars, as on your loan statement.'
      : null;
  // Kept the same between renders, so a side panel does not take the cursor back while typing
  const closeForm = useCallback(() => setForm(null), []);
  const closePaying = useCallback(() => setPaying(null), []);
  const closeSchedule = useCallback(() => setScheduleFor(null), []);
  const closeDeleting = useCallback(() => setDeleting(null), []);
  const closeRemovingTarget = useCallback(() => setRemovingTarget(null), []);
  const confirmDelete = async () => {
    setSaving(true);
    setError('');
    try {
      await send('DELETE', { id: deleting.id });
      setDeleting(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const load = async () => {
    try {
      const res = await fetch('/api/liabilities');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load your loans.');
      setLoans(data.liabilities || []);
    } catch (err) {
      setError(err.message);
      setLoans([]);
    }
  };
  useEffect(() => {
    let alive = true;
    fetch('/api/liabilities')
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not load your loans.');
        return data.liabilities || [];
      })
      .then((list) => alive && setLoans(list))
      .catch((err) => {
        if (!alive) return;
        setError(err.message);
        setLoans([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const send = async (method, body) => {
    const res = await fetch(
      method === 'DELETE'
        ? `/api/liabilities?id=${encodeURIComponent(body.id)}`
        : '/api/liabilities',
      {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'DELETE' ? undefined : JSON.stringify(body),
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not save.');
    await load();
    refreshPages();
    return data;
  };

  const readFile = async (file) => {
    if (!file) return;
    setError('');
    try {
      let read;
      if (isPhotoFile(file)) {
        if (!isReadablePhoto(file))
          throw new Error('Save the screenshot as a PNG or JPEG and try again.');
        setReading('Reading the screenshot on this device…');
        read = parseLoanText(await readPhotoText(file));
      } else {
        setReading('Reading the statement…');
        const body = new FormData();
        body.append('file', file);
        const res = await fetch('/api/liabilities/parse', { method: 'POST', body });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not read the statement.');
        read = data.loan;
      }
      if (read.balance === null) {
        throw new Error('No balance was found in it. Type the figures in instead.');
      }
      setForm((f) => withRead(f || EMPTY, read, isPhotoFile(file) ? 'screenshot' : 'statement'));
    } catch (err) {
      setError(err.message);
    } finally {
      setReading('');
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const body = {
        ...form,
        lender: form.lender || null,
        interestRate: numberOf(form.interestRate),
        payment: numberOf(form.payment),
        originalAmount: numberOf(form.originalAmount),
        termMonths: numberOf(form.termMonths),
        balance: numberOf(form.balance),
        nextPaymentDate: form.nextPaymentDate || null,
        startDate: form.startDate || null,
        endDate:
          form.endDate ||
          termEndOf(form.startDate, numberOf(form.termMonths), form.nextPaymentDate) ||
          null,
        asOf: form.asOf || today(),
      };
      await send(form.id ? 'PATCH' : 'POST', body);
      setForm(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  // A payment besides the regular ones: taken off today's balance, from today
  // A payoff target saved for a loan, or taken off it (null)
  const saveTarget = async (loan, target) => {
    if (target === undefined) return;
    setSaving(true);
    setError('');
    try {
      await send('PATCH', { id: loan.id, target });
      setRemovingTarget(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const recordPayment = async (loan) => {
    const amount = Number(String(paying?.amount || '').replace(/[$,\s]/g, ''));
    const paidOn = paying?.paidOn || today();
    if (!(amount > 0)) {
      setError('Enter the amount you paid.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const now = loanToday(loan);
      // Kept, so History lists it and a target's progress can count it in its year
      const extraPayments = [...(loan.extraPayments || []), { amount, paidOn }];
      await send(
        'PATCH',
        paidInBalance(loan, paying)
          ? // Already in the balance as updated: only listed, the balance stays
            { id: loan.id, extraPayments }
          : { id: loan.id, balance: Math.max(0, now.balance - amount), asOf: today(), extraPayments },
      );
      setPaying(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  // The form, filled in from a saved loan, with today's balance
  const openUpdate = (loan, now, focus = null) => {
    setFocusField(focus);
    // Opened to fill in one missing figure: open to typing
    setUnlocked(Boolean(focus));
    setForm({
      ...EMPTY,
      ...Object.fromEntries(
        Object.keys(EMPTY).map((k) => [
          k,
          loan[k] === null || loan[k] === undefined ? '' : String(loan[k]),
        ]),
      ),
      balance: String(now.balance),
      asOf: today(),
      endAuto: Boolean(loan.endEstimated),
      id: loan.id,
    });
  };
  // The term's end from the form's start date and term, to set beside the one shown
  const formTermEnd = form
    ? termEndOf(form.startDate, numberOf(form.termMonths), form.nextPaymentDate)
    : null;
  const figures = (loans || []).map((loan) => loanToday(loan));
  const total = figures.reduce((sum, now) => sum + now.balance, 0);
  // The amount borrowed, across the loans whose amount is known or can be worked out
  const withAmount = figures.filter((now) => now.original !== null);
  const borrowed = withAmount.reduce((sum, now) => sum + now.original, 0);
  const paidDown = withAmount.reduce(
    (sum, now) => sum + Math.max(0, now.original - now.balance),
    0,
  );
  const borrowedEstimated = withAmount.some((now) => now.originalEstimated);
  // The interest paid so far, across the loans it can be worked out for
  const interestSoFar = (loans || [])
    .map((loan) => extraPaidSoFar(loan, today()))
    .filter(Boolean)
    .reduce((sum, e) => sum + e.interestPaid, 0);
  const field = (key, label, props = {}) => (
    <label className={styles.field}>
      <span>{label}</span>
      <input
        name={key}
        value={form[key] ?? ''}
        onChange={(e) => setForm((f) => withTermEnd(f, key, e.target.value))}
        disabled={saving}
        {...props}
      />
    </label>
  );

  return (
    <div className={styles.page}>
      <PageHeader
        title="Liabilities"
        subtitle="What you owe: each loan's balance, where each payment goes and when it is paid off"
      >
        <Button
          size="sm"
          onClick={() => {
            setFocusField(null);
            setForm({ ...EMPTY, asOf: today() });
          }}
          aria-label="Add a car loan"
          title="Add a car loan"
        >
          <Plus size={14} aria-hidden="true" /> Add
        </Button>
        {loans?.length > 0 && <LoanExport loans={loans} withLabel />}
      </PageHeader>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {loans === null && <p className={styles.muted}>Loading…</p>}
      {loans?.length > 0 && (
        <dl className={`${styles.totals} tabular-nums`}>
          <div>
            <dt>Owed today</dt>
            <dd>{money(total)}</dd>
          </div>
          {withAmount.length > 0 && (
            <>
              <div>
                <dt>Total loan amount{borrowedEstimated ? ' (about)' : ''}</dt>
                <dd>{money(borrowed)}</dd>
              </div>
              <div>
                <dt>Paid down so far</dt>
                <dd>{money(paidDown)}</dd>
              </div>
            </>
          )}
          {interestSoFar > 0 && (
            <div className={styles.totalWarn}>
              <dt>Interest paid so far (about)</dt>
              <dd>{money(interestSoFar)}</dd>
            </div>
          )}
        </dl>
      )}
      {loans?.length === 0 && !form && (
        <Card>
          <p className={styles.muted}>
            No loans yet. Add one by typing its figures in, or from a screenshot of your lender’s
            app.
          </p>
        </Card>
      )}

      {(loans || []).map((loan) => {
        const now = loanToday(loan);
        const plan = loanPayoff(loan, today());
        const extraPaid = extraPaidSoFar(loan, today());
        return (
          <Card
            key={loan.id}
            title={loan.name}
            subtitle={[loan.lender, loan.interestRate !== null ? `${loan.interestRate}%` : null]
              .filter(Boolean)
              .join(' · ')}
            actions={
              <div className={styles.iconRow} role="toolbar" aria-label={`${loan.name} actions`}>
                {plan && (
                  <button
                    type="button"
                    className={styles.iconButton}
                    onClick={() => setScheduleFor(loan.id)}
                    aria-label="See every payment"
                    title="See every payment"
                    aria-haspopup="dialog"
                  >
                    <ListOrdered size={16} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className={styles.iconButton}
                  onClick={() => setPaying({ id: loan.id, amount: '', paidOn: today() })}
                  aria-label="Record a payment"
                  title="Record a payment"
                  aria-haspopup="dialog"
                >
                  <HandCoins size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={styles.iconButton}
                  onClick={() => openUpdate(loan, now)}
                  aria-label="Update"
                  title="Update"
                  aria-haspopup="dialog"
                >
                  <Pencil size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`${styles.iconButton} ${styles.deleteButton}`}
                  onClick={() => setDeleting(loan)}
                  aria-label={`Delete ${loan.name}`}
                  title="Delete"
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </div>
            }
          >
            <div className={styles.loan}>
              <div className={styles.balanceRow}>
                <strong className="tabular-nums">{money(now.balance)}</strong>
                <span className={styles.muted}>
                  owed ·{' '}
                  {now.estimated
                    ? `about, after ${now.paymentsSinceUpdate} ${now.paymentsSinceUpdate === 1 ? 'payment' : 'payments'} since ${statementDate(loan.asOf)}`
                    : `as of ${statementDate(loan.asOf)}`}
                </span>
              </div>
              {now.paidPct !== null && (
                <div className={styles.progress}>
                  <div
                    className={styles.track}
                    role="img"
                    aria-label={`${Math.round(now.paidPct)}% paid`}
                  >
                    <div className={styles.fill} style={{ width: `${now.paidPct}%` }} />
                  </div>
                  <span className={`${styles.muted} tabular-nums`}>
                    {Math.round(now.paidPct)}% paid ·{' '}
                    {money(Math.max(0, now.original - now.balance))} of {money(now.original)}
                    {now.originalEstimated ? ' borrowed (about, from its term)' : ' borrowed'}
                  </span>
                </div>
              )}
              <dl className={`${styles.stats} tabular-nums`}>
                {loan.payment !== null && (
                  <div className={styles.phoneHide}>
                    <dt>Payment</dt>
                    <dd>
                      {money(loan.payment)} {frequencyLabel(loan.paymentFrequency)}
                    </dd>
                  </div>
                )}
                {now.paymentsLeft !== null && (
                  <div className={`${styles.highlight} ${styles.highlightGood}`}>
                    <dt>Paid off, as it stands</dt>
                    <dd>{now.paidOffOn ? statementDate(now.paidOffOn) : '—'}</dd>
                    <span className={styles.statNote}>
                      {now.paymentsLeft} {now.paymentsLeft === 1 ? 'payment' : 'payments'} left
                    </span>
                  </div>
                )}
                {loan.payment !== null && (
                  <div className={styles.phoneHide}>
                    <dt>End with no extra paid</dt>
                    {loan.endDate ? (
                      <>
                        <dd>{statementDate(loan.endDate)}</dd>
                        <span className={styles.statNote}>
                          {monthsSooner(now.paidOffOn, loan.endDate) > 0
                            ? `${monthsText(monthsSooner(now.paidOffOn, loan.endDate))} later`
                            : loan.endEstimated
                              ? 'From its start and term'
                              : 'Its term’s end'}
                        </span>
                      </>
                    ) : (
                      <dd>
                        <button
                          type="button"
                          className={styles.linkButton}
                          onClick={() => openUpdate(loan, now, 'startDate')}
                        >
                          Add its start date
                        </button>
                      </dd>
                    )}
                  </div>
                )}
                {extraPaid && extraPaid.amount > 0 && (
                  <div className={`${styles.highlight} ${styles.highlightGood}`}>
                    <dt>Extra paid so far (about)</dt>
                    <dd>{money(extraPaid.amount)}</dd>
                    <span className={styles.statNote}>
                      On top of {extraPaid.paymentsMade} regular payments
                    </span>
                  </div>
                )}
                {extraPaid && extraPaid.interestPaid > 0 && (
                  <div
                    className={`${styles.highlight} ${styles.highlightWarn} ${styles.phoneHide}`}
                  >
                    <dt>Interest paid so far (about)</dt>
                    <dd>{money(extraPaid.interestPaid)}</dd>
                    <span className={styles.statNote}>
                      In {extraPaid.paymentsMade} regular payments
                    </span>
                  </div>
                )}
                {plan && (
                  <div className={`${styles.highlight} ${styles.highlightWarn}`}>
                    <dt>Interest still to pay</dt>
                    <dd>{money(plan.interest)}</dd>
                    <span className={styles.statNote}>
                      {plan.payments} {plan.payments === 1 ? 'payment' : 'payments'} to go
                    </span>
                  </div>
                )}
              </dl>
              <LoanPlan
                loan={loan}
                money={money}
                typeNote={typeNote}
                showAll={scheduleFor === loan.id}
                onClose={closeSchedule}
                saving={saving}
                onSaveTarget={(target) => saveTarget(loan, target)}
                onRemoveTarget={() => setRemovingTarget(loan)}
              />
              {loan.target && (
                <TargetProgress
                  loan={loan}
                  money={money}
                  saving={saving}
                  onRemove={() => setRemovingTarget(loan)}
                  onRecord={(due) =>
                    setPaying({
                      id: loan.id,
                      amount: String(due.amount),
                      // A payment cannot be dated ahead of today
                      paidOn: due.date <= today() ? due.date : today(),
                    })
                  }
                />
              )}
              {loan.payment === null && (
                <p className={styles.muted}>
                  Add its payment (Update) to see where each payment goes, when it is paid off and
                  what paying extra would save.
                </p>
              )}
            </div>
          </Card>
        );
      })}

      <PlanSheet
        open={Boolean(form)}
        onClose={closeForm}
        title={form?.id ? `Update ${form.name || 'the loan'}` : 'Add a car loan'}
        closeLabel="Close without saving"
        wide
        footer={
          form && (
            <div className={styles.sheetFoot}>
              <Button size="sm" onClick={closeForm} disabled={saving}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={save}
                disabled={saving || !form.balance || (form.id && !unlocked)}
              >
                {saving ? 'Saving…' : form.id ? 'Save changes' : 'Save loan'}
              </Button>
            </div>
          )
        }
      >
        {form && (
          <div className={styles.sheetForm} ref={formRef}>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            {form.id && (
              <div className={styles.lockBar}>
                {unlocked ? (
                  <LockOpen size={15} aria-hidden="true" />
                ) : (
                  <Lock size={15} aria-hidden="true" />
                )}
                <span>
                  {unlocked
                    ? 'Unlocked: changes are saved when you press Save changes.'
                    : 'Locked, so these figures are not changed by mistake.'}
                </span>
                <Button size="sm" onClick={() => setUnlocked((u) => !u)} disabled={saving}>
                  {unlocked ? 'Lock' : 'Unlock to edit'}
                </Button>
              </div>
            )}
            <fieldset className={styles.lockSet} disabled={Boolean(form.id) && !unlocked}>
              <div className={styles.row}>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,application/pdf"
                  aria-label="Screenshot or statement of the loan"
                  onChange={(e) => readFile(e.target.files?.[0])}
                  disabled={saving || Boolean(reading)}
                />
                <span className={styles.muted}>
                  {reading ||
                    'Fill in from a screenshot of your lender’s app or a PDF statement, then check the figures. Its account number is not kept.'}
                  {typeNote && !reading ? ` ${typeNote}` : ''}
                </span>
              </div>
              <div className={styles.grid}>
                {field('name', 'Name')}
                {field('lender', 'Lender')}
                {field('balance', 'Balance owing', { inputMode: 'decimal', required: true })}
                {field('asOf', 'Balance as of', { type: 'date' })}
                {field('interestRate', 'Interest rate (%)', { inputMode: 'decimal' })}
                {field('payment', 'Payment', { inputMode: 'decimal' })}
                <label className={styles.field}>
                  <span>How often</span>
                  <select
                    value={form.paymentFrequency}
                    onChange={(e) => setForm((f) => ({ ...f, paymentFrequency: e.target.value }))}
                    disabled={saving}
                  >
                    {PAYMENT_FREQUENCIES.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
                {field('nextPaymentDate', 'Next payment on', { type: 'date' })}
                {field('startDate', 'Loan started', {
                  type: 'date',
                  title: 'The day the loan was taken out, not its first payment',
                })}
                {field('termMonths', 'Term (months)', { inputMode: 'numeric' })}
                <div className={styles.fieldWithNote}>
                  {field(
                    'endDate',
                    form.endAuto ? 'Term ends (from start and term)' : 'Term ends (maturity)',
                    { type: 'date' },
                  )}
                  {formTermEnd && formTermEnd !== form.endDate && (
                    <span className={styles.statNote}>
                      The start and term give {statementDate(formTermEnd)}.{' '}
                      <button
                        type="button"
                        className={styles.linkButton}
                        onClick={() =>
                          setForm((f) => ({ ...f, endDate: formTermEnd, endAuto: true }))
                        }
                      >
                        Use it
                      </button>
                    </span>
                  )}
                </div>
                {field('originalAmount', 'Amount borrowed (if known)', { inputMode: 'decimal' })}
              </div>
            </fieldset>
          </div>
        )}
      </PlanSheet>

      <Modal open={Boolean(deleting)} onClose={closeDeleting} title="Delete this loan?">
        {deleting && (
          <div className={styles.sheetForm}>
            <p>
              <strong>{deleting.name}</strong>
              {deleting.lender ? ` (${deleting.lender})` : ''} and its figures will be deleted. This
              cannot be undone.
            </p>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <div className={styles.sheetFoot}>
              <Button size="sm" onClick={closeDeleting} disabled={saving}>
                Cancel
              </Button>
              <Button size="sm" variant="danger" onClick={confirmDelete} disabled={saving}>
                {saving ? 'Deleting…' : 'Delete'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(removingTarget)}
        onClose={closeRemovingTarget}
        title="Remove this target?"
      >
        {removingTarget && (
          <div className={styles.sheetForm}>
            <p>
              The target to pay off {removingTarget.name} by{' '}
              {removingTarget.target ? statementDate(removingTarget.target.date) : ''} and its
              yearly plan will be removed. The extra payments you recorded stay with the loan.
            </p>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <div className={styles.sheetFoot}>
              <Button size="sm" onClick={closeRemovingTarget} disabled={saving}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => saveTarget(removingTarget, null)}
                disabled={saving}
              >
                {saving ? 'Removing…' : 'Remove target'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <PaymentSheet
        loan={(loans || []).find((l) => l.id === paying?.id) || null}
        amount={paying?.amount || ''}
        onAmount={(amount) => setPaying((p) => ({ ...p, amount }))}
        paidOn={paying?.paidOn || today()}
        onPaidOn={(paidOn) => setPaying((p) => ({ ...p, paidOn, inBalance: null }))}
        inBalance={paidInBalance((loans || []).find((l) => l.id === paying?.id), paying)}
        onInBalance={(inBalance) => setPaying((p) => ({ ...p, inBalance }))}
        onSave={recordPayment}
        onClose={closePaying}
        saving={saving}
        error={error}
        money={money}
        typeNote={typeNote}
      />
    </div>
  );
}
