# Trading signals: results history

Backtest figures for the paper-trading strategies change from day to day: the 10-year window
moves forward, the provider's hourly prices cover about the last 2 years, and methods are
sometimes corrected. This file keeps figures that differed, so a change is never lost or
overwritten. Paper trading and backtests only; no real orders.

## Swing V2B, Higher risk: two published backtests

| Seen | Yearly rate | Deepest fall | Source |
| --- | --- | --- | --- |
| Before Dec 29, 2026 | about 19.5% | about -22.9% | An earlier report; its input prices were not kept |
| Dec 29, 2026 audit | 21.14% | -19.5% | All hourly prices loaded, window from Oct 12, 2017 |

**Suspected cause, not proven.** On Dec 30, 2026 prices, the same engine gave 19.94% and
-23.2% with only GOOGL's hourly prices missing, and 19.86% and -26.8% with every stock on daily
bars only. Removing any other single stock's hourly prices moved the result by at most 0.4
points. The engine for V2A, V2B and V2C did not change between the two reports. The earlier
report's prices were not kept, so which prices were missing that day cannot be shown.

**Why it could happen.** Until Dec 30, 2026, a failed hourly price load fell back to daily bars
for that stock without saying so, and the result was cached for a day as if complete. Since
then a failed hourly load marks the result incomplete, names the stocks, and is read again
within the hour.

## Method corrections, Dec 30, 2026

- Yearly rates by calendar time, (end / start)^(365.25 / calendar days) - 1, for every Swing
  summary; earlier they counted price bars. Total returns are unchanged.
- The comparison table's backtests share one window, from Oct 24, 2017.
- V2D's 5-session recovery window is enforced on every session, and a confirmed entry that
  cannot buy at its open is cancelled with the reason.

The before and after figures for each strategy are in the correction report reviewed with
these changes.
