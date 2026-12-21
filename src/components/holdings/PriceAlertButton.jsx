'use client';

import { useState } from 'react';
import { Bell, BellRing, X } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { describePriceAlert } from '@/lib/portfolio/priceAlerts';
import { getExistingPushSubscription, subscribeToPush } from '@/lib/push/client';
import { formatCurrency, formatPercent, formatSymbol } from '@/utils/format';
import styles from './PriceAlertButton.module.css';

const STEPS = [-10, -5, 5, 10];

/** Sets a one-time notification for when an investment reaches a price. */
export function PriceAlertButton({ symbol, currency, price }) {
  const { priceAlerts, addPriceAlert, removePriceAlert } = usePreferences();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const alerts = priceAlerts.filter((alert) => alert.symbol === symbol);
  const name = formatSymbol(symbol);
  const wanted = Number(target);
  const isValid = wanted > 0;
  const change = isValid ? (wanted / price - 1) * 100 : null;
  const decimals = price < 1 ? 6 : 2;

  const run = async (action) => {
    setError('');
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
      // Without notifications on this device, nothing would arrive here.
      if (!(await getExistingPushSubscription())) {
        const result = await subscribeToPush();
        if (!result.ok) throw new Error(result.reason);
      }
      await addPriceAlert({ symbol, currency, price: wanted });
      setTarget('');
    });
  };

  const Icon = alerts.length > 0 ? BellRing : Bell;
  return (
    <>
      <button
        type="button"
        className={`${styles.bell} ${alerts.length > 0 ? styles.bellOn : ''}`}
        aria-label={alerts.length > 0 ? `Price alerts (${alerts.length})` : 'Set a price alert'}
        title="Price alert"
        onClick={() => setOpen(true)}
      >
        <Icon size={16} aria-hidden="true" />
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title={`${name} price alert`}>
        <form className={styles.form} onSubmit={save}>
          <p className={styles.now}>
            Now {formatCurrency(price, currency)} {currency}
          </p>
          <div className={styles.steps}>
            {STEPS.map((step) => (
              <button
                key={step}
                type="button"
                className={styles.step}
                onClick={() => setTarget((price * (1 + step / 100)).toFixed(decimals))}
              >
                {formatPercent(step, { signed: true, decimals: 0 })}
              </button>
            ))}
          </div>
          <label className={styles.label}>
            Tell me when it reaches ({currency})
            <input
              className={styles.input}
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              placeholder={price.toFixed(decimals)}
            />
          </label>
          <p className={styles.note}>
            {change === null
              ? 'You get one notification, usually within half an hour.'
              : `A ${change < 0 ? 'drop' : 'rise'} of ${Math.abs(change).toFixed(1)}% from now.`}
          </p>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" disabled={busy || !isValid}>
            {busy ? 'Saving…' : 'Set alert'}
          </Button>
        </form>

        {alerts.length > 0 && (
          <ul className={styles.list} aria-label="Your price alerts">
            {alerts.map((alert) => (
              <li key={alert.id}>
                <span>
                  {name} {describePriceAlert(alert)}
                </span>
                <button
                  type="button"
                  className={styles.remove}
                  disabled={busy}
                  aria-label={`Remove the alert ${describePriceAlert(alert)}`}
                  onClick={() => run(() => removePriceAlert(alert.id))}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </>
  );
}
