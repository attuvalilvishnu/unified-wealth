'use client';

import { useId, useState } from 'react';
import { Bell, BellRing, Save, Search, X } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Modal, ModalHeaderAction } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { SymbolSearchModal } from '@/components/layout/SymbolSearchModal';
import { quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { describePriceAlert, pctBetween, pctText } from '@/lib/portfolio/priceAlerts';
import { ensurePush } from '@/lib/push/client';
import { formatCurrency, formatSymbol } from '@/utils/format';
import styles from './PriceAlertButton.module.css';

const STEPS = [-10, -5, 5, 10];

/** The change an alert stands for; null when it was not saved and there is no price now. */
const pctOf = (alert, price) => alert.pct || (price > 0 ? pctBetween(price, alert.price) : null);

/** An alert that is set: green for a rise, red for a drop, and a tap removes it. `price` is the price now. */
function SavedAlert({ alert, price, pct = pctOf(alert, price), disabled, onRemove }) {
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
        {formatCurrency(alert.price, alert.currency)}
      </span>
    </button>
  );
}

/** The alerts that are set, by investment. `priceOf` gives the price now. */
function PriceAlertGroups({ alerts, priceOf }) {
  const { removePriceAlert } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const remove = async (id) => {
    setError('');
    setBusy(true);
    try {
      await removePriceAlert(id);
    } catch (err) {
      setError(err?.message || 'Could not remove the price alert.');
    } finally {
      setBusy(false);
    }
  };
  const symbols = [...new Set(alerts.map((alert) => alert.symbol))].sort();

  return (
    <>
      {symbols.map((symbol) => (
        <section key={symbol} className={styles.group} aria-label={`${formatSymbol(symbol)} alerts`}>
          <h4 className={styles.groupName}>{formatSymbol(symbol)}</h4>
          <div className={styles.groupAlerts}>
            {alerts
              .filter((alert) => alert.symbol === symbol)
              .sort((a, b) => a.price - b.price)
              .map((alert) => (
                <SavedAlert
                  key={alert.id}
                  alert={alert}
                  price={priceOf(symbol)}
                  disabled={busy}
                  onRemove={remove}
                />
              ))}
          </div>
        </section>
      ))}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/**
 * The form for one-time notifications at the prices picked. A parent that closes the form on
 * `onSaved` gets what is left to say about notifications in `onNote`.
 */
export function PriceAlertForm({ symbol, currency, price, onSaved, onNote }) {
  const { priceAlerts, addPriceAlerts, removePriceAlert } = usePreferences();
  const [steps, setSteps] = useState([]);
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
  const wanted = [
    ...steps.map((pct) => ({ price: priceAt(pct), pct })),
    { price: Number(typed) },
  ].filter((alert) => alert.price > 0);
  const typedChange = Number(typed) > 0 ? (Number(typed) / price - 1) * 100 : null;
  const edited = () => {
    setError('');
    setIsSaved(false);
    setNote('');
  };

  const run = async (action) => {
    edited();
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(err?.message || 'Could not save the price alert.');
    } finally {
      setBusy(false);
    }
  };

  const save = (event) => {
    event.preventDefault();
    run(async () => {
      await addPriceAlerts({ symbol, currency, alerts: wanted });
      setSteps([]);
      setOwnPct('');
      setTyped('');
      setIsSaved(true);
      onSaved?.();
      const push = await ensurePush();
      if (push.here) return;
      (onNote || setNote)(
        push.anywhere
          ? 'Saved. This browser does not get notifications, but your other device does.'
          : `Saved, but nothing can be sent yet. ${push.reason}`
      );
    });
  };

  // A saved change keeps its own price, whatever the price does since. Alerts from before the
  // change was saved with them count as the nearest one.
  const savedAt = (step) =>
    alerts.find((alert) =>
      alert.pct ? alert.pct === step : Math.abs(pctBetween(price, alert.price) - step) < 0.5
    );
  const remove = (id) => run(() => removePriceAlert(id));
  const stepButton = (step) => {
    const saved = savedAt(step);
    if (saved) {
      return (
        <SavedAlert key={step} alert={saved} price={price} pct={step} disabled={busy} onRemove={remove} />
      );
    }
    const isChosen = steps.includes(step);
    return (
      <button
        key={step}
        type="button"
        aria-pressed={isChosen}
        disabled={busy || !(priceAt(step) > 0)}
        className={`${styles.step} ${isChosen ? styles.stepOn : ''}`}
        onClick={() => {
          edited();
          setSteps((all) =>
            all.includes(step) ? all.filter((item) => item !== step) : [...all, step]
          );
        }}
      >
        <span className={styles.stepPct}>{pctText(step)}</span>
        <span className={`${styles.stepPrice} tabular-nums`}>
          {formatCurrency(priceAt(step), currency)}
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
          <SavedAlert key={alert.id} alert={alert} price={price} disabled={busy} onRemove={remove} />
        ),
      })),
  ].sort((a, b) => a.pct - b.pct);

  return (
    <>
        <form id={formId} className={styles.form} onSubmit={save}>
          <p className={styles.now}>
            Now {formatCurrency(price, currency)} {currency}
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
                onChange={(event) => {
                  edited();
                  setOwnPct(event.target.value);
                  // The buttons beside it now stand for another change.
                  setSteps((all) => all.filter((step) => STEPS.includes(step)));
                }}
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
            <label className={styles.label}>
              Or price
              <input
                aria-label={`Or a price in ${currency}`}
                className={styles.input}
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={typed}
                onChange={(event) => {
                  edited();
                  setTyped(event.target.value);
                }}
              />
            </label>
          </div>
          <p className={styles.note}>
            {typedChange === null
              ? 'Pick as many as you like, up and down. Each is sent once, usually within half an hour.'
              : `A ${typedChange < 0 ? 'drop' : 'rise'} of ${Math.abs(typedChange).toFixed(1)}% from now.`}
          </p>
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
              {busy ? 'Saving…' : isSaved ? 'Saved' : ''}
            </span>
            <button
              type="submit"
              form={formId}
              className={styles.save}
              aria-label="Save alerts"
              title="Save alerts"
              disabled={busy || wanted.length === 0}
            >
              <Save size={16} aria-hidden="true" />
            </button>
          </ModalHeaderAction>
        </form>

    </>
  );
}

/** The bell on the page of an investment. */
export function PriceAlertButton({ symbol, currency, price }) {
  const { priceAlerts } = usePreferences();
  const [open, setOpen] = useState(false);
  const count = priceAlerts.filter((alert) => alert.symbol === symbol).length;
  const Icon = count > 0 ? BellRing : Bell;
  return (
    <>
      <button
        type="button"
        className={`${styles.bell} ${count > 0 ? styles.bellOn : ''}`}
        aria-label={count > 0 ? `Price alerts (${count})` : 'Set a price alert'}
        onClick={() => setOpen(true)}
      >
        <Icon size={15} aria-hidden="true" />
        <span>Alert</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={`${formatSymbol(symbol)} price alert`}>
        <PriceAlertForm symbol={symbol} currency={currency} price={price} />
      </Modal>
    </>
  );
}

/** Opens a window with every price alert, where new ones can be set for any investment. */
export function ManagePriceAlerts({ holdings }) {
  const { priceAlerts } = usePreferences();
  const [open, setOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  // `quote` is undefined while it loads and null when there is none.
  const [chosen, setChosen] = useState(null);
  const [isSaved, setIsSaved] = useState(false);
  const [note, setNote] = useState('');
  const heldPrices = new Map(
    holdings.map((holding) => [quoteSymbolOf(holding), Number(holding.currentPrice)])
  );

  /** Back to an empty search and all alerts. */
  const clear = (saved) => {
    setChosen(null);
    setIsSaved(saved);
    setNote('');
  };
  const close = () => {
    setOpen(false);
    setIsSearching(false);
    clear(false);
  };

  const choose = async (item) => {
    const symbol = quoteSymbolOf(item) || item.ticker.toUpperCase();
    clear(false);
    setChosen({ symbol });
    let quote = null;
    try {
      const response = await fetch(`/api/instruments/quotes?symbols=${encodeURIComponent(symbol)}`);
      const found = response.ok ? (await response.json()).quotes?.[symbol] : null;
      if (found?.price > 0 && found.currency) quote = found;
    } catch {
      // Shown as no live price.
    }
    // Another one may have been picked meanwhile.
    setChosen((now) => (now?.symbol === symbol ? { symbol, quote } : now));
  };

  return (
    <>
      <Button size="sm" aria-label="Manage price alerts" onClick={() => setOpen(true)}>
        Manage
      </Button>
      <Modal open={open} onClose={close} title="Price alerts">
        <div className={`${styles.label} ${styles.pick}`}>
          New alert for
          <SymbolSearchModal
            inline
            open={isSearching}
            onClose={() => setIsSearching(false)}
            onSelect={choose}
          />
          {!isSearching && (
            <div className={styles.searchRow}>
              <button
                type="button"
                className={`${styles.input} ${styles.search}`}
                aria-label={chosen ? `${formatSymbol(chosen.symbol)}, search for another` : undefined}
                onClick={() => setIsSearching(true)}
              >
                <Search size={16} aria-hidden="true" />
                {chosen ? <strong>{formatSymbol(chosen.symbol)}</strong> : 'Search any stock or ETF'}
              </button>
              {chosen && (
                <button
                  type="button"
                  className={styles.clear}
                  aria-label={`Clear ${formatSymbol(chosen.symbol)}`}
                  title="Clear"
                  onClick={() => clear(false)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
        {!isSearching && chosen && !chosen.quote && (
          <p className={styles.note} role="status">
            {chosen.quote === undefined
              ? 'Getting the price…'
              : `No live price found for ${chosen.symbol}. Check the symbol, or add .TO for one listed in Toronto.`}
          </p>
        )}
        {!isSearching && chosen?.quote && (
          <PriceAlertForm
            key={chosen.symbol}
            symbol={chosen.symbol}
            currency={chosen.quote.currency}
            price={chosen.quote.price}
            onSaved={() => clear(true)}
            onNote={setNote}
          />
        )}
        {isSaved && (
          <ModalHeaderAction>
            <span role="status" className={styles.saved}>
              Saved
            </span>
          </ModalHeaderAction>
        )}
        {note && (
          <p className={styles.warning} role="status">
            {note}
          </p>
        )}
        {!isSearching && priceAlerts.length === 0 && !chosen && (
          <p className={styles.note}>You have no price alerts yet.</p>
        )}
        {/* With one chosen, the form shows its alerts. */}
        {!isSearching && (!chosen || chosen.quote === null) && (
          <PriceAlertGroups alerts={priceAlerts} priceOf={(symbol) => heldPrices.get(symbol)} />
        )}
      </Modal>
    </>
  );
}
