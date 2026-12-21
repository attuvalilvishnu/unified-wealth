import Link from 'next/link';
import { Card } from '@/components/common/Card';
import { LayoutSwitch } from '@/components/dashboard/LayoutSwitch';
import styles from './SettingsView.module.css';

export function DashboardLayoutCard() {
  return (
    <Card title="Dashboard layout">
      <div className={styles.form}>
        <LayoutSwitch />
        <p className={styles.muted}>
          Your own layout is kept when you switch to Default. To move or hide sections, tap the
          layout icon at the top of the{' '}
          <Link href="/dashboard" className={styles.inlineLink}>
            Dashboard
          </Link>
          .
        </p>
      </div>
    </Card>
  );
}
