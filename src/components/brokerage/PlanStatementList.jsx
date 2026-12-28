'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import {
  assetMixText,
  PLAN_ACCOUNTS,
  planAccount,
  statementDate,
} from '@/lib/portfolio/planAccounts';
import { formatCurrency } from '@/utils/format';
import styles from './PlanStatementList.module.css';

const money = (amount) => formatCurrency(amount, 'CAD');

/**
 * Group plan statements read from several PDFs (an RRSP, a spousal RRSP, a pension plan): what
 * each says its account holds, each file to look at again, and a button that updates the
 * account from it. When two are of the same plan, only the later one is used.
 */
export function PlanStatementList({ items = [], onUpdated }) {
  // The plan each statement is of: as read, or as chosen when it does not say
  const [plans, setPlans] = useState(() => items.map((item) => item.statement.plan || ''));
  const [status, setStatus] = useState(() => items.map(() => null));
  const [viewing, setViewing] = useState(null);

  // The file looked at: a link made when it is opened and let go when it is closed
  const viewFile = items[viewing]?.file || null;
  const viewUrl = useMemo(
    () =>
      viewFile && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(viewFile) : null,
    [viewFile],
  );
  useEffect(() => () => viewUrl && URL.revokeObjectURL(viewUrl), [viewUrl]);
  const viewerRef = useRef(null);
  useEffect(() => {
    if (viewUrl) viewerRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [viewUrl]);

  // A statement left out for a later one of the same plan
  const supersededBy = (index) => {
    const plan = plans[index];
    if (!plan) return null;
    const asOf = items[index].statement.asOf || '';
    const later = items.findIndex(
      (other, j) =>
        j !== index &&
        plans[j] === plan &&
        ((other.statement.asOf || '') > asOf ||
          ((other.statement.asOf || '') === asOf && j > index)),
    );
    return later >= 0 ? later : null;
  };
  // The account as saved: this statement already, or a later one
  const savedState = (index) => {
    const saved = items[index].saved?.[plans[index]];
    const { asOf, value } = items[index].statement;
    if (!saved?.asOf || !asOf) return null;
    if (saved.asOf > asOf) return { later: true, asOf: saved.asOf };
    if (saved.asOf === asOf && Math.abs(saved.value - value) < 0.01 && saved.documented !== false) {
      return { same: true };
    }
    return null;
  };
  const usable = items
    .map((_, index) => index)
    .filter((index) => plans[index] && supersededBy(index) === null && !savedState(index));
  const pending = usable.filter((index) => status[index]?.state !== 'saved');
  const saving = status.some((s) => s?.state === 'saving');

  const setOne = (index, next) => setStatus((all) => all.map((s, j) => (j === index ? next : s)));

  const update = async (index) => {
    const { statement } = items[index];
    setOne(index, { state: 'saving' });
    try {
      const res = await fetch('/api/holdings/plan-statement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan: plans[index],
          brokerage: statement.brokerage,
          value: statement.value,
          asOf: statement.asOf,
          fileName: items[index].fileName,
          funds: statement.funds,
          assetMix: statement.assetMix || [],
          growth: statement.growth,
          wentIn: statement.wentIn?.total ?? null,
          returns: statement.returns || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update the account.');
      setOne(index, {
        state: 'saved',
        message: data.added ? `Added as ${data.accountName}.` : `${data.accountName} updated.`,
      });
      return true;
    } catch (err) {
      setOne(index, { state: 'error', message: err.message });
      return false;
    }
  };

  const updateMany = async (indexes) => {
    let any = false;
    for (const index of indexes) any = (await update(index)) || any;
    if (any) onUpdated?.();
  };

  // Each statement that can be used updates its account as soon as it is read; one whose plan is
  // not said waits to be chosen. Once per list (a new upload makes a new list)
  const started = useRef(false);
  useEffect(() => {
    if (started.current || pending.length === 0) return;
    started.current = true;
    updateMany(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (items.length === 0) return null;
  const stillToCome = items.some((item) => !/-12-31$/.test(item.statement.asOf || ''));

  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <strong>
          {items.length === 1 ? 'A plan statement' : `${items.length} plan statements`}
        </strong>
        {stillToCome && (
          <span className={styles.note}>
            Values on the statement’s last day, not final for the year. Uploading a later statement
            (the December one) replaces them.
          </span>
        )}
      </div>

      {items.map((item, index) => {
        const { statement } = item;
        const day = statementDate(statement.asOf);
        const later = supersededBy(index);
        const state = status[index];
        const account = planAccount(plans[index]);
        const already = state?.state === 'saved' ? null : savedState(index);
        return (
          <div key={`${item.fileName}-${index}`} className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <div className={styles.title}>
                  {statement.brokerage} {account ? account.label : 'plan'}
                </div>
                <div className={styles.meta}>{item.fileName}</div>
              </div>
              <div className={styles.value}>
                <strong className="tabular-nums">{money(statement.value)}</strong>
                {day && <span className={styles.meta}>as of {day}</span>}
              </div>
            </div>

            <label className={styles.planField}>
              <span>Plan</span>
              <select
                value={plans[index]}
                disabled={saving || state?.state === 'saved'}
                aria-label={`Plan of ${item.fileName}`}
                onChange={(event) => {
                  const next = event.target.value;
                  setPlans((all) => all.map((p, j) => (j === index ? next : p)));
                  setOne(index, null);
                }}
              >
                {!statement.plan && <option value="">Choose the plan</option>}
                {PLAN_ACCOUNTS.map((plan) => (
                  <option key={plan.key} value={plan.key}>
                    {plan.label}
                  </option>
                ))}
              </select>
              {statement.plan && <span className={styles.meta}>as the statement says</span>}
            </label>

            {statement.funds.length > 0 && (
              <ul className={styles.funds}>
                {statement.funds.map((fund) => (
                  <li key={fund.code}>
                    <span>{fund.name}</span>
                    <span className="tabular-nums">
                      {fund.units} units × {money(fund.price)} = {money(fund.value)}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {statement.assetMix?.length > 0 && (
              <div className={styles.meta}>Mix: {assetMixText(statement.assetMix)}</div>
            )}

            {statement.wentIn && (
              <div className={styles.meta}>
                Went in this period: {money(statement.wentIn.total)}
                {statement.wentIn.employer > 0 || statement.wentIn.member > 0
                  ? ` (yours ${money(statement.wentIn.member)}, your employer’s ${money(statement.wentIn.employer)})`
                  : ''}
              </div>
            )}

            {later !== null && (
              <div className={styles.meta}>
                Left out: {items[later].fileName} is a later statement of this plan.
              </div>
            )}
            {already?.later && (
              <div className={styles.meta}>
                Left out: the account is already from a later statement, of{' '}
                {statementDate(already.asOf)}.
              </div>
            )}
            {state?.message && (
              <div
                className={state.state === 'error' ? styles.error : styles.saved}
                role={state.state === 'error' ? 'alert' : 'status'}
              >
                {state.message}
              </div>
            )}

            <div className={styles.cardActions}>
              <Button
                variant="secondary"
                size="sm"
                aria-pressed={viewing === index}
                onClick={() => setViewing(viewing === index ? null : index)}
              >
                {viewing === index ? 'Hide statement' : 'View statement'}
              </Button>
              {state?.state === 'saved' ? (
                <Badge tone="emerald">Updated</Badge>
              ) : already?.same ? (
                <>
                  <Badge tone="emerald">Up to date</Badge>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={saving}
                    onClick={() => updateMany([index])}
                  >
                    Update again
                  </Button>
                </>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={saving || !plans[index] || later !== null || Boolean(already)}
                  onClick={() => updateMany([index])}
                >
                  {state?.state === 'saving' ? 'Updating…' : 'Update account'}
                </Button>
              )}
            </div>
          </div>
        );
      })}

      {viewUrl && (
        <div ref={viewerRef} className={styles.viewer}>
          <div className={styles.viewerHead}>
            <span>{items[viewing]?.fileName}</span>
            <Button variant="secondary" size="sm" onClick={() => setViewing(null)}>
              Close
            </Button>
          </div>
          <iframe title={`Statement ${items[viewing]?.fileName}`} src={viewUrl} />
        </div>
      )}

      {pending.length > 1 && (
        <div className={styles.cardActions}>
          <Button variant="solid" disabled={saving} onClick={() => updateMany(pending)}>
            {saving ? 'Updating…' : `Update all ${pending.length} accounts`}
          </Button>
        </div>
      )}
    </div>
  );
}
