'use client';

import { useState } from 'react';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { formatCurrency } from '@/utils/format';
import styles from './TaxCalculatorClient.module.css';

/** Lists what an earlier year has; only the ticked ones are copied, the rest stay as they are. */
export function CarryOverModal({ open, fromYear, toYear, items, alreadyIn = [], onCopy, onClose }) {
  // Items with the same amounts in this year already are shown, but not copied again
  const [picked, setPicked] = useState(
    () =>
      new Set(
        items.filter((item) => !alreadyIn.includes(item.id) && !item.offOnStart).map((item) => item.id)
      )
  );
  const toggle = (id) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Modal open={open} onClose={onClose} title={`Copy from ${fromYear}`}>
      <p className={styles.carryIntro}>
        Tick what to copy into {toYear}. Everything else stays as it is.
      </p>
      <ul className={styles.carryList}>
        {items.map((item) => {
          const done = alreadyIn.includes(item.id);
          return (
          <li key={item.id}>
            <label className={`${styles.carryRow} ${done ? styles.carryRowDone : ''}`}>
              <input
                type="checkbox"
                checked={picked.has(item.id)}
                disabled={done}
                onChange={() => toggle(item.id)}
              />
              <span className={styles.carryLabel}>
                {item.label}
                {(done || item.detail) && (
                  <span className={styles.boxTag}>
                    {done ? `Already in ${toYear}` : item.detail}
                  </span>
                )}
              </span>
              <span className="tabular-nums">{formatCurrency(item.amount, 'CAD')}</span>
            </label>
          </li>
          );
        })}
      </ul>
      <div className={styles.carryActions}>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={picked.size === 0}
          onClick={() => onCopy(items.filter((item) => picked.has(item.id)))}
        >
          {picked.size === 0 ? 'Copy' : `Copy ${picked.size}`}
        </Button>
      </div>
    </Modal>
  );
}
