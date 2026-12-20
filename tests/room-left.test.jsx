import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RoomLeft } from '@/components/common/RoomLeft';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';

const room = [
  { accountType: 'RRSP', year: 2026, limit: 30000, remaining: 20000, overContributed: 0 },
  { accountType: 'TFSA', year: 2026, limit: 7000, remaining: 0, overContributed: 250 },
  { accountType: 'FHSA', year: 2026, limit: null, remaining: null, overContributed: 0 },
];

describe('Contribution room left', () => {
  it('shows the room, warns when over it and asks for a CRA document when unknown', () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <RoomLeft
          room={room}
          accounts={[{ accountType: 'Spousal RRSP' }, { accountType: 'TFSA' }, { accountType: 'FHSA' }]}
        />
      </PreferencesProvider>
    );
    expect(screen.getByRole('link', { name: /RRSP room left/ })).toHaveTextContent('$20,000.00');
    const tfsa = screen.getByRole('link', { name: /TFSA room left/ });
    expect(tfsa).toHaveTextContent('$250.00 over');
    expect(tfsa).toHaveTextContent('Over your limit');
    expect(screen.getByRole('link', { name: /FHSA room left/ })).toHaveAttribute(
      'href',
      '/accounts?action=cra'
    );
  });

  it('leaves out types the user has no account for', () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <RoomLeft room={room} accounts={[{ accountType: 'RRSP' }]} />
      </PreferencesProvider>
    );
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
});
