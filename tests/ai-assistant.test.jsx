import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { buildAiPortfolioContext } from '@/lib/ai/portfolioContext';
import {
  answerFromLocalPortfolioEngine,
  getConfiguredAiProvider,
} from '@/lib/ai/agent';
import { AssistantDrawer } from '@/components/assistant/AssistantDrawer';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';

const SAMPLE_DATA = {
  isSample: false,
  fxRate: { rate: 1.4 },
  accounts: [
    {
      id: 'acc-tfsa',
      brokerageName: 'Wealthsimple',
      accountName: 'TFSA',
      accountType: 'TFSA',
      currency: 'CAD',
      cashBalance: 250.5,
      totalBalance: 10250.5,
    },
  ],
  holdings: [
    {
      id: 'h-xeqt',
      accountId: 'acc-tfsa',
      brokerageName: 'Wealthsimple',
      accountName: 'TFSA',
      accountType: 'TFSA',
      ticker: 'XEQT.TO',
      name: 'iShares Core Equity ETF',
      quantity: 100,
      averageCost: 30,
      currentPrice: 35,
      currency: 'CAD',
      marketValue: 3500,
      unrealizedPnl: 500,
    },
  ],
  transactions: [
    {
      id: 'tx-1',
      accountId: 'acc-tfsa',
      accountName: 'TFSA',
      brokerageName: 'Wealthsimple',
      transactionDate: '2026-02-10',
      transactionType: 'CONTRIBUTION',
      totalAmount: 2000,
      currency: 'CAD',
      description: 'Deposit',
    },
    {
      id: 'tx-2',
      accountId: 'acc-tfsa',
      accountName: 'TFSA',
      brokerageName: 'Wealthsimple',
      transactionDate: '2026-03-15',
      transactionType: 'DIVIDEND',
      ticker: 'XEQT.TO',
      totalAmount: 42.5,
      currency: 'CAD',
      description: 'Dividend payout',
    },
  ],
  snapshots: [],
  contributionEntries: [],
};

describe('AI Portfolio Context & Agent', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OLLAMA_BASE_URL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('builds structured portfolio context with holdings, cash, and dividends', () => {
    const ctx = buildAiPortfolioContext(SAMPLE_DATA, { displayCurrency: 'CAD' });
    expect(ctx.displayCurrency).toBe('CAD');
    expect(ctx.totals.totalCash).toBe(250.5);
    expect(ctx.holdings[0].ticker).toBe('XEQT.TO');
    expect(ctx.dividends.totalEarnedAllTime).toBe(42.5);
    expect(ctx.contributions.find((c) => c.accountType === 'TFSA')?.contributedThisYear).toBe(2000);
  });

  it('detects configured provider or falls back to builtin', () => {
    expect(getConfiguredAiProvider().provider).toBe('builtin');
    process.env.GEMINI_API_KEY = 'test-key';
    expect(getConfiguredAiProvider().provider).toBe('gemini');
  });

  it('answers portfolio, contribution, and dividend queries via built-in engine', () => {
    const ctx = buildAiPortfolioContext(SAMPLE_DATA, { displayCurrency: 'CAD' });
    const roomAnswer = answerFromLocalPortfolioEngine('How much TFSA room left?', ctx);
    expect(roomAnswer).toContain('TFSA');
    expect(roomAnswer).toContain('$2,000.00 CAD');

    const divAnswer = answerFromLocalPortfolioEngine('What are my dividends?', ctx);
    expect(divAnswer).toContain('$42.50 CAD');
  });

  it('renders AssistantDrawer button and opens dialog with starter prompts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ label: 'Portfolio Query Engine' }),
      })
    );

    render(
      <PreferencesProvider initialUser={{ showAiButton: true }}>
        <AssistantDrawer />
      </PreferencesProvider>
    );

    const openBtn = screen.getByRole('button', { name: 'Open AI Portfolio Assistant' });
    fireEvent.click(openBtn);

    expect(await screen.findByRole('dialog', { name: 'UnifiedWealth AI Assistant' })).toBeInTheDocument();
    expect(screen.getByText('What is my total portfolio value and top holdings?')).toBeInTheDocument();
  });
});
