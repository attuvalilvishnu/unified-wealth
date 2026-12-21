'use client';

import { useState } from 'react';
import { Eye, EyeOff, GripVertical, LayoutDashboard, Save } from 'lucide-react';
import { Modal, ModalHeaderButton } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useDragOrder } from '@/lib/hooks/useDragOrder';
import { DASHBOARD_SECTIONS, DEFAULT_LAYOUT } from '@/lib/portfolio/dashboardLayout';
import { LayoutSwitch } from './LayoutSwitch';
import styles from './CustomizeDashboard.module.css';

const LABELS = Object.fromEntries(DASHBOARD_SECTIONS.map(({ id, label }) => [id, label]));

function LayoutForm({ onSaved }) {
  const { dashboardLayout, setDashboardLayout } = usePreferences();
  const [order, setOrder] = useState(dashboardLayout.order);
  const [hidden, setHidden] = useState(dashboardLayout.hidden);
  const isOff = !dashboardLayout.isMine;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const { draggedIndex, rowProps, handleProps } = useDragOrder(order, setOrder);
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
      <ModalHeaderButton label="Save layout" disabled={busy || isOff} onClick={save}>
        <Save size={16} aria-hidden="true" />
      </ModalHeaderButton>
      <p className={styles.note}>
        {isOff
          ? 'This is the default order. Pick My layout to move or hide sections; yours is kept.'
          : 'Drag sections to move them, or hide them. Your net worth and chart stay at the top.'}
      </p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <ol className={`${styles.list} ${isOff ? styles.readOnly : ''} ${
          draggedIndex === null ? '' : styles.dragging
        }`}>
        {(isOff ? DEFAULT_LAYOUT.order : order).map((id, index) => {
          const isHidden = !isOff && hidden.includes(id);
          return (
            <li
              key={id}
              className={`${styles.row} ${isHidden ? styles.hidden : ''} ${
                draggedIndex === index ? styles.dragged : ''
              }`}
              {...(isOff ? {} : rowProps(index))}
            >
              <span className={styles.label}>{LABELS[id]}</span>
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
              <button
                type="button"
                className={`${styles.button} ${styles.grip}`}
                aria-label={`Move ${LABELS[id]}, ${index + 1} of ${order.length}`}
                title="Drag, or use the arrow keys"
                {...handleProps(index)}
              >
                <GripVertical size={18} aria-hidden="true" />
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
  const { dashboardLayout } = usePreferences();
  const name = dashboardLayout.isMine ? 'My layout' : 'Default';
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button
        type="button"
        className={`${styles.button} ${styles.open}`}
        aria-label={`Dashboard layout: ${name}. Customize`}
        title="Customize dashboard"
        onClick={() => setOpen(true)}
      >
        <LayoutDashboard size={14} aria-hidden="true" />
        {name}
      </button>
      <Modal open={open} onClose={close} title="Dashboard layout">
        <LayoutSwitch />
        <LayoutForm onSaved={close} />
      </Modal>
    </>
  );
}
