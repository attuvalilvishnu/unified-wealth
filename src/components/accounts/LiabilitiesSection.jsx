'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { HandCoins, ListOrdered, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { PlanSheet } from '@/components/calculator/PlanSheet';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { Modal } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import {
  PAYMENT_FREQUENCIES,
  extraPaidSoFar,
  loanPayoff,
  loanSchedule,
  loanToday,
  parseLoanText,
  termEndOf,
} from '@/lib/portfolio/liabilities';
import { statementDate } from '@/lib/portfolio/planAccounts';
import { isPhotoFile, isReadablePhoto, readPhotoText } from '@/lib/tax/readPhoto';
import { formatCurrency } from '@/utils/format';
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
const monthsText = (n) => `${n} ${n === 1 ? 'month' : 'months'}`;

/**
 * Where each payment goes and when the loan is paid off: the next payment split into interest and
 * what pays the loan down, the payoff date against the term's end, a "what if I pay extra?" sum
 * and every payment still to come.
 */
function LoanPlan({ loan, money, showAll, onClose }) {
  const [extraNow, setExtraNow] = useState('');
  const [extraEach, setExtraEach] = useState('');
  const day = today();
  const extra = { extraNow: amountOf(extraNow), extraEach: amountOf(extraEach) };
  const plan = loanPayoff(loan, day, extra);
  if (!plan) return null;
  const faster = plan.withExtra;
  const rows = showAll ? loanSchedule(loan, day, extra) : [];
  const { next } = plan;
  const principalPct = next.payment > 0 ? Math.round((next.principal / next.payment) * 100) : 0;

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
              <span>{money(next.interest)}</span>
            </li>
          </ul>
        </section>

        <section className={styles.panel} aria-label="What if I pay extra?">
          <span className={styles.panelLabel}>What if I pay extra?</span>
          <div className={styles.whatIfInputs}>
            <label className={styles.field}>
              <span>Lump sum now</span>
              <input
                inputMode="decimal"
                placeholder="0"
                value={extraNow}
                onChange={(e) => setExtraNow(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span>Extra each payment</span>
              <input
                inputMode="decimal"
                placeholder="0"
                value={extraEach}
                onChange={(e) => setExtraEach(e.target.value)}
              />
            </label>
          </div>
          <p className={styles.whatIfResult} aria-live="polite">
            {faster ? (
              <>
                Paid off <strong>{statementDate(faster.paidOffOn)}</strong>, {faster.paymentsSooner}{' '}
                {faster.paymentsSooner === 1 ? 'payment' : 'payments'} sooner, saving{' '}
                <strong>{money(faster.interestSaved)}</strong> in interest.
              </>
            ) : (
              <span className={styles.muted}>
                Type an amount to see how much sooner it is paid off and the interest saved.
              </span>
            )}
          </p>
        </section>
      </div>

      <PlanSheet
        open={showAll}
        onClose={onClose}
        title={`Every payment · ${loan.name}`}
        closeLabel="Close the payments"
        wide
        live={
          <p className={`${styles.sheetLive} tabular-nums`}>
            Paid off <strong>{statementDate((faster || plan).paidOffOn)}</strong> after{' '}
            {(faster || plan).payments} payments, with{' '}
            <strong>{money((faster || plan).interest)}</strong> interest
            {faster ? ', with the extra you typed in' : ''}.
          </p>
        }
      >
        <div className={styles.sheetTable}>
          <table className={`${styles.table} tabular-nums`}>
            <caption className={styles.muted}>
              {faster ? 'With the extra above. ' : ''}About: the lender’s own figures may differ by
              a few cents.
            </caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Payment</th>
                <th scope="col">Interest</th>
                <th scope="col">Pays down</th>
                <th scope="col">Left to pay</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date}>
                  <td>{statementDate(r.date)}</td>
                  <td>{money(r.payment)}</td>
                  <td>{money(r.interest)}</td>
                  <td>{money(r.principal)}</td>
                  <td>{money(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PlanSheet>
    </div>
  );
}

/** A payment besides the regular ones, in a side panel: what is owed before and after it. */
function PaymentSheet({ loan, amount, onAmount, onSave, onClose, saving, error, money }) {
  const now = loan ? loanToday(loan) : null;
  const paid = amountOf(amount);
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
              {saving ? 'Saving…' : 'Take it off the balance'}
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
            A lump sum or any amount paid on top of the regular payments. It comes off today’s
            balance; the regular payments are counted on their own.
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
          <dl className={`${styles.stats} tabular-nums`}>
            <div>
              <dt>Owed today</dt>
              <dd>{money(now.balance)}</dd>
            </div>
            <div>
              <dt>Owed after it</dt>
              <dd>{money(Math.max(0, now.balance - paid))}</dd>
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
export function LiabilitiesSection() {
  const { hideBalances } = usePreferences();
  const refreshPages = useRefreshPages();
  const [loans, setLoans] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null); // { ...fields, id? } while adding or updating
  const [reading, setReading] = useState('');
  const [saving, setSaving] = useState(false);
  const [paying, setPaying] = useState(null); // { id, amount }
  const [scheduleFor, setScheduleFor] = useState(null); // the loan whose payments are shown
  const [deleting, setDeleting] = useState(null); // the loan asked to be deleted, until confirmed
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
  const money = (n) => (hideBalances ? HIDDEN : formatCurrency(n, 'CAD'));
  // Kept the same between renders, so a side panel does not take the cursor back while typing
  const closeForm = useCallback(() => setForm(null), []);
  const closePaying = useCallback(() => setPaying(null), []);
  const closeSchedule = useCallback(() => setScheduleFor(null), []);
  const closeDeleting = useCallback(() => setDeleting(null), []);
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
  const recordPayment = async (loan) => {
    const amount = Number(String(paying?.amount || '').replace(/[$,\s]/g, ''));
    if (!(amount > 0)) {
      setError('Enter the amount you paid.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const now = loanToday(loan);
      await send('PATCH', {
        id: loan.id,
        balance: Math.max(0, now.balance - amount),
        asOf: today(),
      });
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
            <div>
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
                  onClick={() => setPaying({ id: loan.id, amount: '' })}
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
                  <div>
                    <dt>Payment</dt>
                    <dd>
                      {money(loan.payment)} {frequencyLabel(loan.paymentFrequency)}
                    </dd>
                  </div>
                )}
                {now.paymentsLeft !== null && (
                  <div>
                    <dt>Paid off, as it stands</dt>
                    <dd>{now.paidOffOn ? statementDate(now.paidOffOn) : '—'}</dd>
                    <span className={styles.statNote}>
                      {now.paymentsLeft} {now.paymentsLeft === 1 ? 'payment' : 'payments'} left
                    </span>
                  </div>
                )}
                {loan.payment !== null && (
                  <div>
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
                  <div>
                    <dt>Extra paid so far (about)</dt>
                    <dd>{money(extraPaid.amount)}</dd>
                    <span className={styles.statNote}>
                      On top of {extraPaid.paymentsMade} regular payments
                    </span>
                  </div>
                )}
                {extraPaid && extraPaid.interestPaid > 0 && (
                  <div>
                    <dt>Interest paid so far (about)</dt>
                    <dd>{money(extraPaid.interestPaid)}</dd>
                    <span className={styles.statNote}>
                      In {extraPaid.paymentsMade} regular payments
                    </span>
                  </div>
                )}
                {plan && (
                  <div>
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
                showAll={scheduleFor === loan.id}
                onClose={closeSchedule}
              />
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
              <Button variant="primary" size="sm" onClick={save} disabled={saving || !form.balance}>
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

      <PaymentSheet
        loan={(loans || []).find((l) => l.id === paying?.id) || null}
        amount={paying?.amount || ''}
        onAmount={(amount) => setPaying((p) => ({ ...p, amount }))}
        onSave={recordPayment}
        onClose={closePaying}
        saving={saving}
        error={error}
        money={money}
      />
    </div>
  );
}
