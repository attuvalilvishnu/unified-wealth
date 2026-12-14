# UnifiedWealth

UnifiedWealth is a responsive personal investment portfolio management web application built with **Next.js (App Router)**, **JavaScript**, **CSS Modules**, **Supabase (PostgreSQL + Auth + RLS)**, **SnapTrade**, and **PapaParse**.

It consolidates accounts, holdings, cash balances, and activity across **Questrade**, **Wealthsimple**, **CSV statement imports**, and **manually entered investments** with strict **CAD/USD** currency separation and conversion.

---

## Key Features

- **Unified Portfolio Dashboard (`/dashboard`)**:
  - Total portfolio value in **CAD** and **USD**, invested capital, cash balance, and unrealized gains/losses (only computed for positions with reliable cost basis).
  - Interactive portfolio performance chart (`1M`, `3M`, `6M`, `1Y`, `ALL`) over stored daily snapshots (`portfolio_snapshots`), distinguishing total portfolio growth from net deposits/withdrawals.
  - Allocation donut chart by **Asset Class**, **Brokerage**, and **Currency**, plus top holdings and sync status.
- **Holdings Management (`/holdings`)**:
  - Search, sort, and filter by brokerage, account, currency (`CAD`/`USD`), and asset type.
  - Add and delete manual holdings (`/api/holdings/manual`) with mobile card and desktop table layouts.
- **Accounts & Brokerage Connections (`/accounts`)**:
  - Read-only **SnapTrade** brokerage integration (`SNAPTRADE_MODE=personal` default, or `commercial`), supporting connection portal redirects, syncing accounts/balances/positions/transactions, re-authentication handling, and disconnection.
- **CSV Import Pipeline (`/api/csv/preview`, `/api/csv/import`, `/api/csv/history`)**:
  - Client file checks + server-side **PapaParse** parsing and validation (2 MB / 5,000-row limits).
  - Auto-detects Questrade and Wealthsimple holdings/transactions CSV formats, previews valid/duplicate/invalid rows before import, prevents double-counting SnapTrade-synced accounts (`409` guard), and records audit logs in `csv_imports`.
- **CAD / USD FX Management (`src/lib/currency/fx.js`)**:
  - Fetches live `USD -> CAD` rates from **Bank of Canada Valet API** with **Frankfurter** fallback and caches daily rates in `fx_rates`. Never silently merges CAD and USD when conversion rates are unavailable.
- **Authentication & Security**:
  - Supabase Auth (`/login`, `/register`, `/forgot-password`, `/reset-password`, `/auth/callback`) with route protection in `src/proxy.js`.
  - PostgreSQL **Row Level Security (RLS)** on every user-owned table in `supabase/migrations/0001_initial_schema.sql`.
  - Server-only secrets, sliding-window API rate limiting (`src/lib/validation/rateLimit.js`), and HTTP security headers in `next.config.mjs`.

---

## Project Structure

```text
src/
  app/
    (portal)/          # Protected pages: dashboard, holdings, accounts, transactions, settings
    api/               # Route handlers: health, portfolio, profile, auth, snaptrade, csv, holdings/manual
    auth/callback/     # Supabase OAuth/recovery code exchange
    login/, register/, forgot-password/, reset-password/
  components/          # CSS-Module UI components & live client wrappers
  lib/
    currency/          # Live & cached USD/CAD FX service
    csv/               # PapaParse preset detection, validation & deduplication
    portfolio/         # Calculation engine, snapshots, and Supabase data repository
    sample/            # Realistic sample portfolio for unconfigured local preview
    snaptrade/         # SnapTrade SDK client, mappers, and sync orchestration
    supabase/          # Browser, SSR server, and server-only admin clients
    validation/        # Sliding-window rate limiter
  styles/              # CSS custom properties (dark default + light theme tokens)
  utils/               # Currency, quantity, percentage, and date formatters
supabase/
  migrations/          # SQL schema & RLS policies
tests/                 # Vitest + React Testing Library unit and integration tests
```

---

## Local Development Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

Populate `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

SNAPTRADE_MODE=personal
SNAPTRADE_CLIENT_ID=your-snaptrade-client-id
SNAPTRADE_CONSUMER_KEY=your-snaptrade-consumer-key
SNAPTRADE_OWNER_EMAIL=you@example.com

FX_API_KEY=
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

> **Local Sample Mode:** If `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are left blank, the portal renders in read-only sample preview mode using `src/lib/sample/portfolioSample.js`.

### 3. Apply the Supabase database migration

In your Supabase project **SQL Editor** (or via Supabase CLI), run:

```text
supabase/migrations/0001_initial_schema.sql
```

This creates all 9 tables (`profiles`, `brokerage_connections`, `investment_accounts`, `holdings`, `transactions`, `manual_holdings`, `portfolio_snapshots`, `fx_rates`, `csv_imports`), triggers, indexes, and RLS policies.

In **Supabase Auth -> URL Configuration**, add:
- Site URL: `http://localhost:3000` (and your production Vercel URL)
- Redirect URLs: `http://localhost:3000/auth/callback` (and `https://your-domain.vercel.app/auth/callback`)

### 4. Run the application

```bash
npm run dev
```

Open `http://localhost:3000`.

---

## Testing & Verification

```bash
npm test      # Run Vitest unit, integration, RLS, and UI component tests
npm run lint  # Run ESLint
npm run build # Validate production Next.js build
```

All tests use mocked SDKs/providers and never require live brokerage credentials.

---

## Production Deployment (GitHub + Vercel + Supabase)

1. **GitHub**: Push this repository to a **private GitHub repository** (`.env.local` is excluded by `.gitignore`).
2. **Supabase (Hosted PostgreSQL)**:
   - Run `supabase/migrations/0001_initial_schema.sql` on your production Supabase project.
   - Configure production Auth Redirect URLs (`https://<your-vercel-domain>/auth/callback`).
3. **Vercel**:
   - Import the private GitHub repository into Vercel (Framework Preset: **Next.js**).
   - Add all environment variables from `.env.example` in **Vercel Project Settings -> Environment Variables** (`SUPABASE_SERVICE_ROLE_KEY`, `SNAPTRADE_CLIENT_ID`, and `SNAPTRADE_CONSUMER_KEY` must never use `NEXT_PUBLIC_`).
   - Set `NEXT_PUBLIC_APP_URL` to your production `https://...` URL.
   - Deploy and verify `GET /api/health` returns `{ "ok": true, "service": "unified-wealth" }`.
4. **Monitoring**:
   - Monitor Vercel Function logs and `/api/health` uptime checks; SnapTrade/Supabase errors return structured status codes (`401`, `403`, `409`, `429`, `502`, `503`) without leaking server secrets.
