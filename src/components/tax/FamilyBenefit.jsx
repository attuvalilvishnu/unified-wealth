'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { Baby, Check, HeartHandshake, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { MoneyInput } from './MoneyInput';
import { childBenefitPayments } from '@/lib/tax/childBenefit';
import { formatCurrency } from '@/utils/format';
import styles from './TaxCalculatorClient.module.css';
import own from './FamilyBenefit.module.css';

const money = (n) => formatCurrency(n, 'CAD');
// A refund with a plus, an amount owing with a minus
const signed = (n) => `${n >= 0 ? '+' : '-'}${formatCurrency(Math.abs(n), 'CAD')}`;

// The child's age when the payments start, in July of the year after the return
function ageNote(birth, payYear) {
  const m = /^(\d{4})-(\d{2})$/.exec(birth || '');
  if (!m) return '';
  const months = payYear * 12 + 6 - (Number(m[1]) * 12 + Number(m[2]) - 1);
  if (months < 1) return `Born after July ${payYear}: paid from the month after birth.`;
  const years = Math.floor(months / 12);
  if (years >= 18) return `18 or older by July ${payYear}: no benefit from then.`;
  return `${years === 0 ? 'Under 1' : `Age ${years}`} in July ${payYear} · ${months <= 72 ? 'under-6 rate' : '6 to 17 rate'}`;
}

/** The family net income the CCB goes by: this return's line 23600, plus the spouse's. */
export const familyNetIncome = ({ family, netIncome, spouseNetIncome }) =>
  Math.max(0, Number(netIncome) || 0) + (family.partner ? Math.max(0, Number(spouseNetIncome) || 0) : 0);

/** The payments this year's returns set, or null with no children. */
export function familyBenefit({ family, netIncome, spouseNetIncome, taxYear }) {
  if (!family.children.some((c) => c.birth)) return null;
  return childBenefitPayments({
    baseYear: Number(taxYear),
    afni: familyNetIncome({ family, netIncome, spouseNetIncome }),
    children: family.children,
  });
}

/**
 * The Family tab: spouse, children, and the Canada Child Benefit this year's returns set.
 * The CCB is not on the T1; the CRA works it out from both spouses' returns.
 */
export function FamilyBenefit({
  family: savedFamily,
  setFamily,
  spouseNetIncome: typedSpouseIncome,
  setSpouseNetIncome,
  netIncome,
  taxYear,
  spouseLink = null,
  linkedSpouseIncome = null,
  sharedFamily = null,
  earlierFamily = null,
  grossIncome = 0,
  spouseGrossIncome = null,
  refund = 0,
  spouseRefund = null,
  spouseHidden = false,
}) {
  const link = spouseLink?.available ? spouseLink.link : null;
  const linked = link?.status === 'accepted';
  const spouseName = spouseLink?.spouse?.name || 'Your spouse';
  // Linked as spouses: married or common-law, with their income from their own Tax page
  // Linked with no children here: the spouse's children, as they saved them
  const family = useMemo(
    () => (sharedFamily ? sharedFamily : linked ? { ...savedFamily, partner: true } : savedFamily),
    [sharedFamily, linked, savedFamily]
  );
  const spouseNetIncome = linkedSpouseIncome ?? typedSpouseIncome;
  const result = useMemo(
    () => familyBenefit({ family, netIncome, spouseNetIncome, taxYear }),
    [family, netIncome, spouseNetIncome, taxYear]
  );
  const set = (patch) => setFamily((before) => ({ ...before, ...patch }));
  const setChild = (id, patch) =>
    setFamily((before) => ({ ...before, children: before.children.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  const addChild = () =>
    setFamily((before) => ({
      ...before,
      children: [...before.children, { id: `child-${Date.now()}`, name: '', birth: '', shared: false, disability: false }],
    }));
  const removeChild = (id) => setFamily((before) => ({ ...before, children: before.children.filter((c) => c.id !== id) }));
  const nextYear = Number(taxYear) + 1;

  return (
    <>
      <div className={styles.fieldGroup} role="group" aria-label="Spouse or partner">
        <h4 className={styles.fieldGroupTitle}>Spouse or partner</h4>
        {link && <LinkState link={link} name={spouseName} spouseLink={spouseLink} />}
        {!linked && (
        <label className={own.switchRow}>
          <span>
            <span className={own.switchTitle}>Married or common-law on December 31, {taxYear}</span>
            <span className={own.switchHint}>The child benefit goes by both your incomes.</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-label={`I had a spouse or common-law partner on December 31, ${taxYear}`}
            className={own.switch}
            checked={family.partner}
            onChange={(e) => set({ partner: e.target.checked })}
          />
        </label>
        )}
        {spouseLink?.available && !link && (
          <p className={own.linkHint}>
            <HeartHandshake size={14} aria-hidden="true" />
            <span>
              Is your spouse on UnifiedWealth? Link your accounts from their chat in{' '}
              <Link href="/community">Community</Link>, and their net income comes from their own Tax page.
            </span>
          </p>
        )}
        {family.partner && (
          <>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>
                <span>Spouse&apos;s net income</span>
                <span className={styles.boxTag}>Line 23600 of their return</span>
              </span>
              {linkedSpouseIncome !== null ? (
                <span className={own.linkedIncome}>
                  <span className="tabular-nums">{spouseHidden ? 'Hidden' : money(linkedSpouseIncome)}</span>
                  <span>
                    {spouseHidden
                      ? `${spouseName} keeps their figures private; their net income still counts here`
                      : `From ${spouseName}'s Tax page`}
                  </span>
                </span>
              ) : (
                <>
                  <MoneyInput value={spouseNetIncome} onChange={setSpouseNetIncome} />
                  {linked && (
                    <small className={styles.fieldHint}>
                      {spouseName} hasn&apos;t saved {taxYear} on their Tax page yet. Type it for now; it fills in once
                      they save.
                    </small>
                  )}
                </>
              )}
            </label>
            <div className={styles.field}>
              <span className={styles.fieldLabel}>
                <span id="ccb-recipient">Who gets the child benefit</span>
              </span>
              <span className={own.segment} role="group" aria-labelledby="ccb-recipient">
                {[
                  ['me', 'Me'],
                  ['spouse', 'My spouse'],
                ].map(([value, label]) => (
                  <button
                  key={value}
                  type="button"
                  aria-pressed={family.recipient === value}
                  disabled={Boolean(sharedFamily)}
                  onClick={() => set({ recipient: value })}
                >
                    {label}
                  </button>
                ))}
              </span>
              <small className={styles.fieldHint}>
                The CRA pays it to the parent mainly responsible for the children, usually the mother when she lives with
                them.
              </small>
            </div>
          </>
        )}
      </div>

      <table className={own.incomeTable} aria-label="Family income">
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">
              Total income<span>Line 15000</span>
            </th>
            <th scope="col">
              Net income<span>Line 23600</span>
            </th>
            <th scope="col">
              Refund<span>Estimate</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">You</th>
            <td>{money(grossIncome)}</td>
            <td>{money(netIncome)}</td>
            <td className={refund < 0 ? own.owing : undefined}>{signed(refund)}</td>
          </tr>
          {family.partner && (
            <tr>
              <th scope="row">{linked ? spouseName : 'Spouse'}</th>
              <td>{spouseHidden ? 'Hidden' : spouseGrossIncome !== null ? money(spouseGrossIncome) : '–'}</td>
              <td>{spouseHidden ? 'Hidden' : money(Number(spouseNetIncome) || 0)}</td>
              <td className={spouseRefund < 0 ? own.owing : undefined}>
                {spouseHidden ? 'Hidden' : spouseRefund !== null ? signed(spouseRefund) : '–'}
              </td>
            </tr>
          )}
          <tr className={own.incomeTotal}>
            <th scope="row">Family</th>
            <td>
              {!family.partner
                ? money(grossIncome)
                : spouseGrossIncome !== null
                  ? money(grossIncome + spouseGrossIncome)
                  : '–'}
            </td>
            <td>{spouseHidden ? 'Hidden' : money(familyNetIncome({ family, netIncome, spouseNetIncome }))}</td>
            <td>
              {!family.partner ? signed(refund) : spouseRefund !== null ? signed(refund + spouseRefund) : '–'}
            </td>
          </tr>
        </tbody>
      </table>

      {sharedFamily ? (
        <div className={styles.fieldGroup} role="group" aria-label="Children">
          <h4 className={styles.fieldGroupTitle}>Children under 18</h4>
          <p className={own.linkHint}>
            <HeartHandshake size={14} aria-hidden="true" />
            <span>
              From {spouseName}&apos;s Tax page ({sharedFamily.fromYear}). Changes made there show here once they save.
            </span>
          </p>
          {sharedFamily.children.map((child, i) => (
            <div key={child.id} className={own.sharedChild}>
              <span className={own.avatar} aria-hidden="true">
                {(child.name || String(i + 1)).slice(0, 1).toUpperCase()}
              </span>
              <span>
                <strong>{child.name || `Child ${i + 1}`}</strong>
                <span className={own.age}>{ageNote(child.birth, nextYear)}</span>
              </span>
            </div>
          ))}
          <button
            type="button"
            className={own.add}
            onClick={() =>
              setFamily((before) => ({
                ...before,
                partner: true,
                recipient: sharedFamily.recipient,
                children: sharedFamily.children.map((c) => ({ ...c })),
              }))
            }
          >
            Copy them here to change them
          </button>
        </div>
      ) : (
      <div className={styles.fieldGroup} role="group" aria-label="Children">
        <h4 className={styles.fieldGroupTitle}>Children under 18</h4>
        {family.children.length === 0 && (
          <p className={own.empty}>Add each child to see the Canada Child Benefit these returns set.</p>
        )}
        {family.children.length === 0 && earlierFamily && (
          <button
            type="button"
            className={own.copyEarlier}
            onClick={() =>
              setFamily((before) => ({
                ...before,
                partner: earlierFamily.family.partner,
                recipient: earlierFamily.family.recipient,
                children: earlierFamily.family.children.map((c) => ({ ...c })),
              }))
            }
          >
            Copy family from {earlierFamily.year}
            <span>
              {earlierFamily.family.children.map((c, i) => c.name || `Child ${i + 1}`).join(', ')}
            </span>
          </button>
        )}
        {family.children.map((child, i) => {
          const who = child.name || `Child ${i + 1}`;
          const age = ageNote(child.birth, nextYear);
          return (
            <div key={child.id} className={own.child}>
              <div className={own.childTop}>
                <span className={own.avatar} aria-hidden="true">
                  {(child.name || String(i + 1)).slice(0, 1).toUpperCase()}
                </span>
                <input
                  className={own.nameInput}
                  value={child.name}
                  maxLength={60}
                  placeholder={`Child ${i + 1} (name optional)`}
                  aria-label={`Child ${i + 1}: name`}
                  onChange={(e) => setChild(child.id, { name: e.target.value })}
                />
                <button type="button" className={own.remove} aria-label={`Remove ${who}`} onClick={() => removeChild(child.id)}>
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
              <label className={own.born}>
                <span>Born</span>
                <input
                  type="month"
                  aria-label={`${who}: month born`}
                  value={child.birth}
                  max={`${nextYear + 1}-12`}
                  onChange={(e) => setChild(child.id, { birth: e.target.value })}
                />
              </label>
              {age && <p className={own.age}>{age}</p>}
              <div className={own.pills}>
                <label className={own.pill}>
                  <input type="checkbox" checked={child.shared} onChange={(e) => setChild(child.id, { shared: e.target.checked })} />
                  <span title="The child lives with each parent at least 40% of the time">Shared custody</span>
                </label>
                <label className={own.pill}>
                  <input
                    type="checkbox"
                    checked={child.disability}
                    onChange={(e) => setChild(child.id, { disability: e.target.checked })}
                  />
                  <span>Disability tax credit</span>
                </label>
              </div>
              {(child.shared || child.disability) && (
                <p className={own.age}>
                  {child.shared && 'Shared custody: the child lives with each parent at least 40% of the time, so each gets half. '}
                  {child.disability && 'Disability tax credit: the CRA approved Form T2201 for this child, which adds the Child Disability Benefit.'}
                </p>
              )}
            </div>
          );
        })}
        <button type="button" className={own.add} onClick={addChild}>
          <Plus size={15} aria-hidden="true" /> Add a child
        </button>
      </div>
      )}

      {result && (
        <div className={own.card} role="region" aria-label="Estimated Canada Child Benefit">
          <h4 className={own.title}>
            <Baby size={14} aria-hidden="true" />
            Canada Child Benefit, {result.from} to {result.to}
          </h4>
          <p className={own.big}>
            <span className="tabular-nums">{money(result.firstMonth)}</span> a month
            <span className={own.sub}> · {money(result.total)} for the 12 months</span>
          </p>
          <p className={styles.sectionNote}>
            {spouseHidden
              ? `From your family net income (both your line 23600s), on the ${taxYear} returns.`
              : `From a family net income of ${money(result.afni)}${family.partner ? ' (both your line 23600s)' : ' (your line 23600)'}, on the ${taxYear} returns.`}
            {family.partner && ` Paid to ${family.recipient === 'spouse' ? 'your spouse' : 'you'}.`} Both of you have to
            file for it to be paid.
            {result.estimate &&
              ` The CRA publishes the amounts for July ${nextYear} in the fall; until then these use the latest ones.`}
          </p>
          <details className={own.details}>
            <summary>Each month</summary>
            <table className={own.table}>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col" className={own.num}>
                    CCB
                  </th>
                  {result.months.some((m) => m.cdb > 0) && (
                    <th scope="col" className={own.num}>
                      Disability benefit
                    </th>
                  )}
                  <th scope="col" className={own.num}>
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.months.map((m) => (
                  <tr key={m.month}>
                    <td>{m.label}</td>
                    <td className={own.num}>{money(m.ccb)}</td>
                    {result.months.some((x) => x.cdb > 0) && <td className={own.num}>{money(m.cdb)}</td>}
                    <td className={own.num}>{money(m.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <p className={own.fine}>
            An estimate. Provincial benefits paid in the same deposit (like the Ontario Child Benefit) aren&apos;t
            included, and a change during the year (a birth, a separation, a move) changes the amount. Your CRA notice
            is final.
          </p>
        </div>
      )}
    </>
  );
}

/** The link with a spouse's account, as this member sees it. */
function LinkState({ link, name, spouseLink }) {
  const manage = <Link href={`/community?chat=${link.spouseId}`}>Manage in Community</Link>;
  if (link.status === 'accepted') {
    return (
      <div className={own.linked}>
        <Check size={15} aria-hidden="true" />
        <span>
          <strong>Filing together with {name}.</strong> Each of your returns uses the other&apos;s numbers as saved on
          their Tax page. {manage}
        </span>
      </div>
    );
  }
  if (link.role === 'asked') {
    return (
      <p className={own.linkHint}>
        <HeartHandshake size={14} aria-hidden="true" />
        <span>
          Waiting for {name} to accept your ask to file together. {manage}
        </span>
      </p>
    );
  }
  return (
    <div className={own.linkAsk} role="alert">
      <span>
        <strong>{name} asked to file taxes together.</strong> Once you accept, each of your Tax pages reads the
        other&apos;s saved tax numbers. Either of you can unlink at any time.
      </span>
      <span className={own.linkAskActions}>
        <Button type="button" variant="primary" size="sm" disabled={spouseLink.busy} onClick={spouseLink.accept}>
          Accept
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={spouseLink.busy} onClick={spouseLink.end}>
          Decline
        </Button>
      </span>
      {spouseLink.error && <span className={own.linkError}>{spouseLink.error}</span>}
    </div>
  );
}
