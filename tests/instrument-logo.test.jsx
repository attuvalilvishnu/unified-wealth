import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InstrumentLogo, getCandidateLogoUrls } from '@/components/common/InstrumentLogo';

describe('InstrumentLogo', () => {
  it('renders dark monogram by default and tries external URLs when enabled', () => {
    const { container: defaultContainer } = render(
      <InstrumentLogo symbol="XEQT.TO" assetType="ETF" securityName="iShares Core Equity" />
    );
    expect(defaultContainer.querySelector('img')).toBeNull();
    expect(screen.getByText('XEQT')).toBeInTheDocument();

    const { container } = render(
      <InstrumentLogo
        symbol="XEQT.TO"
        assetType="ETF"
        securityName="iShares Core Equity"
        useExternalLogo
      />
    );

    const img1 = container.querySelector('img');
    expect(img1).toHaveAttribute('src', 'https://logoapi.sh/ticker/XEQT.TO.svg');

    fireEvent.error(img1);
    const img2 = container.querySelector('img');
    expect(img2).toHaveAttribute('src', 'https://logoapi.sh/ticker/XEQT.svg');

    fireEvent.error(img2);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getAllByText('XEQT').length).toBeGreaterThanOrEqual(1);
  });

  it('skips external requests for cash and currency symbols including CASH.TO', () => {
    expect(getCandidateLogoUrls('CASH', 'Cash')).toEqual([]);
    expect(getCandidateLogoUrls('CASH.TO')).toEqual([]);
    expect(getCandidateLogoUrls('CAD')).toEqual([]);
    expect(getCandidateLogoUrls('USD')).toEqual([]);

    const { container } = render(<InstrumentLogo symbol="CASH.TO" />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('CASH')).toBeInTheDocument();
  });

  it('strips quote currency pair for crypto symbols', () => {
    expect(getCandidateLogoUrls('BTC-CAD', 'Crypto')).toEqual([
      'https://logoapi.sh/crypto/BTC.svg',
    ]);
    expect(getCandidateLogoUrls('ETH/USD', 'Crypto')).toEqual([
      'https://logoapi.sh/crypto/ETH.svg',
    ]);
  });
});
