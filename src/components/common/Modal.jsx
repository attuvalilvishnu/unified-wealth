'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import styles from './Modal.module.css';

const HeaderSlotContext = createContext(null);

/** Shows its children beside the close button of the window it is in. */
export function ModalHeaderAction({ children }) {
  const slot = useContext(HeaderSlotContext);
  return slot ? createPortal(children, slot) : null;
}

/** A round icon button that looks like the close button. */
export function ModalHeaderButton({ label, children, className = '', ...props }) {
  return (
    <ModalHeaderAction>
      <button
        type="button"
        className={`${styles.closeBtn} ${className}`}
        aria-label={label}
        title={label}
        {...props}
      >
        {children}
      </button>
    </ModalHeaderAction>
  );
}

/** `hideTitle`: the title names the window for screen readers only, leaving the header to its actions. */
export function Modal({ open, onClose, title, wide = false, page = false, hideTitle = false, children }) {
  const [headerSlot, setHeaderSlot] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    const handleKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const modalNode = (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`${styles.dialog} ${wide ? styles.wide : ''} ${page ? styles.page : ''}`}>
        <div className={styles.header}>
          <h3 className={hideTitle ? 'sr-only' : styles.title}>{title}</h3>
          <div className={`${styles.headerActions} ${hideTitle ? styles.headerActionsFull : ''}`}>
            <div ref={setHeaderSlot} className={styles.headerSlot} />
            <button
              type="button"
              className={styles.closeBtn}
              onClick={onClose}
              aria-label="Close modal"
            >
              <X size={16} />
            </button>
          </div>
        </div>
        <div className={styles.body}>
          <HeaderSlotContext.Provider value={headerSlot}>{children}</HeaderSlotContext.Provider>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
}
