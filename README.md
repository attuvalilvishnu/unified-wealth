# UnifiedWealth

**UnifiedWealth** is a Canadian personal wealth, portfolio tracking, contribution room, tax estimation, and investor community web application (PWA) built with **Next.js 16 (App Router)**, **React 19**, **Supabase**, and **SnapTrade**.

---

## 1. Tech Stack

| Layer | Technology | Purpose |
| --- | --- | --- |
| **Framework** | Next.js `^16.5.1` (Turbopack, Cache Components / PPR) | App Router, Server Components, API Route Handlers |
| **UI & Styling** | React `^19.3.1`, CSS Modules, `lucide-react` | Responsive mobile-first UI, dark/light themes, custom SVG charts |
| **Database & Auth** | Supabase (`@supabase/supabase-js`, `@supabase/ssr`) | Postgres with Row-Level Security (RLS), Auth, password reset, user metadata |
| **Brokerage Sync** | `snaptrade-typescript-sdk` (`^13.4.24`) | Syncs Wealthsimple, Questrade, and retail brokerage accounts, holdings, orders & balances |
| **Document & CSV Parsing** | `unpdf` (`^3.1.0`), `papaparse` (`^5.7.1`) | Extracts text from CRA / T4 / T2200 / T2202 / RRSP / FHSA PDFs and CSV statements |
| **Push Notifications** | `web-push` (`^4.0.0`) + Service Worker | VAPID Web Push alerts for new messages and newly synced deposits |
| **Background Scheduling** | GitHub Actions (`.github/workflows/auto-sync.yml`) | Triggers `/api/cron/sync` every 30 minutes even when the app is closed |
| **AI Assistant (Optional)** | Gemini / OpenAI / Anthropic / Ollama + built-in fallback | Answers portfolio questions using sanitized account/holding summaries |
| **Testing & Linting** | Vitest `^5.1.2`, Testing Library, ESLint `^10.17.0` | Unit/component tests (`npm test`) and static checks (`npm run lint`) |

---

## 2. High-Level Architecture

```mermaid
flowchart LR
  User["Browser / Mobile PWA"] -->|"HTTPS / Cookies"| NextApp["Next.js 16 App Router & API"]
  NextApp -->|"SSR & Auth / RLS"| Supabase["Supabase Auth & Postgres"]
  NextApp -->|"Live Sync"| SnapTrade["SnapTrade API (Wealthsimple, Questrade)"]
  NextApp -->|"Quotes & FX"| MarketData["Market Quotes & Bank of Canada / Frankfurter FX"]
  NextApp -->|"VAPID Web Push"| Push["Push Subscriptions (Mobile / Desktop)"]
  GHA["GitHub Actions Cron (every 30m)"] -->|"POST /api/cron/sync (CRON_SECRET)"| NextApp
```

### Data & Rendering Flow
1. **Portal Layout (`src/app/(portal)/layout.js`)**:
   - Authenticates the user via `getAuthenticatedContext()` (`src/lib/supabase/server.js`).
   - Loads user preferences (`preferred_currency`, `theme_preference`, `cra_room_overrides`, `share_portfolio_pct`), unread message counts, and SnapTrade sync status.
   - Wraps pages in `PreferencesProvider` and `AppShell` (navigation, page transitions, `AutoSyncGuard`, `BiometricLockGuard`, `IdleLogoutGuard`, `PushPromptBanner`, and `AssistantDrawer`).
2. **Server Data Loading (`src/lib/portfolio/repository.js`)**:
   - `loadPortalPortfolioData(ctx)` fetches `brokerage_connections`, `investment_accounts`, `holdings`, `manual_holdings`, `transactions`, `portfolio_snapshots`, `contribution_entries`, `csv_imports`, and the latest USD/CAD FX rate.
   - When Supabase is not configured, falls back cleanly to `src/lib/sample/portfolioSample.js`.

---

## 3. Core Mechanisms Under the Hood

### A. Brokerage Sync & Deduplication (`src/lib/snaptrade/`)
- **Live Sync (`syncSnapTradePortfolio` in `src/lib/snaptrade/sync.js`)**:
  - Fetches authorizations, accounts, positions, recent executed orders, transaction history, and balance history from SnapTrade.
  - Maps rows via `src/lib/snaptrade/mapper.js` and assigns a deterministic `dedup_hash` to every transaction so repeated syncs use `upsert(..., { onConflict: 'user_id,dedup_hash', ignoreDuplicates: true })` without creating duplicates.
- **Two-Layer Auto-Sync**:
  - **Background Cron**: `.github/workflows/auto-sync.yml` runs every **30 minutes** (`*/30 * * * *`) and calls `POST /api/cron/sync` (protected by `CRON_SECRET` and a 25-minute per-user cooldown `MIN_INTERVAL_MS`), syncing all connected users and recording daily `portfolio_snapshots`.
  - **In-App Sync**: `AutoSyncGuard` (`src/components/auth/AutoSyncGuard.jsx`) checks every 5 minutes while the tab is visible and triggers `POST /api/snaptrade/sync` whenever 15+ minutes have passed since the last sync.

### B. Portfolio Analytics, FX & Registered Room (`src/lib/portfolio/`)
- **Portfolio Summary (`calculator.js`)**: Consolidates holdings across brokerages/accounts, converts USD/CAD using `src/lib/currency/fx.js` (Bank of Canada Valet / Frankfurter with DB caching in `fx_rates`), and computes total value, cost basis, gain or loss on current holdings, and asset/currency/sector allocations.
- **Registered Contributions & CRA Room (`contributions.js`, `contributionLimits.js`, `craParser.js`)**:
  - Classifies contributions/withdrawals across **TFSA**, **RRSP** (including CRA's first-60-days rule), **FHSA**, and **RESP**.
  - Supports uploading CRA My Account PDFs (`unpdf` via `/api/contributions/parse-document`), CSVs, or manual overrides (`Add to Auto` / `Replace Auto`) reconciled against synced brokerage cashflows.
- **Automatic FX Conversion Cost Tracker (`fxConversions.js`)**:
  - Pairs automatic `FXT` (`CONVERSION - CAD/USD`) legs on the same account and date (e.g., Questrade converting CAD to USD for US ETF buys) and estimates FX spread/fees lost across **All-Time**, **This Year**, and **This Month** against the market mid-rate.
- **Dividends & Recurring Buys (`dividends.js`, `recurringPurchases.js`)**: Tracks dividend history/yield/monthly calendar and detects repeated automated `BUY` orders with funding balance checks.

### C. Canadian Tax & Refund Calculator (`src/lib/tax/`, `/tax`)
- **Multi-Slip / Receipt Parser (`t4Parser.js` + `/api/tax/parse-t4`)**: Uses `unpdf` to extract text from uploaded PDFs/TXTs and auto-detects **T4** boxes (`14, 16, 16A, 18, 20, 22, 44, 52`), **T2202** (Spouse Tuition, capped at \$5,000 federal transfer), **T2200/T777** (WFH expenses), **RRSP/T4FHSA** receipts, **Child Care** receipts, and **Charitable Donation** receipts.
- **Tax Engine (`canadianTax.js`)**: Computes 2025/2026 Federal + Provincial/Territorial tax across all 13 provinces/territories, marginal/effective rates, RRSP/FHSA tax savings, and estimated refund or balance owing.
- **Over-Contribution Alerts & Persistence**: Warns if entered or "What-If" RRSP/FHSA amounts exceed your `buildContributionRoom` limits, auto-saves drafts to `localStorage`, and syncs drafts to Supabase (`user_metadata.uwTaxDrafts`) via **Save** / **Reset**.

### D. Community & Privacy-First Allocation Sharing (`src/lib/community/`, `/community`)
- **Direct Messaging (`/api/messages`)**: Enables 1-on-1 messaging between users with unread badge counts in `TopNav`.
- **`% Only` Portfolio Sharing (`publicPortfolio.js`, `/api/community/portfolio`)**: Computes `PortfolioRingChart` weights (`holdings`, `bySector`, `byAssetClass`), `allTimeReturnPct`, and `dividendYieldPct` while stripping all dollar balances, share quantities, prices, and account IDs.

### Private Paper Trading page (`/paper-trading`)

Shows saved Interactive Brokers **paper** account history: latest values, value over time and positions. It is view-only.

- **Owner only.** Set `PAPER_TRADING_OWNER_EMAIL` to the one login that may open it. Everyone else gets "not found" and no menu item. If it is not set, the page is hidden from everyone.
- **No broker connection.** It reads the `trading` schema (`0014_trading_schema.sql`), which the separate `unifiedwealth-trading` app fills about once an hour. Row-level security also limits each user to their own rows.
- **Kept apart.** Paper values are not part of net worth, holdings, the AI assistant or community sharing.

### E. Security, Notifications & Web Push
- **Auth & Device Guards**:
  - `IdleLogoutGuard`: Tracks cross-tab activity via `localStorage` and logs out after true inactivity.
  - `BiometricLockGuard`: Optional WebAuthn (Touch ID / Face ID) lock screen.
  - `hideBalances`: Global privacy toggle masking dollar amounts across charts, tables, and activity rows.
- **Notification Bell & Web Push (`src/lib/push/sendPush.js`, `/api/notifications`)**:
  - Bell feed combines incoming messages, brokerage syncs (stamped with `last_synced_at`), CSV imports, and transactions (keyed by `created_at` so same-day activities stay unread).
  - VAPID Web Push sends background phone/desktop alerts when a new direct message arrives or when `syncSnapTradePortfolio` inserts a new recent `DEPOSIT` / `CONTRIBUTION`.

---

## 4. Project Structure

```text
src/
├── app/
│   ├── (portal)/           # Authenticated portal pages
│   │   ├── dashboard/      # Net worth, KPIs, top +/- movers, performance & allocation charts
│   │   ├── portfolio/      # Donut ring breakdown & period returns
│   │   ├── positions/      # All positions & /positions/[symbol] live chart (1D/1W/1M..MAX) + ETF look-through
│   │   ├── accounts/       # Accounts, CRA/CSV contribution room, /accounts/[accountId] cash activity
│   │   ├── transactions/   # All activity (with detail modal), Recurring Purchases, FX Conversions
│   │   ├── dividends/      # Dividend income, monthly calendar & trailing yield
│   │   ├── analyse/        # Stock & ETF comparison tool
│   │   ├── calculator/     # Compound return & dividend projection calculator
│   │   ├── tax/            # Canadian Tax & Refund Calculator (T4/receipt upload + RRSP/FHSA prefill)
│   │   ├── messages/       # Community messaging & % Only allocation comparison
│   │   └── settings/       # Theme, currency, password, biometrics, push notifications, sharing toggle
│   ├── api/                # Next.js Route Handlers (snaptrade, cron/sync, tax/parse-t4, push, messages, etc.)
│   ├── login/ register/ forgot-password/ reset-password/
├── components/             # Feature UI modules & shared common components (Modal, ActivityFeed, Charts)
└── lib/                    # Pure domain engines (portfolio, tax, snaptrade, market, push, supabase)
tests/                      # Vitest + Testing Library test suites (24 files, 97 tests)
```

---

## 5. Local Development & Verification

### 1. Environment Setup
Copy `.env.example` to `.env.local` and configure Supabase (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`), SnapTrade (`SNAPTRADE_CLIENT_ID`, `SNAPTRADE_CONSUMER_KEY`), `CRON_SECRET`, and optional VAPID / AI provider keys.

### 2. Commands
```bash
npm install        # Install dependencies
npm run dev        # Start local dev server (http://localhost:3000)
npm test           # Run Vitest suite
npm run lint       # Run ESLint
npm run build      # Build production Next.js bundle
```
