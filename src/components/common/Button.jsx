import styles from './Button.module.css';

export function Button({
  variant = 'secondary',
  size = 'md',
  pill = false,
  type = 'button',
  className = '',
  children,
  ...props
}) {
  const classes = [
    styles.btn,
    styles[variant] || styles.secondary,
    size === 'sm' ? styles.sm : '',
    pill ? styles.pill : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button type={type} className={classes} {...props}>
      {children}
    </button>
  );
}
