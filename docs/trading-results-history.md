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
- Intraday days use the market's own hours from the price data: half days end at the 12:55 PM
  bar, and the provider's after-close bars are left out. On the Dec 29 snapshot this moved the
  half-day sales of Nov 27 and Dec 24 and removed one V1 trade bought on an after-hours bar.
- Intraday's opening range needs all six bars from 9:30 to 9:55; V1's stop sells at the bar's
  open when the bar opens below the range low.
- Intraday V2's live paper buys fill at the first bar opening after the signal bar was first
  seen (migration 0031). Backtests do not model this.
- Intraday V2 takes each 5-minute bar in the order things happen inside it, across all
  symbols: sales at the open, buys at the open, sales during the bar, then signals at the
  close. Before, one symbol's bar was taken whole before the next symbol's, so a slot freed
  during a bar was missed by a symbol earlier in the list and used too early by a later one,
  and a daily loss known at an open still let a later symbol buy at it. On the Dec 30 snapshot
  over 60 days this moved V2 from 141 trades and -2.31% to 140 trades and -1.72%; the loss
  limit was not reached on any of those days. Saved paper days are not changed.
- Intraday V2 reads the day's recorded bar arrivals between New York midnights.

The before and after figures for each strategy are in the correction report reviewed with
these changes.
