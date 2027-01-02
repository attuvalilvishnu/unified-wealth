import { fireEvent, screen } from '@testing-library/react';

// The Portfolio page opens on Overview; Holdings is its other view. The choice is kept in the
// browser and in the address (#holdings), so each test starts from Overview.
export function resetPortfolioView() {
  window.localStorage.removeItem('uw_portfolio_view_v1');
  window.history.replaceState(null, '', window.location.pathname);
}

// Picks a view by its tab ("Overview" or "Holdings", with its count after it)
export function showPortfolioView(name) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
}
