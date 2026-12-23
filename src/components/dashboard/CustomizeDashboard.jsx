'use client';

import { useEffect, useState } from 'react';
import {
  ChevronDown,
  Eye,
  EyeOff,
  GripVertical,
  Move,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { Modal, ModalHeaderAction, ModalHeaderButton } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useDragOrder } from '@/lib/hooks/useDragOrder';
import { cleanAccountLabel } from '@/lib/portfolio/accountLabel';
import {
  ADDABLE_CARDS,
  isGenericCard,
  addedCardId,
  CARD_SIZES,
  COPYABLE_CARDS,
  DEFAULT_CHOICE,
  isAddedCard,
  MAX_ADDED_CARDS,
  sectionOf,
  DEFAULT_LAYOUT,
  MAX_LAYOUT_NAME,
  MAX_LAYOUTS,
  newLayout,
  optionsOf,
  sizeOf,
} from '@/lib/portfolio/dashboardLayout';
import { CardSettings } from './CardSettings';
import { LayoutPicker } from './LayoutPicker';
import { LayoutSwitch } from './LayoutSwitch';
import { stableJson } from '@/lib/tax/stableJson';
import { OPEN_CUSTOMIZE } from './SmallCards';
import styles from './CustomizeDashboard.module.css';

const SIZE_LABELS = Object.fromEntries(CARD_SIZES.map(({ id, label }) => [id, label]));

/** The cards that can be added: new small ones, and another copy of some of the others. */
function AddCards({ count, onAdd, generic = false }) {
  const [open, setOpen] = useState(false);
  const isFull = count >= MAX_ADDED_CARDS;
  const add = (kind) => {
    setOpen(false);
    onAdd(kind);
  };
  const group = (heading, cards, copy) => (
    <div className={styles.addGroup}>
      <p className={styles.addHeading}>{heading}</p>
      <div className={styles.addChoices}>
        {cards.map((card) => (
          <button
            key={card.id}
            type="button"
            className={styles.addChoice}
            aria-label={copy ? `Add another ${card.label}` : `Add ${card.label}`}
            onClick={() => add(card.id)}
          >
            {card.label}
            <small>{copy ? 'With its own settings' : card.note}</small>
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <div className={styles.addCards}>
      <button
        type="button"
        className={styles.addToggle}
        aria-expanded={open}
        disabled={isFull}
        onClick={() => setOpen(!open)}
      >
        <Plus size={15} aria-hidden="true" />
        {isFull ? `Up to ${MAX_ADDED_CARDS} added cards` : 'Add a card'}
      </button>
      {open && !isFull && (
        <>
          {group(
            'New cards',
            generic ? ADDABLE_CARDS.filter((card) => card.generic) : ADDABLE_CARDS,
            false
          )}
          {!generic && group('Another copy of', COPYABLE_CARDS, true)}
        </>
      )}
    </div>
  );
}

function LayoutForm({ onSaved, accounts = [], symbols = [] }) {
  const { dashboardLayout, dashboards, dashboardChoice, saveDashboards, chooseDashboardLayout, user } =
    usePreferences();
  const generic = user?.hasPortfolio === false;
  const current = dashboards.layouts.find((layout) => layout.id === dashboardChoice);
  const [name, setName] = useState(current?.name || '');
  const [order, setOrder] = useState(dashboardLayout.order);
  const [hidden, setHidden] = useState(dashboardLayout.hidden);
  const [sizes, setSizes] = useState(dashboardLayout.sizes);
  const [options, setOptions] = useState(dashboardLayout.options);
  const [openId, setOpenId] = useState(null);
  // What is saved, to tell whether anything changed since.
  const [saved] = useState(() =>
    stableJson({
      name: current?.name || '',
      order: dashboardLayout.order,
      hidden: dashboardLayout.hidden,
      sizes: dashboardLayout.sizes,
      options: dashboardLayout.options,
    })
  );
  const changed = stableJson({ name, order, hidden, sizes, options }) !== saved;
  const isOff = !dashboardLayout.isMine;
  // What the window shows: the default while it is used, else the changes not saved yet.
  const draft = isOff ? DEFAULT_LAYOUT : { isMine: true, sizes, options };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 'reset' or 'delete' while it asks first.
  const [confirm, setConfirm] = useState(null);

  const { draggedIndex, rowProps, handleProps } = useDragOrder(order, setOrder);
  const toggle = (id) =>
    setHidden((all) => (all.includes(id) ? all.filter((item) => item !== id) : [...all, id]));
  const without = (all, id) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));
  // An added card goes at the end, with its settings open.
  const addCard = (kind) => {
    const id = addedCardId(kind);
    setOrder((all) => [...all, id]);
    setOpenId(id);
  };
  const removeCard = (id) => {
    setOrder((all) => all.filter((item) => item !== id));
    setSizes((all) => without(all, id));
    setOptions((all) => without(all, id));
    if (openId === id) setOpenId(null);
  };
  // The card's name, with the account or stock it is set to show.
  const labelOf = (id) => {
    const { account, symbol } = optionsOf(draft, id);
    const picked = account && account !== 'all' && accounts.find((item) => item.id === account);
    const detail = picked ? cleanAccountLabel(picked) : symbol;
    return detail ? `${sectionOf(id).label} · ${detail}` : sectionOf(id).label;
  };

  // Back to the default order, widths and settings; kept only once saved.
  const isDefault =
    order.join() === DEFAULT_LAYOUT.order.join() &&
    hidden.length === 0 &&
    Object.keys(sizes).length === 0 &&
    Object.keys(options).length === 0 &&
    !current?.phoneHalf?.length;
  const keep = async (next, failed) => {
    setError('');
    try {
      await saveDashboards(next);
    } catch (err) {
      setError(err?.message || failed);
    }
  };

  // Asked first; then back to the default order, widths and settings, saved at once.
  const reset = async () => {
    setConfirm(null);
    const parts = { order: DEFAULT_LAYOUT.order, hidden: [], sizes: {}, options: {}, phoneHalf: [] };
    setOrder(parts.order);
    setHidden(parts.hidden);
    setSizes(parts.sizes);
    setOptions(parts.options);
    setOpenId(null);
    await keep(
      {
        ...dashboards,
        layouts: dashboards.layouts.map((layout) =>
          layout.id === current.id ? { ...layout, name: name.trim() || layout.name, ...parts } : layout
        ),
      },
      'Could not reset the layout.'
    );
  };

  // Asked first; devices that showed it go back to the default.
  const remove = async () => {
    setConfirm(null);
    const next = {
      layouts: dashboards.layouts.filter((layout) => layout.id !== current.id),
      fallback: dashboards.fallback === current.id ? DEFAULT_CHOICE : dashboards.fallback,
    };
    chooseDashboardLayout(DEFAULT_CHOICE);
    await keep(next, 'Could not delete the layout.');
  };

  // Like the default one, or a copy of one of the user's; this device shows it.
  const add = async (fromId) => {
    const layout = newLayout(
      dashboards,
      dashboards.layouts.find((item) => item.id === fromId) || null
    );
    const saving = keep(
      { ...dashboards, layouts: [...dashboards.layouts, layout] },
      'Could not add a layout.'
    );
    chooseDashboardLayout(layout.id);
    await saving;
  };
  const isFull = dashboards.layouts.length >= MAX_LAYOUTS;

  const save = async () => {
    setError('');
    setBusy(true);
    try {
      await saveDashboards({
        ...dashboards,
        layouts: dashboards.layouts.map((layout) =>
          layout.id === current.id
            ? { ...layout, name: name.trim() || layout.name, order, hidden, sizes, options }
            : layout
        ),
      });
      onSaved();
    } catch (err) {
      setError(err?.message || 'Could not save your layout.');
      setBusy(false);
    }
  };

  return (
    <>
      <div className={styles.tabsRow}>
        <LayoutSwitch />
        {/* Beside Save in the window's header. */}
        <ModalHeaderAction>
          <div className={styles.tabActions}>
            <LayoutPicker
              add
              layouts={dashboards.layouts}
              onChange={add}
              disabled={isFull}
              title={isFull ? `Up to ${MAX_LAYOUTS} layouts` : 'New layout'}
              className={`${styles.button} ${styles.add}`}
            />
            {!isOff && (
              <>
                <button
                  type="button"
                  className={styles.button}
                  aria-label="Reset to default"
                  title="Reset to default"
                  disabled={isDefault}
                  aria-expanded={confirm === 'reset'}
                  onClick={() => setConfirm(confirm === 'reset' ? null : 'reset')}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`${styles.button} ${styles.deleteIcon}`}
                  aria-label={`Delete ${current.name}`}
                  title={`Delete ${current.name}`}
                  aria-expanded={confirm === 'delete'}
                  onClick={() => setConfirm(confirm === 'delete' ? null : 'delete')}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </ModalHeaderAction>
      </div>
      {confirm && (
        <div className={styles.confirm} role="alertdialog" aria-label="Are you sure?">
          <p>
            {confirm === 'delete'
              ? `Delete ${current.name}? Devices showing it go back to Default.`
              : `Reset ${current.name} to the default order, widths and settings?`}
          </p>
          <div className={styles.confirmButtons}>
            <button type="button" className={styles.reset} onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button
              type="button"
              className={`${styles.reset} ${styles.danger}`}
              onClick={confirm === 'delete' ? remove : reset}
            >
              {confirm === 'delete' ? 'Delete' : 'Reset'}
            </button>
          </div>
        </div>
      )}
      {!isOff && (
        <label className={styles.nameField}>
          <span className={styles.nameLabel}>Name</span>
          <span className={styles.nameBox}>
            <input
              value={name}
              maxLength={MAX_LAYOUT_NAME}
              placeholder="e.g. Phone"
              onChange={(event) => setName(event.target.value)}
              aria-label="Layout name"
            />
            <span className={styles.nameCount} aria-hidden="true">
              {name.length}/{MAX_LAYOUT_NAME}
            </span>
          </span>
        </label>
      )}
      <ModalHeaderButton
        label="Save layout"
        disabled={busy || isOff || !changed}
        className={changed ? styles.saveOn : ''}
        onClick={save}
      >
        <Save size={16} aria-hidden="true" />
        {changed && <span className={styles.saveDot} aria-hidden="true" />}
      </ModalHeaderButton>
      <p className={styles.note}>
        {isOff
          ? 'This is the default layout. Pick one of yours, or make a new one, to change it. Each device remembers which layout it shows.'
          : 'Drag cards to move them, hide them, or open one to set its width and what it shows. Add cards, or another copy of one, at the end. Cards that fit side by side share a row. On a phone each takes the whole width.'}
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
          // Without a portfolio, cards that would stay empty are left out (kept in the layout)
          if (generic && !isGenericCard(id)) return null;
          const isHidden = !isOff && hidden.includes(id);
          const isAdded = isAddedCard(id);
          const label = labelOf(id);
          return (
            <li
              key={id}
              className={`${styles.row} ${isHidden ? styles.hidden : ''} ${
                draggedIndex === index ? styles.dragged : ''
              }`}
              {...(isOff ? {} : rowProps(index))}
            >
              <span className={styles.label}>
                {label}
                <span className={styles.size}>{SIZE_LABELS[sizeOf(draft, id)]}</span>
                {isAdded && <span className={styles.added}>Added</span>}
              </span>
              <button
                type="button"
                className={`${styles.button} ${openId === id ? styles.openRow : ''}`}
                aria-label={`Settings for ${label}`}
                aria-expanded={openId === id}
                title="Size and settings"
                onClick={() => setOpenId(openId === id ? null : id)}
              >
                <ChevronDown size={16} aria-hidden="true" />
              </button>
              {isAdded ? (
                <button
                  type="button"
                  className={`${styles.button} ${styles.deleteIcon}`}
                  aria-label={`Remove ${label}`}
                  title="Remove"
                  onClick={() => removeCard(id)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.button}
                  aria-label={`Show ${label}`}
                  aria-pressed={!isHidden}
                  title={isHidden ? 'Show' : 'Hide'}
                  onClick={() => toggle(id)}
                >
                  {isHidden ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              )}
              <button
                type="button"
                className={`${styles.button} ${styles.grip}`}
                aria-label={`Move ${label}, ${index + 1} of ${order.length}`}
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
                  accounts={accounts}
                  symbols={symbols}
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
      {!isOff && (
        <AddCards count={order.filter(isAddedCard).length} onAdd={addCard} generic={generic} />
      )}
    </>
  );
}

// Starts again with what is saved when another layout is picked.
// Starts again too when another device changed the layouts, so nothing old is saved over them.
function LayoutFormFor(props) {
  const { dashboardChoice, dashboardsVersion } = usePreferences();
  return <LayoutForm key={`${dashboardChoice}-${dashboardsVersion}`} {...props} />;
}

/** The button on the Dashboard to move and hide its sections. */
export function CustomizeDashboard({ accounts = [], symbols = [], onArrange }) {
  const { refreshDashboards } = usePreferences();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  // A card with nothing picked opens the window too.
  useEffect(() => {
    const openIt = () => {
      setOpen(true);
      refreshDashboards();
    };
    window.addEventListener(OPEN_CUSTOMIZE, openIt);
    return () => window.removeEventListener(OPEN_CUSTOMIZE, openIt);
  }, [refreshDashboards]);
  return (
    <div className={styles.inline}>
      {/* Switching needs no window; it is only for moving or hiding sections. */}
      <LayoutSwitch inline />
      {onArrange && (
        <button
          type="button"
          className={`${styles.button} ${styles.open}`}
          aria-label="Arrange"
          title="Drag cards into another order"
          onClick={() => {
            refreshDashboards();
            onArrange();
          }}
        >
          <Move size={14} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        className={`${styles.button} ${styles.open}`}
        aria-label="Customize"
        title="Move or hide sections"
        onClick={() => {
          setOpen(true);
          // What another device saved since this page was opened.
          refreshDashboards();
        }}
      >
        <SlidersHorizontal size={14} aria-hidden="true" />
      </button>
      <Modal open={open} onClose={close} title="Layouts">
        <LayoutFormFor onSaved={close} accounts={accounts} symbols={symbols} />
      </Modal>
    </div>
  );
}
