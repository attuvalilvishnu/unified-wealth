'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Modal } from '@/components/common/Modal';
import { copyText, filingGroups } from '@/lib/tax/filingLines';
import { formatCurrency } from '@/utils/format';
import styles from './FilingHelperModal.module.css';

/** One number, where it goes, and a button that copies it. */
function Row({ row, copied, onCopy }) {
  return (
    <li className={styles.row}>
      <span className={styles.where}>{row.where}</span>
      <span className={styles.label}>
        {row.label}
        {row.note && <small>{row.note}</small>}
      </span>
      <span className={`${styles.amount} tabular-nums`}>{formatCurrency(Number(row.amount) || 0, 'CAD')}</span>
      {onCopy && (
        <button
          type="button"
          className={styles.copy}
          aria-label={`Copy ${row.label}`}
          title={copied ? 'Copied' : 'Copy'}
          onClick={() => onCopy(row)}
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        </button>
      )}
    </li>
  );
}

/**
 * The year's numbers to type into NETFILE-certified software, each with a copy button. The app
 * does not file; this only makes copying the numbers across easier.
 */
export function FilingHelperModal({ taxYear, values, result, onClose }) {
  const { groups, check } = filingGroups(values, result);
  const [copiedId, setCopiedId] = useState(null);
  const [failed, setFailed] = useState(false);
  const copy = async (row) => {
    try {
      await navigator.clipboard.writeText(copyText(row.amount));
      setFailed(false);
      setCopiedId(row.id);
    } catch {
      setFailed(true);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Copy to your filing software · ${taxYear}`}>
      <p className={styles.intro}>
        UnifiedWealth can’t file with CRA. File with NETFILE-certified software, and use these to fill it in. Each
        copy button copies only the number.
      </p>
      {failed && (
        <p className={styles.error} role="alert">
          Could not copy. Select the number and copy it yourself.
        </p>
      )}
      {groups.length === 0 ? (
        <p className={styles.empty}>
          Nothing entered for {taxYear} yet. Add your T4 amounts with Edit numbers, and they show here by box and
          line.
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.id} className={styles.group} aria-label={group.title}>
            <h4>{group.title}</h4>
            {group.note && <p className={styles.note}>{group.note}</p>}
            <ul className={styles.list}>
              {group.rows.map((row) => (
                <Row key={row.id} row={row} copied={copiedId === row.id} onCopy={copy} />
              ))}
            </ul>
          </section>
        ))
      )}
      {groups.length > 0 && (
        <section className={styles.group} aria-label="To check at the end">
          <h4>To check at the end</h4>
          <p className={styles.note}>
            Once everything is in, the software should come close to these. If it is far off, something is missing on
            one side.
          </p>
          <ul className={styles.list}>
            {check.map((row) => (
              <Row key={row.id} row={row} />
            ))}
          </ul>
        </section>
      )}
    </Modal>
  );
}
