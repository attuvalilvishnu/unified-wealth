'use client';

import { useState } from 'react';
import { Columns2, Eye, EyeOff, GripVertical, RectangleHorizontal, X } from 'lucide-react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import {
  DEFAULT_LAYOUT,
  isAddedCard,
  isGenericCard,
  MAX_LAYOUTS,
  newLayout,
  optionsOf,
  sectionOf,
} from '@/lib/portfolio/dashboardLayout';
import { useGridDrag } from './useGridDrag';
import styles from './ArrangeDashboard.module.css';

const without = (all, ids) => Object.fromEntries(Object.entries(all).filter(([key]) => !ids.includes(key)));

/**
 * The Dashboard's cards, cut short and laid out as on a phone (two half cards share a line), to be
 * dragged into another order, made half or whole, hidden or taken away, on the page itself.
 * Nothing is kept until Save.
 *
 * The default layout cannot be changed: saving it makes a layout of the user's own, which this
 * device then shows.
 */
export function ArrangeDashboard({ cardFor, generic = false, onDone }) {
  const { dashboardLayout, dashboards, saveDashboards, chooseDashboardLayout, dashboardChoice } =
    usePreferences();
  const isMine = dashboardLayout.isMine;
  const base = isMine ? dashboardLayout : DEFAULT_LAYOUT;
  // Without a portfolio, cards that would stay empty are left out here but kept in the layout.
  const shows = (id) => !generic || isGenericCard(id);
  const [order, setOrder] = useState(() => base.order.filter(shows));
  const [hidden, setHidden] = useState(base.hidden);
  const [removed, setRemoved] = useState([]);
  // The cards that take half a phone's width.
  const [phoneHalf, setPhoneHalf] = useState(base.phoneHalf || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { draggedId, itemProps, handleProps } = useGridDrag(order, setOrder);

  const changed =
    removed.length > 0 ||
    order.join() !== base.order.filter(shows).join() ||
    [...hidden].sort().join() !== [...base.hidden].sort().join() ||
    [...phoneHalf].sort().join() !== [...(base.phoneHalf || [])].sort().join();
  const isFull = !isMine && dashboards.layouts.length >= MAX_LAYOUTS;

  const labelOf = (id) => {
    const { symbol } = optionsOf(base, id);
    return symbol ? `${sectionOf(id).label} · ${symbol}` : sectionOf(id).label;
  };
  const toggle = (id) =>
    setHidden((all) => (all.includes(id) ? all.filter((item) => item !== id) : [...all, id]));
  const toggleHalf = (id) =>
    setPhoneHalf((all) => (all.includes(id) ? all.filter((item) => item !== id) : [...all, id]));
  const remove = (id) => {
    setOrder((all) => all.filter((item) => item !== id));
    setRemoved((all) => [...all, id]);
  };

  const save = async () => {
    setError('');
    setBusy(true);
    const parts = {
      order: [...order, ...base.order.filter((id) => !shows(id))],
      hidden: hidden.filter((id) => !removed.includes(id)),
      sizes: without(base.sizes, removed),
      options: without(base.options, removed),
      phoneHalf: phoneHalf.filter((id) => !removed.includes(id)),
    };
    try {
      if (isMine) {
        await saveDashboards({
          ...dashboards,
          layouts: dashboards.layouts.map((layout) =>
            layout.id === dashboardChoice ? { ...layout, ...parts } : layout
          ),
        });
      } else {
        const layout = { ...newLayout(dashboards), ...parts };
        const saving = saveDashboards({ ...dashboards, layouts: [...dashboards.layouts, layout] });
        chooseDashboardLayout(layout.id);
        await saving;
      }
      onDone();
    } catch (err) {
      setError(err?.message || 'Could not save your layout.');
      setBusy(false);
    }
  };

  return (
    <section className={styles.arrange} aria-label="Arrange the dashboard">
      <div className={styles.bar}>
        <p className={styles.note}>
          {isFull
            ? `You have ${MAX_LAYOUTS} layouts already. Pick one of yours to arrange it.`
            : 'Hold a card, or its handle, and drag it. Make two cards half to put them side by side on a phone.'}
          {!isMine && !isFull && ' Saving makes a layout of your own for this device.'}
        </p>
        <div className={styles.actions}>
          <button type="button" className={styles.cancel} onClick={onDone} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.save}
            onClick={save}
            disabled={busy || !changed || isFull}
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <ol className={`${styles.list} ${draggedId === null ? '' : styles.dragging}`}>
        {order.map((id, index) => {
          const isHidden = hidden.includes(id);
          const label = labelOf(id);
          const card = isHidden ? null : cardFor(id);
          return (
            <li
              key={id}
              className={`${styles.item} ${isHidden ? styles.hidden : ''} ${
                phoneHalf.includes(id) && !isHidden ? styles.half : ''
              } ${draggedId === id ? styles.dragged : ''}`}
              {...itemProps(id)}
            >
              <div className={styles.head}>
                <button
                  type="button"
                  className={`${styles.icon} ${styles.grip}`}
                  aria-label={`Move ${label}, ${index + 1} of ${order.length}`}
                  title="Drag, or use the arrow keys"
                  {...handleProps(id)}
                >
                  <GripVertical size={18} aria-hidden="true" />
                </button>
                <span className={styles.label}>{label}</span>
                {!isHidden && (
                  <button
                    type="button"
                    className={`${styles.icon} ${phoneHalf.includes(id) ? styles.on : ''}`}
                    aria-label={`Half width for ${label} on a phone`}
                    aria-pressed={phoneHalf.includes(id)}
                    title={phoneHalf.includes(id) ? 'Half width: tap for full' : 'Full width: tap for half'}
                    onClick={() => toggleHalf(id)}
                  >
                    {phoneHalf.includes(id) ? (
                      <Columns2 size={16} aria-hidden="true" />
                    ) : (
                      <RectangleHorizontal size={16} aria-hidden="true" />
                    )}
                  </button>
                )}
                {isAddedCard(id) ? (
                  <button
                    type="button"
                    className={`${styles.icon} ${styles.danger}`}
                    aria-label={`Remove ${label}`}
                    title="Remove"
                    onClick={() => remove(id)}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.icon}
                    aria-label={`Show ${label}`}
                    aria-pressed={!isHidden}
                    title={isHidden ? 'Show' : 'Hide'}
                    onClick={() => toggle(id)}
                  >
                    {isHidden ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                )}
              </div>
              {/* A glimpse of the card, which cannot be used while arranging. */}
              {card && (
                <div className={styles.preview} inert>
                  {card}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
