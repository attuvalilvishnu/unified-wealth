import Link from 'next/link';
import { hasMarketPrice } from '@/lib/portfolio/planAccounts';

/** The market page of a holding (/positions/…), or null for a group plan's fund, which has none. */
export const positionHref = (ticker) =>
  ticker && hasMarketPrice(ticker) ? `/positions/${encodeURIComponent(ticker)}` : null;

/**
 * A link to a holding's market page. A group plan's fund (GROUP-…) has no market page, so it is
 * the same content in a plain element instead (`as`, a div by default), with the same class.
 */
export function PositionLink({ ticker, as: Plain = 'div', children, ...props }) {
  const href = positionHref(ticker);
  if (!href) {
    const { className, title, style } = props;
    return (
      <Plain className={className} title={title} style={style}>
        {children}
      </Plain>
    );
  }
  return (
    <Link href={href} {...props}>
      {children}
    </Link>
  );
}
