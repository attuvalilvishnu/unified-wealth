'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileOutput, FileSpreadsheet, FileText } from 'lucide-react';
import styles from './ExportButton.module.css';

const MENU_WIDTH = 230;
const EDGE = 8;

/** Where the menu goes: under the icon, kept fully on screen whichever side the icon is on. */
function menuPlace(button) {
  const box = button.getBoundingClientRect();
  const left = Math.min(
    Math.max(EDGE, box.right - MENU_WIDTH),
    window.innerWidth - MENU_WIDTH - EDGE,
  );
  return { top: box.bottom + 8, left: Math.max(EDGE, left) };
}

/**
 * An export icon that offers PDF (the default, first) or CSV. The menu is drawn over the whole
 * page, so nothing below the icon covers it.
 */
export function ExportButton({ onPdf, onCsv, disabled = false, label = 'Export' }) {
  const [place, setPlace] = useState(null);
  const open = place !== null;
  const setOpen = (next) =>
    setPlace((current) => {
      const want = typeof next === 'function' ? next(current !== null) : next;
      return want && buttonRef.current ? menuPlace(buttonRef.current) : null;
    });
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = () => setPlace(null);
    const onPointerDown = (event) => {
      if (!wrapRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        close();
      }
    };
    const onKeyDown = (event) => event.key === 'Escape' && close();
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    // The menu stays where it was put: close it when the page moves under it.
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const run = async (action) => {
    setOpen(false);
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.icon}
        disabled={disabled || busy}
        aria-label={busy ? 'Preparing the file' : label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {busy ? <span className={styles.spinner} /> : <FileOutput size={17} aria-hidden="true" />}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className={styles.menu}
            role="menu"
            style={{ top: place.top, left: place.left, width: MENU_WIDTH }}
          >
            <button
              type="button"
              role="menuitem"
              className={styles.item}
              onClick={() => run(onPdf)}
            >
              <FileText size={16} aria-hidden="true" />
              <span className={styles.itemText}>
                <strong>
                  PDF <em className={styles.default}>Default</em>
                </strong>
                <span>To read, print or share</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.item}
              onClick={() => run(onCsv)}
            >
              <FileSpreadsheet size={16} aria-hidden="true" />
              <span className={styles.itemText}>
                <strong>CSV</strong>
                <span>For a spreadsheet</span>
              </span>
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
