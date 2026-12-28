'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import {
  PAYMENT_FREQUENCIES,
  loanPayoff,
  loanSchedule,
  loanToday,
  parseLoanText,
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
const monthsText = (n) => `${n} ${n === 1 ? 'month' : 'months'}`;

/**
 * Where each payment goes and when the loan is paid off: the next payment split into interest and
 * what pays the loan down, the payoff date against the term's end, a "what if I pay extra?" sum
 * and every payment still to come.
 */
function LoanPlan({ loan, money }) {
  const [extraNow, setExtraNow] = useState('');
  const [extraEach, setExtraEach] = useState('');
  const [showAll, setShowAll] = useState(false);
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
      <div className={styles.split}>
        <p>
          Next payment, {statementDate(next.date)}: <strong>{money(next.payment)}</strong> —{' '}
          <span className={styles.interestInk}>{money(next.interest)} interest</span>,{' '}
          <span className={styles.principalInk}>{money(next.principal)} pays down the loan</span>
        </p>
        <div
          className={styles.splitBar}
          role="img"
          aria-label={`${principalPct}% of the payment pays down the loan, ${100 - principalPct}% is interest`}
        >
          <div className={styles.principalPart} style={{ width: `${principalPct}%` }} />
          <div className={styles.interestPart} style={{ width: `${100 - principalPct}%` }} />
        </div>
        <p className={styles.muted}>
          Paid off {statementDate(plan.paidOffOn)} after {plan.payments}{' '}
          {plan.payments === 1 ? 'payment' : 'payments'}, with {money(plan.interest)} interest still
          to pay
          {plan.monthsBeforeTermEnd > 0
            ? ` · ${monthsText(plan.monthsBeforeTermEnd)} before the term ends (${statementDate(loan.endDate)}), from the extra you have paid`
            : ''}
          .
        </p>
      </div>

      <div className={styles.whatIf}>
        <strong>What if I pay extra?</strong>
        <div className={styles.row}>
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
        {faster && (
          <p aria-live="polite">
            Paid off <strong>{statementDate(faster.paidOffOn)}</strong>, {faster.paymentsSooner}{' '}
            {faster.paymentsSooner === 1 ? 'payment' : 'payments'} sooner, saving{' '}
            <strong>{money(faster.interestSaved)}</strong> in interest.
          </p>
        )}
      </div>

      <Button size="sm" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
        {showAll ? 'Hide the payments' : 'See every payment'}
      </Button>
      {showAll && (
        <div className={styles.tableWrap}>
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
      )}
    </div>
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
  const fileRef = useRef(null);
  const money = (n) => (hideBalances ? HIDDEN : formatCurrency(n, 'CAD'));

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
        interestRate: form.interestRate === '' ? null : Number(form.interestRate),
        payment: form.payment === '' ? null : Number(form.payment),
        originalAmount: form.originalAmount === '' ? null : Number(form.originalAmount),
        termMonths: form.termMonths === '' ? null : Number(form.termMonths),
        balance: Number(String(form.balance).replace(/[$,\s]/g, '')),
        nextPaymentDate: form.nextPaymentDate || null,
        endDate: form.endDate || null,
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

  const total = (loans || []).reduce((sum, loan) => sum + loanToday(loan).balance, 0);
  const field = (key, label, props = {}) => (
    <label className={styles.field}>
      <span>{label}</span>
      <input
        value={form[key] ?? ''}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        disabled={saving}
        {...props}
      />
    </label>
  );

  return (
    <Card
      title="Liabilities"
      subtitle={loans?.length ? `${money(total)} owed today` : 'What you owe, such as a car loan'}
      actions={
        !form && (
          <Button size="sm" onClick={() => setForm({ ...EMPTY, asOf: today() })}>
            Add car loan
          </Button>
        )
      }
    >
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {loans === null && <p className={styles.muted}>Loading…</p>}
      {loans?.length === 0 && !form && (
        <p className={styles.muted}>
          No loans yet. Add one by typing its figures in, or from a screenshot of your lender’s app.
        </p>
      )}

      {(loans || []).map((loan) => {
        const now = loanToday(loan);
        return (
          <div key={loan.id} className={styles.loan}>
            <div className={styles.loanHead}>
              <div>
                <strong>{loan.name}</strong>
                <span className={styles.muted}>
                  {[loan.lender, loan.interestRate !== null ? `${loan.interestRate}%` : null]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <div className={styles.balance}>
                <strong className="tabular-nums">{money(now.balance)}</strong>
                <span className={styles.muted}>
                  {now.estimated
                    ? `About, after ${now.paymentsSinceUpdate} ${now.paymentsSinceUpdate === 1 ? 'payment' : 'payments'} since ${statementDate(loan.asOf)}`
                    : `As of ${statementDate(loan.asOf)}`}
                </span>
              </div>
            </div>
            {now.paidPct !== null && (
              <div
                className={styles.track}
                role="img"
                aria-label={`${Math.round(now.paidPct)}% paid`}
              >
                <div className={styles.fill} style={{ width: `${now.paidPct}%` }} />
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
                  <dt>Paid off</dt>
                  <dd>
                    {now.paidOffOn ? statementDate(now.paidOffOn) : '—'} · {now.paymentsLeft}{' '}
                    {now.paymentsLeft === 1 ? 'payment' : 'payments'} left
                  </dd>
                </div>
              )}
              {now.interestLeft !== null && (
                <div>
                  <dt>Interest still to pay</dt>
                  <dd>{money(now.interestLeft)}</dd>
                </div>
              )}
              {now.paidPct !== null && (
                <div>
                  <dt>Paid so far</dt>
                  <dd>
                    {Math.round(now.paidPct)}% of {money(now.original)}
                    {now.originalEstimated ? ' (about, from its term)' : ''}
                  </dd>
                </div>
              )}
              {loan.endDate && (
                <div>
                  <dt>Term ends</dt>
                  <dd>{statementDate(loan.endDate)}</dd>
                </div>
              )}
            </dl>
            <LoanPlan loan={loan} money={money} />
            {paying?.id === loan.id ? (
              <div className={styles.row}>
                <label className={styles.field}>
                  <span>Extra payment</span>
                  <input
                    inputMode="decimal"
                    value={paying.amount}
                    onChange={(e) => setPaying({ id: loan.id, amount: e.target.value })}
                    disabled={saving}
                    autoFocus
                  />
                </label>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => recordPayment(loan)}
                  disabled={saving}
                >
                  {saving ? 'Saving…' : 'Take it off'}
                </Button>
                <Button size="sm" onClick={() => setPaying(null)} disabled={saving}>
                  Cancel
                </Button>
              </div>
            ) : (
              <div className={styles.row}>
                <Button size="sm" onClick={() => setPaying({ id: loan.id, amount: '' })}>
                  Record a payment
                </Button>
                <Button
                  size="sm"
                  onClick={() =>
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
                      id: loan.id,
                    })
                  }
                >
                  Update
                </Button>
                <Button
                  size="sm"
                  onClick={async () => {
                    if (!window.confirm(`Remove ${loan.name}?`)) return;
                    try {
                      await send('DELETE', { id: loan.id });
                    } catch (err) {
                      setError(err.message);
                    }
                  }}
                >
                  Remove
                </Button>
              </div>
            )}
          </div>
        );
      })}

      {form && (
        <div className={styles.form}>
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
            {field('endDate', 'Term ends (maturity)', { type: 'date' })}
            {field('termMonths', 'Term (months)', { inputMode: 'numeric' })}
            {field('originalAmount', 'Amount borrowed (if known)', { inputMode: 'decimal' })}
          </div>
          <div className={styles.row}>
            <Button variant="primary" size="sm" onClick={save} disabled={saving || !form.balance}>
              {saving ? 'Saving…' : form.id ? 'Save changes' : 'Save loan'}
            </Button>
            <Button size="sm" onClick={() => setForm(null)} disabled={saving}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
