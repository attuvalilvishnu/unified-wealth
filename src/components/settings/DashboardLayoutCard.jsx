import Link from 'next/link';
import { Card } from '@/components/common/Card';
import { LayoutSwitch } from '@/components/dashboard/LayoutSwitch';
import { LivePricesSection } from './LivePricesSection';
import styles from './SettingsView.module.css';

export function DashboardLayoutCard() {
  return (
    <Card title="Dashboard layout">
      <div className={styles.form}>
        <LayoutSwitch />
        <p className={styles.muted}>
          The layout this device shows. Each device remembers its own, and your layouts are kept
          when you switch. To make or change one, tap the layout icon at the top of the{' '}
          <Link href="/dashboard" className={styles.inlineLink}>
            Dashboard
          </Link>
          .
        </p>
        <LivePricesSection />
      </div>
    </Card>
  );
}
