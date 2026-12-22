'use client';

import { useState } from 'react';
import { ChevronDown, Eye, EyeOff, GripVertical, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import { Modal, ModalHeaderButton } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useDragOrder } from '@/lib/hooks/useDragOrder';
import {
  CARD_SIZES,
  DASHBOARD_SECTIONS,
  DEFAULT_LAYOUT,
  optionsOf,
  sizeOf,
} from '@/lib/portfolio/dashboardLayout';
import { CardSettings } from './CardSettings';
import { LayoutSwitch } from './LayoutSwitch';
import styles from './CustomizeDashboard.module.css';

const LABELS = Object.fromEntries(DASHBOARD_SECTIONS.map(({ id, label }) => [id, label]));
const SIZE_LABELS = Object.fromEntries(CARD_SIZES.map(({ id, label }) => [id, label]));

function LayoutForm({ onSaved }) {
  const { dashboardLayout, setDashboardLayout } = usePreferences();
  const [order, setOrder] = useState(dashboardLayout.order);
  const [hidden, setHidden] = useState(dashboardLayout.hidden);
  const [sizes, setSizes] = useState(dashboardLayout.sizes);
  const [options, setOptions] = useState(dashboardLayout.options);
  const [openId, setOpenId] = useState(null);
  const isOff = !dashboardLayout.isMine;
  // What the window shows: the default while it is used, else the changes not saved yet.
  const draft = isOff ? DEFAULT_LAYOUT : { isMine: true, sizes, options };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const { draggedIndex, rowProps, handleProps } = useDragOrder(order, setOrder);
  const toggle = (id) =>
    setHidden((all) => (all.includes(id) ? all.filter((item) => item !== id) : [...all, id]));

  // Back to the default order, widths and settings; kept only once saved.
  const isDefault =
    order.join() === DEFAULT_LAYOUT.order.join() &&
    hidden.length === 0 &&
    Object.keys(sizes).length === 0 &&
    Object.keys(options).length === 0;
  const reset = () => {
    setOrder(DEFAULT_LAYOUT.order);
    setHidden([]);
    setSizes({});
    setOptions({});
    setOpenId(null);
  };

  const save = async () => {
    setError('');
    setBusy(true);
    try {
      await setDashboardLayout({ isMine: true, order, hidden, sizes, options });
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
          : 'Drag sections to move them, hide them, or open one to set its width and what it shows. Cards that fit side by side share a row. On a phone each takes the whole width.'}
      </p>
      {!isOff && (
        <button type="button" className={styles.reset} disabled={isDefault} onClick={reset}>
          <RotateCcw size={14} aria-hidden="true" />
          Reset to default
        </button>
      )}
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
              <span className={styles.label}>
                {LABELS[id]}
                <span className={styles.size}>{SIZE_LABELS[sizeOf(draft, id)]}</span>
              </span>
              <button
                type="button"
                className={`${styles.button} ${openId === id ? styles.openRow : ''}`}
                aria-label={`Settings for ${LABELS[id]}`}
                aria-expanded={openId === id}
                title="Size and settings"
                onClick={() => setOpenId(openId === id ? null : id)}
              >
                <ChevronDown size={16} aria-hidden="true" />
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
              <button
                type="button"
                className={`${styles.button} ${styles.grip}`}
                aria-label={`Move ${LABELS[id]}, ${index + 1} of ${order.length}`}
                title="Drag, or use the arrow keys"
                {...handleProps(index)}
              >
                <GripVertical size={18} aria-hidden="true" />
              </button>
              {openId === id && !isOff && (
                <CardSettings
                  id={id}
                  size={sizeOf(draft, id)}
                  options={optionsOf(draft, id)}
                  onSize={(size) => setSizes((all) => ({ ...all, [id]: size }))}
                  onOption={(key, value) =>
                    setOptions((all) => ({ ...all, [id]: { ...all[id], [key]: value } }))
                  }
                />
              )}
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
    <div className={styles.inline}>
      {/* Switching needs no window; it is only for moving or hiding sections. */}
      <LayoutSwitch inline />
      <button
        type="button"
        className={`${styles.button} ${styles.open}`}
        aria-label="Customize"
        title="Move or hide sections"
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal size={14} aria-hidden="true" />
      </button>
      <Modal open={open} onClose={close} title="Dashboard layout">
        <LayoutSwitch />
        <LayoutForm onSaved={close} />
      </Modal>
    </div>
  );
}
