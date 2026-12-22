'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, LayoutDashboard, Plus } from 'lucide-react';
import { DEFAULT_CHOICE } from '@/lib/portfolio/dashboardLayout';
import styles from './LayoutPicker.module.css';

const MENU_WIDTH = 240;
const EDGE = 8;

/** Under the button, kept fully on screen. */
function menuPlace(button) {
  const box = button.getBoundingClientRect();
  const left = Math.min(Math.max(EDGE, box.left), window.innerWidth - MENU_WIDTH - EDGE);
  return { top: box.bottom + 6, left: Math.max(EDGE, left) };
}

/**
 * Picks one of several layouts: a button with the name of the one shown, and a menu drawn over
 * the whole page, so nothing below covers it. As `more`, it is the More tab of the layout tabs,
 * listing only `layouts`, the ones that did not fit; `className` is then the tab's. As `add`, it
 * is the button for a new layout, asking what to start from: the default or one of `layouts`.
 */
export function LayoutPicker({
  layouts,
  value,
  onChange,
  more = false,
  add = false,
  disabled = false,
  title = '',
  className = '',
}) {
  const [place, setPlace] = useState(null);
  const open = place !== null;
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const choices = [
    ...(more
      ? []
      : [
          {
            id: DEFAULT_CHOICE,
            name: 'Default',
            note: add ? 'Start fresh' : 'The app’s own layout',
          },
        ]),
    ...layouts.map((layout) => ({ id: layout.id, name: layout.name })),
  ];
  const current = add
    ? {}
    : choices.find((choice) => choice.id === value) || (more ? {} : choices[0]);

  useEffect(() => {
    if (!open) return undefined;
    const close = () => setPlace(null);
    const onPointerDown = (event) => {
      if (!buttonRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) {
        close();
      }
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        close();
        buttonRef.current?.focus();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const items = [...(menuRef.current?.querySelectorAll('[role="menuitemradio"]') || [])];
      const at = items.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
      items[(next + items.length) % items.length]?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    // The menu stays where it was put: close it when the page moves under it.
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    // The one shown has the focus, ready for the arrow keys.
    (
      menuRef.current?.querySelector('[aria-checked="true"]') ||
      menuRef.current?.querySelector('[role="menuitemradio"]')
    )?.focus();
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const pick = (id) => {
    setPlace(null);
    buttonRef.current?.focus();
    if (id !== value) onChange(id);
  };

  return (
    <>
      {add ? (
        <button
          ref={buttonRef}
          type="button"
          className={className}
          aria-label="New layout"
          title={title || 'New layout'}
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setPlace(open ? null : menuPlace(buttonRef.current))}
        >
          <Plus size={18} aria-hidden="true" />
        </button>
      ) : more ? (
        <button
          ref={buttonRef}
          type="button"
          className={`${className} ${styles.moreTab}`}
          aria-label={`More layouts (${layouts.length})`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setPlace(open ? null : menuPlace(buttonRef.current))}
        >
          More
          <ChevronDown size={13} aria-hidden="true" className={open ? styles.turned : ''} />
        </button>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          className={styles.button}
          aria-label={`Dashboard layout: ${current.name}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setPlace(open ? null : menuPlace(buttonRef.current))}
        >
          <LayoutDashboard size={14} aria-hidden="true" />
          <span className={styles.name}>{current.name}</span>
          <ChevronDown size={14} aria-hidden="true" className={open ? styles.turned : ''} />
        </button>
      )}
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className={styles.menu}
            role="menu"
            aria-label={
              add ? 'Start the new layout from' : more ? 'More layouts' : 'Dashboard layout'
            }
            style={{ top: place.top, left: place.left, width: MENU_WIDTH }}
          >
            {add && <p className={styles.heading}>Start from</p>}
            {choices.map((choice, index) => (
              <button
                key={choice.id}
                type="button"
                role="menuitemradio"
                aria-checked={choice.id === current.id}
                className={`${styles.item} ${index === 0 && !more ? styles.first : ''}`}
                onClick={() => pick(choice.id)}
              >
                <span className={styles.itemText}>
                  <strong>{choice.name}</strong>
                  {choice.note && <span>{choice.note}</span>}
                </span>
                {choice.id === current.id && <Check size={16} aria-hidden="true" />}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
