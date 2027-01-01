'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import styles from './PlanSheet.module.css';

const CLOSE_MS = 220;

/**
 * A panel that slides in from the right, for changing the plan without scrolling.
 * `live` stays at the top so the answer can be watched while typing.
 */
export function PlanSheet({
  open,
  onClose,
  title,
  action,
  live,
  footer,
  closeLabel = 'Close plan',
  // Wider on a large screen, for a form with many fields side by side
  wide = false,
  // An extra class for the panel, e.g. to make it wider still
  panelClassName = '',
  // On a phone, the action on a row of its own under the title (a wide switch)
  actionBelow = false,
  children,
}) {
  const [shown, setShown] = useState(open);
  const [closing, setClosing] = useState(false);
  const panelRef = useRef(null);

  if (open && !shown) {
    setShown(true);
    setClosing(false);
  }
  if (!open && shown && !closing) setClosing(true);

  useEffect(() => {
    if (!closing) return undefined;
    const timer = window.setTimeout(() => {
      setShown(false);
      setClosing(false);
    }, CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [closing]);

  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    const handleKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    // The page stops scrolling underneath; its scrollbar strip stays, so nothing jumps.
    const page = document.documentElement.style;
    const { overflow, scrollbarGutter } = page;
    page.overflow = 'hidden';
    page.scrollbarGutter = 'stable';
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener('keydown', handleKey);
      page.overflow = overflow;
      page.scrollbarGutter = scrollbarGutter;
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, [open, onClose]);

  if (!shown || typeof document === 'undefined') return null;

  return createPortal(
    <div className={`${styles.root} ${closing ? styles.closing : ''}`}>
      <div className={styles.backdrop} onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        className={`${styles.panel} ${wide ? styles.wide : ''} ${panelClassName}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        {actionBelow ? (
          <div className={`${styles.head} ${styles.headWrap}`}>
            <h2 className={styles.title}>{title}</h2>
            {action && <div className={styles.actionSlot}>{action}</div>}
            <button type="button" className={styles.close} onClick={onClose} aria-label={closeLabel}>
              <X size={18} />
            </button>
          </div>
        ) : (
          <div className={styles.head}>
            <h2 className={styles.title}>{title}</h2>
            <div className={styles.headActions}>
              {action}
              <button type="button" className={styles.close} onClick={onClose} aria-label={closeLabel}>
                <X size={18} />
              </button>
            </div>
          </div>
        )}
        {live && <div className={styles.live}>{live}</div>}
        <div className={styles.body}>{children}</div>
        {footer && <div className={styles.foot}>{footer}</div>}
      </div>
    </div>,
    document.body
  );
}
