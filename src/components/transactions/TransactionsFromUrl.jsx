'use client';

import { useSearchParams } from 'next/navigation';
import { TransactionsView } from './TransactionsView';

/**
 * The Transactions page with the filters from its address (?accountId=…&tab=…). They are read
 * here, in the browser, so the server part does not depend on the address and the menu link
 * can load it ahead. A new address starts the filters over.
 */
export function TransactionsFromUrl(props) {
  const params = useSearchParams();
  const read = (name) => params?.get(name) || undefined;
  const filters = {
    initialAccountId: read('accountId'),
    initialAccountType: read('accountType'),
    initialBrokerage: read('brokerage'),
    initialActivity: read('activity'),
    initialTab: read('tab'),
  };
  const key = Object.values(filters).filter(Boolean).join('|') || 'all';
  return <TransactionsView key={key} {...props} {...filters} />;
}
