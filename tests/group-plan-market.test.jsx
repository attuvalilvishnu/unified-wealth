import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { PositionLink, positionHref } from '@/components/common/PositionLink';
import { quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { hasMarketPrice } from '@/lib/portfolio/planAccounts';

it('a group plan fund has no market price, page or quote', () => {
  expect(hasMarketPrice('GROUP-RPP-1234')).toBe(false);
  expect(hasMarketPrice('group-rrsp-9')).toBe(false);
  expect(hasMarketPrice('XEQT.TO')).toBe(true);
  expect(positionHref('GROUP-RPP-1234')).toBeNull();
  expect(positionHref('VFV.TO')).toBe('/positions/VFV.TO');
  expect(quoteSymbolOf({ ticker: 'GROUP-SRRSP-77', assetType: 'Mutual Fund' })).toBeNull();
  expect(quoteSymbolOf({ ticker: 'vfv.to', assetType: 'ETF' })).toBe('VFV.TO');
});

it('shows a group plan fund as plain text and a stock as a link', () => {
  render(
    <>
      <PositionLink ticker="GROUP-RPP-1234" className="row">
        Pension fund
      </PositionLink>
      <PositionLink ticker="XEQT.TO" className="row">
        XEQT
      </PositionLink>
    </>
  );
  expect(screen.getByText('Pension fund').closest('a')).toBeNull();
  expect(screen.getByText('Pension fund')).toHaveClass('row');
  expect(screen.getByText('XEQT').closest('a')).toHaveAttribute('href', '/positions/XEQT.TO');
});
