import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { BrokerageTabs } from '@/components/common/BrokerageTabs';
import { BrokerageNameField } from '@/components/settings/BrokerageNameField';
import { formatAccountBrokerLabel } from '@/lib/portfolio/accountLabel';
import { labelBrokerage, normalizeBrokerageLabels } from '@/lib/portfolio/brokerageLabels';

describe('Own names for brokerages', () => {
  it('keeps only real, short names', () => {
    expect(
      normalizeBrokerageLabels({
        'Interactive Brokers': '  IBKR ',
        Questrade: '',
        Wealthsimple: 'Wealthsimple',
        Other: 'x'.repeat(80),
      }),
    ).toEqual({ 'Interactive Brokers': 'IBKR', Other: 'x'.repeat(40) });
    expect(normalizeBrokerageLabels(['IBKR'])).toEqual({});
    expect(labelBrokerage({ Questrade: 'QT' }, 'Questrade')).toBe('QT');
    expect(labelBrokerage({ Questrade: 'QT' }, 'Wealthsimple')).toBe('Wealthsimple');
  });

  it('shows the own name on tabs and labels, and filters by the real one', () => {
    const onChange = vi.fn();
    render(
      <PreferencesProvider
        initialCurrency="CAD"
        initialTheme="dark"
        initialUser={{ brokerageLabels: { 'Interactive Brokers': 'IBKR' } }}
      >
        <BrokerageTabs
          brokerages={['Questrade', 'Interactive Brokers']}
          value="ALL"
          onChange={onChange}
        />
      </PreferencesProvider>,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'IBKR' }));
    expect(onChange).toHaveBeenCalledWith('Interactive Brokers');
    expect(
      formatAccountBrokerLabel({ brokerageName: 'Interactive Brokers', accountType: 'TFSA' }, (n) =>
        labelBrokerage({ 'Interactive Brokers': 'IBKR' }, n),
      ),
    ).toBe('IBKR - TFSA');
  });

  it('saves a name from Settings, and the tabs follow it', async () => {
    const fetchMock = vi.fn(async (_url, init) => ({
      ok: true,
      json: async () => ({ brokerageLabels: JSON.parse(init.body).brokerageLabels }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark" initialUser={{ id: 'u1' }}>
        <BrokerageNameField name="Interactive Brokers" />
        <BrokerageTabs
          brokerages={['Questrade', 'Interactive Brokers']}
          value="ALL"
          onChange={() => {}}
        />
      </PreferencesProvider>,
    );
    const input = screen.getByLabelText('Name shown for Interactive Brokers');
    // The real name is in the box until it is changed, and there is nothing to go back to.
    expect(input).toHaveValue('Interactive Brokers');
    expect(screen.queryByRole('button', { name: /Use original name/ })).toBeNull();
    fireEvent.change(input, { target: { value: 'IBKR' } });
    await act(async () => fireEvent.blur(input));

    const body = JSON.parse(fetchMock.mock.calls.at(-1)[1].body);
    expect(body).toEqual({ brokerageLabels: { 'Interactive Brokers': 'IBKR' } });
    expect(screen.getByRole('tab', { name: 'IBKR' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    expect(
      screen.getByRole('button', { name: 'Use original name (Interactive Brokers)' }),
    ).toBeInTheDocument();

    await act(async () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Use original name (Interactive Brokers)' }),
      ),
    );
    expect(JSON.parse(fetchMock.mock.calls.at(-1)[1].body)).toEqual({ brokerageLabels: {} });
    expect(input).toHaveValue('Interactive Brokers');
    expect(screen.getByRole('tab', { name: 'Interactive Brokers' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Use original name/ })).toBeNull();
    vi.unstubAllGlobals();
  });
});
