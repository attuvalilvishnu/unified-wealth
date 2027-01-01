'use client';

import { useId, useState } from 'react';
import { Bell, BellOff, BellRing, Check, Plus, X } from 'lucide-react';
import { Modal, ModalHeaderAction } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { describePriceAlert, pctBetween, pctText } from '@/lib/portfolio/priceAlerts';
import { ensurePush } from '@/lib/push/client';
import { formatCurrency, formatSymbol, inView } from '@/utils/format';
import styles from './PriceAlertButton.module.css';

const STEPS = [-10, -5, 5, 10];

/** The change an alert stands for; null when it was not saved and there is no price now. */
const pctOf = (alert, price) => alert.pct || (price > 0 ? pctBetween(price, alert.price) : null);

/**
 * Prices as the page shows them: in their own currency, or with the page in USD, a CAD one in US
 * dollars at `usdToCad`. The alerts themselves stay in the security's own currency.
 */
function usePriceText(usdToCad, pageCurrency) {
  const { displayCurrency } = usePreferences();
  const shown = pageCurrency || displayCurrency;
  const convert = (value, currency) => inView(value, currency, shown, usdToCad);
  return {
    convert,
    money: (value, currency) => {
      const v = convert(value, currency);
      return formatCurrency(v.amount, v.currency);
    },
    // The CAD a shown dollar is worth, to turn a price typed in US dollars back into CAD
    toNative: (typed, currency) => {
      const one = convert(1, currency);
      return one.amount > 0 && one.amount !== 1 ? typed / one.amount : typed;
    },
  };
}

/** An alert that is set: green for a rise, red for a drop, and a tap removes it. `price` is the price now. */
function SavedAlert({ alert, price, pct = pctOf(alert, price), disabled, onRemove, text }) {
  return (
    <button
      type="button"
      className={`${styles.step} ${alert.when === 'below' ? styles.savedDown : styles.savedUp}`}
      aria-label={`Remove ${formatSymbol(alert.symbol)} ${describePriceAlert(alert, price)}`}
      title="Remove"
      disabled={disabled}
      onClick={() => onRemove(alert.id)}
    >
      <span className={styles.stepPct}>
        {pct ? pctText(pct) : alert.when === 'above' ? 'Above' : 'Below'}
        <X size={11} aria-hidden="true" />
      </span>
      <span className={`${styles.stepPrice} tabular-nums`}>
        {text ? text.money(alert.price, alert.currency) : formatCurrency(alert.price, alert.currency)}
      </span>
    </button>
  );
}

/**
 * The alerts of one investment on a line, each with a cross to remove it. `price` is the price now;
 * `children` follow the alerts.
 */
export function PriceAlertTags({ alerts, price, children, usdToCad = null }) {
  const { removePriceAlerts } = usePreferences();
  const text = usePriceText(usdToCad);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const remove = async (id) => {
    setError('');
    setBusy(true);
    try {
      await removePriceAlerts({ id });
    } catch (err) {
      setError(err?.message || 'Could not remove the price alert.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.tags}>
      {[...alerts]
        .sort((a, b) => a.price - b.price)
        .map((alert) => (
          <SavedAlert
            key={alert.id}
            alert={alert}
            price={price}
            disabled={busy}
            onRemove={remove}
            text={text}
          />
        ))}
      {children}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The form for one-time notifications. A tap on a change saves it at once and a tap on one that is
 * set removes it; a price typed in is saved with Add. Nothing waits to be saved.
 */
function PriceAlertForm({ symbol, currency, price, usdToCad, pageCurrency }) {
  const { priceAlerts, addPriceAlerts, removePriceAlerts } = usePreferences();
  const text = usePriceText(usdToCad, pageCurrency);
  const shownCurrency = text.convert(1, currency).currency || currency;
  const [ownPct, setOwnPct] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [isSaved, setIsSaved] = useState(false);
  const [note, setNote] = useState('');
  const formId = useId();

  const alerts = priceAlerts.filter((alert) => alert.symbol === symbol);
  const decimals = price < 1 ? 6 : 2;
  const own = Math.round(Number(ownPct) * 100) / 100;
  const priceAt = (step) => Number((price * (1 + step / 100)).toFixed(decimals));
  // Typed in the currency shown, kept in the security's own
  const typedPrice = Number((text.toNative(Number(typed), currency)).toFixed(decimals));
  const typedChange = typedPrice > 0 ? (typedPrice / price - 1) * 100 : null;

  const run = async (action, failure) => {
    setError('');
    setIsSaved(false);
    setNote('');
    setBusy(true);
    try {
      await action();
      setIsSaved(true);
    } catch (err) {
      setError(err?.message || failure);
    } finally {
      setBusy(false);
    }
  };

  const add = (wanted) =>
    run(async () => {
      await addPriceAlerts({ symbol, currency, alerts: wanted });
      const push = await ensurePush();
      if (push.here) return;
      setNote(
        push.anywhere
          ? 'Saved. This browser does not get notifications, but your other device does.'
          : `Saved, but nothing can be sent yet. ${push.reason}`
      );
    }, 'Could not save the price alert.');

  const addTyped = (event) => {
    event.preventDefault();
    if (!(typedPrice > 0)) return;
    add([{ price: typedPrice }]).then(() => setTyped(''));
  };

  // A saved change keeps its own price, whatever the price does since. Alerts from before the
  // change was saved with them count as the nearest one.
  const savedAt = (step) =>
    alerts.find((alert) =>
      alert.pct ? alert.pct === step : Math.abs(pctBetween(price, alert.price) - step) < 0.5
    );
  const remove = (id) => run(() => removePriceAlerts({ id }), 'Could not remove the price alert.');
  const stepButton = (step) => {
    const saved = savedAt(step);
    if (saved) {
      return (
        <SavedAlert
          key={step}
          alert={saved}
          price={price}
          pct={step}
          disabled={busy}
          onRemove={remove}
          text={text}
        />
      );
    }
    return (
      <button
        key={step}
        type="button"
        aria-label={`Add ${pctText(step)} at ${formatCurrency(priceAt(step), currency)}`}
        disabled={busy || !(priceAt(step) > 0)}
        className={styles.step}
        onClick={() => add([{ price: priceAt(step), pct: step }])}
      >
        <span className={styles.stepPct}>{pctText(step)}</span>
        <span className={`${styles.stepPrice} tabular-nums`}>
          {text.money(priceAt(step), currency)}
        </span>
      </button>
    );
  };
  // Every other alert that is set gets its place between the usual changes.
  const usual = STEPS.map(savedAt);
  const choices = [
    ...STEPS.map((step) => ({ pct: step, button: stepButton(step) })),
    ...alerts
      .filter((alert) => !usual.includes(alert))
      .map((alert) => ({
        pct: pctOf(alert, price),
        button: (
          <SavedAlert
            key={alert.id}
            alert={alert}
            price={price}
            disabled={busy}
            onRemove={remove}
            text={text}
          />
        ),
      })),
  ].sort((a, b) => a.pct - b.pct);

  return (
    <form id={formId} className={styles.form} onSubmit={addTyped}>
      <p className={styles.now}>
        Now {text.money(price, currency)} {shownCurrency}
      </p>
      <div className={styles.steps} role="group" aria-label="Changes to be told about">
        {choices.map((choice) => choice.button)}
      </div>
      <div className={styles.custom}>
        <label className={styles.label}>
          Own %
          <input
            aria-label="Your own %"
            className={styles.input}
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            placeholder="3"
            value={ownPct}
            onChange={(event) => setOwnPct(event.target.value)}
          />
        </label>
        {own > 0 ? (
          [-own, own].map(stepButton)
        ) : (
          <>
            <button type="button" className={styles.step} disabled>
              Down
            </button>
            <button type="button" className={styles.step} disabled>
              Up
            </button>
          </>
        )}
      </div>
      <div className={styles.byPrice}>
        <label className={styles.label}>
          Or a price
          <input
            aria-label={`Or a price in ${shownCurrency}`}
            className={styles.input}
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
        <button type="submit" className={styles.add} disabled={busy || !(typedPrice > 0)}>
          <Plus size={15} aria-hidden="true" />
          Add
        </button>
      </div>
      <p className={styles.note}>
        {typedChange === null
          ? 'Tap a change to set it, tap it again to remove it. Each is sent once, usually within half an hour.'
          : `A ${typedChange < 0 ? 'drop' : 'rise'} of ${Math.abs(typedChange).toFixed(1)}% from now.`}
      </p>
      {alerts.length > 1 && (
        <button
          type="button"
          className={styles.removeAll}
          disabled={busy}
          onClick={() =>
            run(() => removePriceAlerts({ symbol }), 'Could not remove the price alerts.')
          }
        >
          <BellOff size={14} aria-hidden="true" />
          Remove all {alerts.length} alerts
        </button>
      )}
      {note && (
        <p className={styles.warning} role="status">
          {note}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <ModalHeaderAction>
        <span role="status" className={styles.saved}>
          {busy ? (
            'Saving…'
          ) : isSaved ? (
            <>
              <Check size={14} aria-hidden="true" /> Saved
            </>
          ) : (
            ''
          )}
        </span>
      </ModalHeaderAction>
    </form>
  );
}

/** One tap removes every alert of an investment: small, beside its bell. Nothing when none is set. */
export function RemoveAllAlertsButton({ symbol, onError }) {
  const { priceAlerts, removePriceAlerts } = usePreferences();
  const [busy, setBusy] = useState(false);
  if (!priceAlerts.some((alert) => alert.symbol === symbol)) return null;
  const remove = async () => {
    onError?.('');
    setBusy(true);
    try {
      await removePriceAlerts({ symbol });
    } catch (err) {
      onError?.(err?.message || 'Could not remove the price alerts.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className={`${styles.bell} ${styles.bellInline} ${styles.bellOff}`}
      aria-label={`Remove ${formatSymbol(symbol)} alerts`}
      title="Remove all alerts"
      disabled={busy}
      onClick={remove}
    >
      <BellOff size={13} aria-hidden="true" />
    </button>
  );
}

/**
 * The bell that opens the alerts of an investment; `compact` for only the icon, `inline` for a
 * small one beside a name, with how many are set.
 */
export function PriceAlertButton({
  symbol,
  currency,
  price,
  compact = false,
  inline = false,
  onOpenChange,
  // The CAD a US dollar buys, to show CAD prices in US dollars with the page in USD
  usdToCad = null,
  // A page with its own CAD / USD choice; else the app's
  pageCurrency = null,
}) {
  const { priceAlerts } = usePreferences();
  const [open, setOpenState] = useState(false);
  const setOpen = (value) => {
    setOpenState(value);
    onOpenChange?.(value);
  };
  const count = priceAlerts.filter((alert) => alert.symbol === symbol).length;
  const Icon = count > 0 ? BellRing : Bell;
  return (
    <>
      <button
        type="button"
        className={`${styles.bell} ${compact ? styles.bellCompact : ''} ${inline ? styles.bellInline : ''} ${count > 0 ? styles.bellOn : ''}`}
        aria-label={`${compact || inline ? `${formatSymbol(symbol)}: ` : ''}${count > 0 ? `Price alerts (${count})` : 'Set a price alert'}`}
        title={count > 0 ? 'Price alerts' : 'Set a price alert'}
        onClick={() => setOpen(true)}
      >
        <Icon size={inline ? 13 : 15} aria-hidden="true" />
        {inline
          ? count > 0 && <span className="tabular-nums">{count}</span>
          : !compact && <span>Alert</span>}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={`${formatSymbol(symbol)} price alert`}>
        <PriceAlertForm
          symbol={symbol}
          currency={currency}
          price={price}
          usdToCad={usdToCad}
          pageCurrency={pageCurrency}
        />
      </Modal>
    </>
  );
}
