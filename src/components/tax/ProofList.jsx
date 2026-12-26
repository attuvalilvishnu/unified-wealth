'use client';

import { FileCheck2, Trash2, Upload } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { hasAmount, PROOF_KINDS } from '@/lib/tax/proofs';
import { BlankFormButton } from './BlankFormButton';
import { MoneyInput } from './MoneyInput';
import styles from './ProofList.module.css';

// Documents that are a CRA form someone fills in: a blank one from canada.ca beside "Add"
const FORM_OF_KIND = { t2200: 'T2200', dtcApproval: 'T2201', dtcDependant: 'T2201' };
// The CRA form a claim itself is worked out on, for a paper return
const FORM_OF_CLAIM = { childCare: 'T778', moving: 'T1-M' };

/**
 * The documents behind a claim: what it needs (required or not), each document added with what
 * was read from it and whether it counts, and what is held back. Documents are read on this
 * device; only what was read is kept.
 * @param {object} p
 * @param {'childCare'|'tuition'} p.claim
 * @param {object[]} p.docs the claim's documents, checked (see provenClaims)
 * @param {string[]} p.held why some of the claim doesn't count
 * @param {string} p.busy the kind being read, if any
 * @param {(kind: string, file: File) => void} p.onAdd
 * @param {(id: string, value: string) => void} p.onAmount
 * @param {(id: string) => void} p.onRemove
 * @param {number} [p.taxYear] the year, for the blank CRA forms offered
 */
export function ProofList({ claim, docs, held = [], busy = '', error = '', onAdd, onAmount, onRemove, label = '', notes = {}, amounts = true, either = false, badges = {}, taxYear = null }) {
  const kinds = PROOF_KINDS[claim].map(([kind, name, required, about]) => [kind, name, required, notes[kind] || about]);
  const nameOf = (kind) => kinds.find(([k]) => k === kind)?.[1] || kind;
  return (
    <div className={styles.proofs} aria-label={label || (claim === 'childCare' ? 'Child care documents' : 'Tuition transfer documents')} role="group">
      {taxYear && FORM_OF_CLAIM[claim] && (
        <div className={styles.kind}>
          <span className={styles.kindText}>
            <span className={styles.kindName}>Form {FORM_OF_CLAIM[claim]}</span>
            <small>CRA’s form for this claim: fill it in from the receipts, and attach it to a paper return.</small>
          </span>
          <BlankFormButton form={FORM_OF_CLAIM[claim]} taxYear={taxYear} />
        </div>
      )}
      <ul className={styles.kinds}>
        {kinds.map(([kind, name, required, about]) => (
          <li key={kind} className={styles.kind}>
            <span className={styles.kindText}>
              <span className={styles.kindName}>
                {name}{' '}
                <Badge tone={badges[kind] ? 'neutral' : required || either ? 'amber' : 'neutral'}>
                  {badges[kind] || (either ? 'Either one' : required ? 'Required' : 'Optional')}
                </Badge>
              </span>
              <small>{about}</small>
            </span>
            <span className={styles.actions}>
              {taxYear && FORM_OF_KIND[kind] && <BlankFormButton form={FORM_OF_KIND[kind]} taxYear={taxYear} />}
              <label className={styles.add} aria-disabled={Boolean(busy)}>
                <Upload size={13} aria-hidden="true" />
                {busy === kind ? 'Reading…' : 'Add'}
                <input
                  type="file"
                  accept=".pdf,.txt,image/*"
                  aria-label={`Add ${name.toLowerCase()}`}
                  disabled={Boolean(busy)}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) onAdd(kind, file);
                  }}
                />
              </label>
            </span>
          </li>
        ))}
      </ul>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {docs.length > 0 && (
        <ul className={styles.docs}>
          {docs.map((doc) => {
            const problems = doc.problems.filter((p) => amounts || p.code !== 'amount');
            const blocked = problems.some((p) => p.level === 'block');
            const counting = doc.kind !== 'payment';
            // A document with no amount (an enrolment letter) counts once nothing blocks it
            return (
              <li key={doc.id} className={styles.doc}>
                <div className={styles.docHead}>
                  <FileCheck2 size={14} aria-hidden="true" />
                  <span className={styles.docName}>
                    {nameOf(doc.kind)}
                    <small>{doc.fileName}</small>
                  </span>
                  <Badge tone={blocked ? 'red' : problems.length ? 'amber' : 'emerald'}>
                    {blocked ? 'Doesn’t count' : !counting ? 'Kept' : problems.length ? 'Counts · check' : 'Counts'}
                  </Badge>
                  <button type="button" className={styles.remove} aria-label={`Remove ${doc.fileName}`} onClick={() => onRemove(doc.id)}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
                <div className={styles.docBody}>
                  {amounts && hasAmount(doc.kind) && (
                    <label className={styles.amount}>
                      <span>
                        {doc.kind === 't2202'
                          ? 'Federal amount designated to you'
                          : doc.kind === 'ownT2202'
                            ? 'Eligible tuition (box 26)'
                            : doc.kind === 'loanStatement'
                              ? 'Interest paid'
                              : doc.kind === 'donationReceipt'
                                ? 'Eligible amount of the gift'
                                : 'Amount on it'}
                      </span>
                      <MoneyInput value={doc.amount} onChange={(value) => onAmount(doc.id, value)} error={blocked && !(Number(doc.amount) > 0)} />
                    </label>
                  )}
                  <small className={styles.read}>
                    {[
                      doc.read?.provider && `Provider: ${doc.read.provider}`,
                      doc.read?.providerNumber && `${doc.read.providerNumber.kind} ending ${doc.read.providerNumber.last}`,
                      doc.read?.institution && `Institution: ${doc.read.institution}`,
                      doc.read?.employer && `Employer: ${doc.read.employer}`,
                      doc.read?.totalTuition > 0 && `Eligible tuition (box 26): $${Number(doc.read.totalTuition).toLocaleString('en-CA')}`,
                      Number.isInteger(doc.read?.fullTimeMonths) && `Full-time months (box 25): ${doc.read.fullTimeMonths}`,
                      Number.isInteger(doc.read?.partTimeMonths) && `Part-time months (box 24): ${doc.read.partTimeMonths}`,
                      doc.read?.start && doc.read?.end && `Studied ${doc.read.start} to ${doc.read.end}`,
                      doc.read?.status && (doc.read.status === 'full' ? 'Full time' : 'Part time'),
                      doc.read?.years?.length && `Year: ${doc.read.years.join(', ')}`,
                      amounts && hasAmount(doc.kind) && (doc.typed ? 'Amount typed by you' : 'Amount read from the document'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </div>
                {problems.length > 0 && (
                  <ul className={styles.problems}>
                    {problems.map((p) => (
                      <li key={p.text} className={p.level === 'block' ? styles.block : styles.warn}>
                        {p.text}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {held.length > 0 && (
        <ul className={styles.held} role="status">
          {held.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}
      <p className={styles.privacy}>Read on this device: the file isn’t uploaded or kept. Keep the original in case CRA asks.</p>
    </div>
  );
}
