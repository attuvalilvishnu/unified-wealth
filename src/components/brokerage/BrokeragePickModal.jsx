'use client';

import { useState } from 'react';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import styles from './BrokeragePickModal.module.css';

/**
 * Picks brokerages from a list: several with checkboxes, or one. Used to ask for brokerages, to
 * take requests back, and to pick which approved one to connect.
 * @param {{ id: string, name: string, note?: string, disabled?: boolean }[]} props.choices
 */
export function BrokeragePickModal({
  title,
  intro,
  choices,
  multiple = true,
  initial = [],
  confirmLabel,
  busy = false,
  error = '',
  onConfirm,
  onClose,
}) {
  const [picked, setPicked] = useState(initial);
  const toggle = (id) =>
    setPicked((all) => (multiple ? (all.includes(id) ? all.filter((item) => item !== id) : [...all, id]) : [id]));

  return (
    <Modal open onClose={onClose} title={title}>
      {intro && <p className={styles.intro}>{intro}</p>}
      <fieldset className={styles.choices}>
        <legend className={styles.legend}>{title}</legend>
        {choices.map((choice) => (
          <label
            key={choice.id}
            className={`${styles.choice} ${picked.includes(choice.id) ? styles.picked : ''} ${
              choice.disabled ? styles.off : ''
            }`}
          >
            <input
              type={multiple ? 'checkbox' : 'radio'}
              name="brokerage"
              value={choice.id}
              checked={picked.includes(choice.id)}
              disabled={choice.disabled}
              onChange={() => toggle(choice.id)}
            />
            <span className={styles.choiceText}>
              {choice.name}
              {choice.note && <small>{choice.note}</small>}
            </span>
          </label>
        ))}
      </fieldset>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.actions}>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="primary" onClick={() => onConfirm(picked)} disabled={busy || picked.length === 0}>
          {confirmLabel(picked.length, busy)}
        </Button>
      </div>
    </Modal>
  );
}
