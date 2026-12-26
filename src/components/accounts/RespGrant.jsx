'use client';

import { useEffect, useState } from 'react';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { MoneyInput } from '@/components/tax/MoneyInput';
import { Modal } from '@/components/common/Modal';
import {
  ACESG,
  CESG,
  CLB,
  GRANT_KINDS,
  expectedOtherGrants,
  grantKind,
  grantsByKindAndYear,
  grantsToCheck,
  respGrantForYear,
} from '@/lib/portfolio/respGrant';
import styles from './RespGrant.module.css';

/** The RESP account's beneficiary as saved ({ birthYear, priorGrants }), and how to change it. */
export function useRespBeneficiary(accountId) {
  const [beneficiary, setBeneficiary] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!accountId) return undefined;
    let live = true;
    (async () => {
      try {
        const res = await fetch('/api/resp-beneficiaries');
        const data = res.ok ? await res.json() : {};
        if (live) setBeneficiary(data.beneficiaries?.[accountId] || null);
      } catch {
        // Shown without one
      } finally {
        if (live) setLoaded(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [accountId]);

  const save = async (next) => {
    const before = beneficiary;
    setBeneficiary(next);
    setError('');
    try {
      const res = await fetch('/api/resp-beneficiaries', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId, beneficiary: next }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setBeneficiary(before);
      setError('Could not save. Try again.');
    }
  };

  return { beneficiary, loaded, error, save };
}

/**
 * The basic CESG for this year: what the child can still get, with unused grant room carried
 * forward from earlier years, worked out from the account's contributions and grants.
 */
const shortDate = (date) =>
  new Date(`${date}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });

/** Each government payment: what it is, the year it counts for, and whether it uses grant room. */
const monthDay = (date) =>
  new Date(`${date}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });

/**
 * The grant year by year, from birth (or 2007) to this year: the basic grant each year got, with
 * its payments, against the room built up; the additional CESG; and the Canada Learning Bond (by
 * the year it was paid). This year's row adds what may still come.
 */
function RoomByYear({ birthYear, year, byYear, grants, chosenKinds, pendingByYear, priorGrants, other, format }) {
  const first = Math.max(Number(birthYear), CESG.firstRoomYear);
  const last = Math.min(Number(year), Number(birthYear) + CESG.lastAge);
  if (!(last >= first)) return null;
  const clbByYear = {};
  for (const item of grants) {
    if (grantKind(item.description, chosenKinds[item.id]).kind !== 'CLB') continue;
    // By benefit year (July to June), shown in the year it starts: January 2026 is for 2025
    const [py, pm] = String(item.transactionDate).split('-').map(Number);
    const y = pm >= 7 ? py : py - 1;
    clbByYear[y] = (clbByYear[y] || 0) + (Number(item.amount) || 0);
  }
  const withExpected = (received, expected) =>
    expected > 0 ? `${format(received)} + ${format(expected)} expected` : format(received);
  const rows = [];
  for (let y = first; y <= last; y += 1) {
    const payments = [];
    for (const item of grants) {
      if (grantKind(item.description, chosenKinds[item.id]).kind !== 'CESG') continue;
      const parts = item.parts?.length ? item.parts : [{ year: item.year, amount: item.amount }];
      for (const part of parts) {
        if (Number(part.year) === y) payments.push({ date: item.transactionDate, amount: Number(part.amount) || 0 });
      }
    }
    payments.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const received = payments.reduce((sum, p) => sum + p.amount, 0);
    const pending = pendingByYear[y] || 0;
    const contributed = Number(byYear.find((row) => Number(row.year) === y)?.contributions) || 0;
    let detail;
    if (pending > 0) {
      detail = `${format(received)} received + ${format(pending)} on the way`;
    } else if (payments.length > 0) {
      detail = payments.map((p) => `${format(p.amount)} (${monthDay(p.date)})`).join(' + ');
    } else {
      detail = contributed > 0 ? `${format(contributed)} put in, no grant recorded` : 'No contributions';
    }
    const isThisYear = y === Number(year);
    rows.push({
      year: y,
      amount: received + pending,
      detail,
      additional: other.additional.byYear[y] || 0,
      additionalExpected: isThisYear ? other.additional.expected : 0,
      clb: clbByYear[y] || 0,
      clbExpected: isThisYear ? other.clb.expected : 0,
    });
  }
  const prior = Number(priorGrants) || 0;
  const used = rows.reduce((sum, row) => sum + row.amount, 0) + prior;
  const room = rows.length * CESG.yearlyRoom;
  const additionalTotal = rows.reduce((sum, row) => sum + row.additional, 0);
  const clbTotal = other.clb.total;
  const expectedNote = [
    other.additional.expected > 0 &&
      `additional CESG at the ${Math.round(other.additional.rate * 100)}% paid before, on the first ${format(ACESG.base)} put in this year`,
    other.clb.expected > 0 &&
      `the learning bond's ${format(CLB.yearly)} for July ${year} to June ${Number(year) + 1}, if family income still qualifies`,
  ].filter(Boolean);
  return (
    <div className={styles.listWrap}>
      <h5 className={styles.listTitle}>Grant by year</h5>
      <table className={styles.list} aria-label="Grant by year">
        <thead>
          <tr>
            <th scope="col">Year</th>
            <th scope="col" className={styles.num}>Basic grant</th>
            <th scope="col">Basic grant paid</th>
            <th scope="col" className={styles.num}>Additional CESG</th>
            <th scope="col" className={styles.num} title="By benefit year, July to June: January 2026 counts for 2025">
              Learning bond
            </th>
          </tr>
        </thead>
        <tbody>
          {prior > 0 && (
            <tr>
              <td>Before</td>
              <td className={`${styles.num} tabular-nums`}>{format(prior)}</td>
              <td>From before these records</td>
              <td className={styles.num}>—</td>
              <td className={styles.num}>—</td>
            </tr>
          )}
          {rows.map((row) => (
            <tr key={row.year}>
              <td className="tabular-nums">{row.year}</td>
              <td className={`${styles.num} tabular-nums`}>{format(row.amount)}</td>
              <td>{row.detail}</td>
              <td className={`${styles.num} tabular-nums`}>{withExpected(row.additional, row.additionalExpected)}</td>
              <td className={`${styles.num} tabular-nums`}>{withExpected(row.clb, row.clbExpected)}</td>
            </tr>
          ))}
          <tr className={styles.totalRow}>
            <th scope="row">Total</th>
            <td className={`${styles.num} tabular-nums`}>{format(used)}</td>
            <td>
              of {format(room)} room ({format(CESG.yearlyRoom)} a year since {first}) · {format(Math.max(0, room - used))}{' '}
              unused
            </td>
            <td className={`${styles.num} tabular-nums`}>{format(additionalTotal)}</td>
            <td className={`${styles.num} tabular-nums`}>
              {format(clbTotal)} of {format(CLB.lifetimeMax)}
            </td>
          </tr>
        </tbody>
      </table>
      {expectedNote.length > 0 && (
        <p className={styles.small}>
          Expected: {expectedNote.join('; ')}. Both depend on family income, which isn&apos;t known here, so they go by
          what was paid before. The learning bond isn&apos;t tied to contributions: it is paid for each benefit year
          (July to June) and shown in the year that starts it.
        </p>
      )}
    </div>
  );
}

function GrantList({ grants, chosenKinds, toCheck, onChoose, expected, expectedYear, format }) {
  const rows = [...grants].sort((a, b) => String(b.transactionDate).localeCompare(String(a.transactionDate)));
  if (rows.length === 0 && !(expected > 0)) return null;
  const assumedCount = rows.filter((item) => toCheck.has(item.id)).length;
  const forText = (item, kind) => {
    if (!kind.tiedToContributions) return 'Not tied to contributions';
    const parts = item.parts?.length ? item.parts : [{ year: item.year, amount: item.amount }];
    return parts.length > 1
      ? `Paid on ${parts.map((part) => `${format(part.amount)} of ${part.year}`).join(', ')} contributions`
      : `Paid on ${parts[0].year} contributions`;
  };
  const roomText = (usesRoom) => (usesRoom === true ? 'Yes' : usesRoom === false ? 'No' : '—');
  return (
    <div className={styles.listWrap}>
      <h5 className={styles.listTitle}>Grants received</h5>
      {assumedCount > 0 && (
        <p className={styles.warn} role="status">
          {assumedCount === 1 ? '1 payment doesn\'t' : `${assumedCount} payments don't`} say what{' '}
          {assumedCount === 1 ? 'it is' : 'they are'} and {assumedCount === 1 ? 'is' : 'are'} more than the basic
          grant can be (20% of the year&apos;s contributions). {assumedCount === 1 ? 'It is' : 'They are'} counted as the
          basic grant for now: check the ones marked below and change any that is the additional CESG or a Canada
          Learning Bond.
        </p>
      )}
      <table className={styles.list} aria-label="Grants received">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col" className={styles.num}>Amount</th>
            <th scope="col">What it is</th>
            <th scope="col">Counts for</th>
            <th scope="col">Uses grant room</th>
          </tr>
        </thead>
        <tbody>
          {expected > 0 && (
            <tr className={styles.pendingRow}>
              <td>On the way</td>
              <td className={`${styles.num} tabular-nums`}>{format(expected)}</td>
              <td>Basic grant</td>
              <td>Paid on {expectedYear} contributions</td>
              <td>Yes</td>
            </tr>
          )}
          {rows.map((item) => {
            const kind = grantKind(item.description, chosenKinds[item.id]);
            const check = toCheck.has(item.id);
            const choices = ['CESG', 'A-CESG', 'CLB', ...(kind.kind === 'Provincial' ? ['Provincial'] : [])];
            return (
              <tr key={item.id} className={check ? styles.assumedRow : undefined}>
                <td className="tabular-nums">{shortDate(item.transactionDate)}</td>
                <td className={`${styles.num} tabular-nums`}>{format(item.amount)}</td>
                <td title={item.description ? `Described as: ${item.description}` : undefined}>
                  <span className={styles.kindCell}>
                    <select
                      className={styles.kindSelect}
                      value={kind.kind}
                      aria-label={`What the ${format(item.amount)} on ${shortDate(item.transactionDate)} is`}
                      onChange={(event) => onChoose(item.id, event.target.value)}
                    >
                      {choices.map((key) => (
                        <option key={key} value={key}>
                          {GRANT_KINDS[key].label}
                        </option>
                      ))}
                    </select>
                    {check && <span className={styles.checkTag}>Check</span>}
                  </span>
                </td>
                <td>{forText(item, kind)}</td>
                <td>{roomText(kind.usesRoom)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The grant for the year at a glance. The details (each payment, the room left for later years,
 * grants from before these records) open in a window: `detailsOpen` / `onDetailsChange`.
 */
export function RespGrant({
  year,
  byYear,
  grants = [],
  format,
  beneficiaryState,
  detailsOpen = false,
  onDetailsChange = () => {},
  today = new Date(),
}) {
  const { beneficiary, loaded, error, save } = beneficiaryState;
  const [prior, setPrior] = useState(null);
  const thisYear = Number(year);
  // A child up to 17 this year can still get the grant; older ones are listed for the record.
  const years = Array.from({ length: 22 }, (_, i) => thisYear - i);
  const options = [
    { value: '', label: 'Choose' },
    ...years.map((y) => ({ value: String(y), label: String(y) })),
  ];
  const chosenKinds = beneficiary?.grantKinds || {};
  // Without the payments themselves, the room is estimated from the yearly totals
  const kindsByYear = grants.length ? grantsByKindAndYear(grants, chosenKinds) : null;
  const forYear = (y) => respGrantForYear({ ...beneficiary, year: y, byYear, kindsByYear });
  const grant = beneficiary ? forYear(thisYear) : null;
  const chooseKind = (id, kind) => {
    const detected = grantKind(grants.find((item) => item.id === id)?.description);
    const next = { ...chosenKinds };
    // Back to what the description says: nothing to keep
    if (kind === detected.kind && !detected.assumed) delete next[id];
    else next[id] = kind;
    save({ ...beneficiary, grantKinds: next });
  };
  // Still to come: earned on contributions but not paid yet, this year's and, early in the year,
  // last year's (a December contribution's grant often arrives in January or February).
  const earlyInYear = today.getFullYear() === thisYear && today.getMonth() < 3;
  const lastYearGrant =
    beneficiary && earlyInYear ? forYear(thisYear - 1) : null;
  const expected = (grant?.pending || 0) + (lastYearGrant && !lastYearGrant.ended ? lastYearGrant.pending : 0);
  const share = (value) => (grant?.available > 0 ? Math.min(100, (value / grant.available) * 100) : 0);
  const priorShown = prior ?? String(beneficiary?.priorGrants ?? '');

  const toCheck = grantsToCheck(grants, chosenKinds, byYear);
  const checkCount = grants.filter((item) => toCheck.has(item.id)).length;
  const openDetails = () => onDetailsChange(true);

  const details = grant && !grant.ended && (
    <div className={styles.details}>
      <p className={styles.note}>
        {format(grant.received)} received · {expected > 0 ? `${format(expected)} on the way · ` : ''}
        {format(grant.left)} still to get of {format(grant.available)} for {thisYear}.
      </p>
      {expected > 0 && (
        <p className={styles.small}>
          On the way: 20% of contributions not paid on yet
          {lastYearGrant?.pending > 0 ? ` (${format(lastYearGrant.pending)} of it for ${thisYear - 1})` : ''}. The grant
          usually arrives a few weeks after a contribution.
        </p>
      )}
      <p className={styles.small}>
        Unused grant left for later years: {format(grant.roomAfter)} · Lifetime grant left: {format(grant.lifetimeLeft)}
        {grant.otherGrants > 0 &&
          ` · ${format(grant.otherGrants)} of the grants received is the Canada Learning Bond or the additional CESG, which don't use grant room.`}
      </p>
      {grant.overYears.map((over) => {
        const name = over.kind === 'CESG' ? 'basic grant' : 'additional CESG';
        const rule =
          over.kind === 'CESG'
            ? `20% of the ${format(over.contributions)} put in for ${over.year} (never more than ${format(CESG.yearlyMax)} a year, even with unused room)`
            : `20% of the first $500.00 put in for ${over.year}`;
        const others =
          over.kind === 'CESG' ? 'the additional CESG or a Canada Learning Bond' : 'the basic grant or a Canada Learning Bond';
        return (
          <p key={`${over.year}-${over.kind}`} className={styles.warn} role="alert">
            {over.contributions > 0
              ? `The ${name} for ${over.year} comes to ${format(over.amount)}, but it can be at most ${format(over.max)}: ${rule}. The other ${format(over.amount - over.max)} is likely ${others}: change those payments in the list below.`
              : `${format(over.amount)} is counted as the ${name} for ${over.year}, but no contributions are recorded for ${over.year}, so there can be none. It is likely ${others}: change those payments in the list below.`}
          </p>
        );
      })}
      <RoomByYear
        birthYear={beneficiary?.birthYear}
        year={thisYear}
        byYear={byYear}
        grants={grants}
        chosenKinds={chosenKinds}
        pendingByYear={{
          [thisYear]: grant.pending,
          ...(lastYearGrant && !lastYearGrant.ended ? { [thisYear - 1]: lastYearGrant.pending } : {}),
        }}
        priorGrants={beneficiary?.priorGrants}
        other={expectedOtherGrants({ birthYear: beneficiary?.birthYear, year: thisYear, byYear, grants, chosenKinds, today })}
        format={format}
      />
      <GrantList
        grants={grants}
        chosenKinds={chosenKinds}
        toCheck={toCheck}
        onChoose={chooseKind}
        expected={expected}
        expectedYear={thisYear}
        format={format}
      />
      <details className={styles.more}>
        <summary>Grant from before these records?</summary>
        <label className={styles.prior}>
          <span>Basic CESG received with another provider, or before the history here starts</span>
          <MoneyInput value={priorShown} onChange={(value) => setPrior(value)} />
          {priorShown !== String(beneficiary?.priorGrants ?? '') && (
            <button
              type="button"
              className={styles.saveLink}
              onClick={() => {
                save({ ...beneficiary, priorGrants: Number(priorShown) || 0 });
                setPrior(null);
              }}
            >
              Save
            </button>
          )}
        </label>
      </details>
      <p className={styles.small}>
        Worked out from the contributions and grants recorded here. Each grant counts for the year of the contributions
        it was paid on.
      </p>
    </div>
  );

  if (!loaded) return null;
  return (
    <section className={styles.grant} aria-label={`Canada Education Savings Grant for ${thisYear}`}>
      <div className={styles.head}>
        <h4 className={styles.title}>Grant for {thisYear}</h4>
        <FilterPillDropdown
          prefix="Child born"
          ariaLabel="Child's year of birth"
          value={beneficiary ? String(beneficiary.birthYear) : ''}
          options={options}
          onChange={(value) => save(value ? { ...beneficiary, birthYear: Number(value) } : null)}
          compact
        />
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {!grant ? (
        <p className={styles.note}>
          Choose the child&apos;s year of birth to see the grant left for {thisYear}, with the unused grant from earlier
          years.
        </p>
      ) : grant.ended ? (
        <p className={styles.note}>
          No more grant: it is paid until the end of the year the child turns {CESG.lastAge} ({grant.lastYear}).
        </p>
      ) : (
        <>
          <p className={styles.summary}>
            <span>
              <strong className="tabular-nums">{format(grant.received)}</strong> received
            </span>
            {expected > 0 && (
              <span>
                <strong className="tabular-nums">{format(expected)}</strong> on the way
              </span>
            )}
            <span>
              <strong className={`${styles.good} tabular-nums`}>{format(grant.left)}</strong> still to get
            </span>
            <span className={styles.ofTotal}>of {format(grant.available)} this year</span>
          </p>
          <div
            className={styles.bar}
            role="img"
            aria-label={`${format(grant.received)} received, ${format(grant.pending)} on the way, ${format(grant.left)} still to get, of ${format(grant.available)}`}
          >
            <span className={styles.barReceived} style={{ width: `${share(grant.received)}%` }} />
            <span className={styles.barPending} style={{ width: `${share(grant.pending)}%` }} />
          </div>
          <p className={styles.note} role="status">
            {grant.left > 0
              ? `Put in ${format(grant.contributionLeft)} more by December 31 to get the ${format(grant.left)} left. `
              : `You have all of this year's grant. `}
            This year&apos;s limit is {format(grant.available)}:{' '}
            {grant.available > CESG.yearlyRoom
              ? `${format(CESG.yearlyRoom)} for ${thisYear} plus ${format(grant.available - CESG.yearlyRoom)} of grant you didn't use in earlier years.`
              : `${format(grant.available)} for ${thisYear}, with no unused grant from earlier years.`}
          </p>
          {(checkCount > 0 || grant.overYears.length > 0) && (
            <p className={styles.warn}>
              {checkCount > 0
                ? `${checkCount === 1 ? '1 grant payment needs' : `${checkCount} grant payments need`} checking.`
                : 'A year has more grant than its contributions allow.'}{' '}
              <button type="button" className={styles.saveLink} onClick={openDetails}>
                Review
              </button>
            </p>
          )}
          {grant.lateYearsAtRisk && (
            <p className={styles.warn} role="alert">
              The child turns {grant.age} this year. At 16 and 17 the grant is paid only if $2,000 was put in by the end of
              the year they turned 15, or at least $100 a year in any 4 years before then. Check with your RESP provider.
            </p>
          )}
          <button type="button" className={styles.detailsLink} onClick={openDetails}>
            See each grant and the room left
          </button>
        </>
      )}
      <Modal open={detailsOpen} onClose={() => onDetailsChange(false)} title={`RESP grant details · ${thisYear}`} wide>
        {details || (
          <p className={styles.note}>
            {grant?.ended
              ? `No more grant: it is paid until the end of the year the child turns ${CESG.lastAge} (${grant.lastYear}).`
              : "Choose the child's year of birth on the page to see the grant details."}
          </p>
        )}
      </Modal>
    </section>
  );
}
