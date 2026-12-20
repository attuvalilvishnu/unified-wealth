'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { Button } from './Button';
import styles from './ActionMenu.module.css';

/** One button that opens a short list of actions: `{ label, detail, icon, onSelect }`. */
export function ActionMenu({ label, items, disabled = false }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!wrapRef.current?.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      wrapRef.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <Button
        variant="primary"
        size="sm"
        disabled={disabled}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <Plus size={14} aria-hidden="true" />
        <span>{label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </Button>
      {open && (
        <div className={styles.menu} role="group" aria-label={label}>
          {items.map(({ label: name, detail, icon: Icon, onSelect }) => (
            <button
              key={name}
              type="button"
              className={styles.item}
              onClick={() => {
                setOpen(false);
                onSelect();
              }}
            >
              <Icon size={16} aria-hidden="true" />
              <span>
                <strong>{name}</strong>
                <small>{detail}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
