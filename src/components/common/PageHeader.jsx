import { Badge } from '@/components/common/Badge';
import styles from './PageHeader.module.css';

/** The title at the top of a page, with its buttons and controls on the right. */
/** `titleAction` sits at the right end of the title line, on a phone too (e.g. an icon button). */
/** `compact`: on a phone the controls sit at the end of the subtitle line, not on a line of their own. */
export function PageHeader({
  title,
  subtitle,
  isSample = false,
  badge,
  titleAction,
  className = '',
  compact = false,
  children,
}) {
  return (
    <header className={`${styles.header} ${compact ? styles.compact : ''} ${className}`}>
      <div className={`${styles.text} ${titleAction ? styles.textFull : ''}`}>
        <div className={styles.titleRow}>
          <h1 className={styles.title}>{title}</h1>
          {isSample && <Badge tone="amber">Sample data</Badge>}
          {badge}
          {titleAction && <div className={styles.titleAction}>{titleAction}</div>}
        </div>
        {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
      </div>
      {children && <div className={styles.actions}>{children}</div>}
    </header>
  );
}
