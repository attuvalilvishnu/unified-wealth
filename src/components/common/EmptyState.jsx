import styles from './EmptyState.module.css';

export function EmptyState({ icon, title, description, actions }) {
  return (
    <div className={styles.empty}>
      {icon && <div className={styles.iconWrap}>{icon}</div>}
      <h3 className={styles.title}>{title}</h3>
      {description && <p className={styles.description}>{description}</p>}
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
