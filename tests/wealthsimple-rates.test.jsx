import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreferencesProvider, usePreferences } from '@/components/layout/PreferencesContext';
import { WEALTHSIMPLE_PLANS } from '@/lib/portfolio/wealthsimplePlan';

const row = (account, rates) =>
  `<p>calculated daily and paid monthly directly into your ${account} account. Rates are subject to change.</p>` +
  rates.map((r) => `<td><span>${r}<!-- -->%</span></td>`).join('');
const pricing = (savings = ['2.5', '2.75', '2.75'], chequing = ['0.5', '1', '1']) =>
  `<script>var x="9%"</script><tr><th>Chequing benefit</th><th>core</th><th>premium</th><th>generation</th></tr>` +
  row('chequing', chequing) + row('savings', savings);
const registered = (premium = '2.25', core = '1.25') =>
  `<div>Interest</div><p>Generation &amp; Premium clients: ${premium}%</p><p>Core clients: ${core}%</p>`;

describe('Daily Wealthsimple rates', () => {
  let load;
  const serve = (pricingPage, registeredPage, status = 200) =>
    vi.stubGlobal('fetch', vi.fn(async (url) =>
      new Response(String(url).includes('pricing') ? pricingPage : registeredPage, { status })
    ));
  beforeEach(async () => {
    vi.resetModules();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    ({ loadWealthsimpleRates: load } = await import('@/lib/market/wealthsimpleRates'));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reads the rates of every plan and keeps the pages for a day', async () => {
    serve(pricing(), registered());
    expect(await load()).toEqual({
      live: true,
      plans: {
        core: { label: 'Core', registered: 1.25, savings: 2.5, chequing: 0.5 },
        premium: { label: 'Premium', registered: 2.25, savings: 2.75, chequing: 1 },
        generation: { label: 'Generation', registered: 2.25, savings: 2.75, chequing: 1 },
      },
    });
    expect(fetch.mock.calls[0][1].next).toEqual({ revalidate: 86400 });
  });

  it.each([
    ['a blocked request', () => serve('', '', 403)],
    ['a redesigned page', () => serve('<p>New page</p>', registered())],
    ['rates in an impossible order', () => serve(pricing(['3', '2', '2']), registered())],
    ['a rate that is far too high', () => serve(pricing(['2', '30', '30']), registered())],
    ['a missing registered rate', () => serve(pricing(), '<p>Up to 2.5%</p>')],
  ])('uses the built-in rates after %s, without asking again at once', async (_, arrange) => {
    arrange();
    expect(await load()).toEqual({ live: false, plans: WEALTHSIMPLE_PLANS });
    const calls = fetch.mock.calls.length;
    await load();
    expect(fetch.mock.calls).toHaveLength(calls);
  });
});

describe('When the published rates change', () => {
  afterEach(() => vi.unstubAllGlobals());
  const Plan = () => <p>{usePreferences().wealthsimplePlan?.ratesKey || 'none'}</p>;
  const renderPlan = (ratesKey, live = true) =>
    render(
      <PreferencesProvider
        initialUser={{ id: 'u', wealthsimplePlan: { plan: 'premium', setOn: '2026-01-01', ratesKey } }}
        wealthsimpleRates={{ plans: WEALTHSIMPLE_PLANS, live }}
      >
        <Plan />
      </PreferencesProvider>
    );
  const planSaves = () => fetch.mock.calls.filter(([, o]) => o.body.includes('wealthsimplePlan'));

  it('saves the plan again once so the new rates count from today', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      Response.json({ wealthsimplePlan: { plan: 'premium', setOn: '2026-06-01', ratesKey: '2.5/3/1.25' } })
    ));
    renderPlan('2.75/3/1.25');
    expect(await screen.findByText('2.5/3/1.25')).toBeInTheDocument();
    expect(planSaves()).toHaveLength(1);
  });

  it('does not repeat a failed save, or save without live or changed rates', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({}, { status: 500 })));
    renderPlan('2.75/3/1.25').rerender(<p>done</p>);
    await waitFor(() => expect(planSaves()).toHaveLength(1));
    renderPlan('2.5/3/1.25');
    renderPlan('2.75/3/1.25', false);
    expect(planSaves()).toHaveLength(1);
  });
});
