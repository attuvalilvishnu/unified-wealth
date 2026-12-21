'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, LayoutDashboard, RotateCcw, Save } from 'lucide-react';
import { Modal, ModalHeaderButton } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { DASHBOARD_SECTIONS, DEFAULT_LAYOUT } from '@/lib/portfolio/dashboardLayout';
import styles from './CustomizeDashboard.module.css';

const LABELS = Object.fromEntries(DASHBOARD_SECTIONS.map(({ id, label }) => [id, label]));

function LayoutForm({ onSaved }) {
  const { dashboardLayout, setDashboardLayout } = usePreferences();
  const [order, setOrder] = useState(dashboardLayout.order);
  const [hidden, setHidden] = useState(dashboardLayout.hidden);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const move = (index, by) =>
    setOrder((all) => {
      const next = [...all];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });
  const toggle = (id) =>
    setHidden((all) => (all.includes(id) ? all.filter((item) => item !== id) : [...all, id]));

  const save = async () => {
    setError('');
    setBusy(true);
    try {
      await setDashboardLayout({ isMine: true, order, hidden });
      onSaved();
    } catch (err) {
      setError(err?.message || 'Could not save your layout.');
      setBusy(false);
    }
  };

  return (
    <>
      <ModalHeaderButton
        label="Back to default order"
        disabled={busy}
        onClick={() => {
          setOrder(DEFAULT_LAYOUT.order);
          setHidden(DEFAULT_LAYOUT.hidden);
        }}
      >
        <RotateCcw size={16} aria-hidden="true" />
      </ModalHeaderButton>
      <ModalHeaderButton label="Save layout" disabled={busy} onClick={save}>
        <Save size={16} aria-hidden="true" />
      </ModalHeaderButton>
      <p className={styles.note}>
        Move sections up or down, or hide them. Your net worth and chart always stay at the top.
      </p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <ol className={styles.list}>
        {order.map((id, index) => {
          const isHidden = hidden.includes(id);
          return (
            <li key={id} className={`${styles.row} ${isHidden ? styles.hidden : ''}`}>
              <span className={styles.label}>{LABELS[id]}</span>
              <button
                type="button"
                className={styles.button}
                aria-label={`Move ${LABELS[id]} up`}
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                <ArrowUp size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={styles.button}
                aria-label={`Move ${LABELS[id]} down`}
                disabled={index === order.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDown size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={styles.button}
                aria-label={`Show ${LABELS[id]}`}
                aria-pressed={!isHidden}
                title={isHidden ? 'Show' : 'Hide'}
                onClick={() => toggle(id)}
              >
                {isHidden ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
              </button>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** The button on the Dashboard to move and hide its sections. */
export function CustomizeDashboard() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button
        type="button"
        className={styles.button}
        aria-label="Customize dashboard"
        title="Customize dashboard"
        onClick={() => setOpen(true)}
      >
        <LayoutDashboard size={16} aria-hidden="true" />
      </button>
      <Modal open={open} onClose={close} title="Dashboard layout">
        <LayoutForm onSaved={close} />
      </Modal>
    </>
  );
}
