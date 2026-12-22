'use client';

import { Badge } from '@/components/common/Badge';
import { RelativeTime } from '@/components/common/RelativeTime';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { isWaitingForAccounts, WAITING_FOR_ACCOUNTS_NOTE } from '@/lib/portfolio/brokerages';
import { BrokerageNameField } from './BrokerageNameField';
import styles from './BrokerageConnectionRow.module.css';

/** One linked brokerage in Settings: its name, how it syncs, and the name it is shown as. */
export function BrokerageConnectionRow({ connection }) {
  const { brokerageLabel } = usePreferences();
  const name = connection.brokerageName;
  const shown = brokerageLabel(name);
  const connected = connection.connectionStatus === 'connected';

  return (
    <div className={styles.row}>
      <div className={styles.head}>
        <div className={styles.titles}>
          <div className={styles.nameLine}>
            <strong className={styles.name}>{shown}</strong>
            {shown !== name && <span className={styles.original}>{name}</span>}
          </div>
          <div className={styles.meta}>
            {isWaitingForAccounts(connection) ? (
              WAITING_FOR_ACCOUNTS_NOTE
            ) : (
              <>
                {connection.provider === 'snaptrade' ? 'SnapTrade' : connection.provider} · Synced{' '}
                <RelativeTime date={connection.lastSyncedAt} />
              </>
            )}
          </div>
        </div>
        <Badge tone={connected ? 'emerald' : 'neutral'} dot>
          {connected ? 'Connected' : connection.connectionStatus}
        </Badge>
      </div>
      <BrokerageNameField name={name} />
    </div>
  );
}
