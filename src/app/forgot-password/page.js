'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { Button } from '@/components/common/Button';
import { createClient } from '@/lib/supabase/client';
import styles from '@/components/auth/AuthForm.module.css';

const noopSubscribe = () => () => {};
const getLinkInvalidSnapshot = () =>
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('error') === 'link_invalid';
const getLinkInvalidServerSnapshot = () => false;

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const isLinkInvalid = useSyncExternalStore(
    noopSubscribe,
    getLinkInvalidSnapshot,
    getLinkInvalidServerSnapshot
  );
  const linkInvalidNotice =
    !error && isLinkInvalid
      ? 'That reset link expired or was opened in a different browser. Request a new link here and open it in this same browser.'
      : '';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');

    const supabase = createClient();
    if (!supabase) {
      setError('Supabase environment variables are not configured yet.');
      return;
    }

    setLoading(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
    });
    setLoading(false);

    if (resetError) {
      setError(resetError.message);
      return;
    }

    setMessage('If an account exists for that email, a password reset link has been sent.');
  };

  return (
    <div className={styles.authPage}>
      <main className={styles.authCard}>
        <div>
          <h1 className={styles.heading}>Reset password</h1>
          <p className={styles.sub}>Enter your email to receive a secure password reset link.</p>
        </div>

        <form className={styles.form} onSubmit={handleSubmit}>
          <label className={styles.field}>
            <span className={styles.label}>Email</span>
            <input
              type="email"
              required
              className={styles.input}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </label>

          {(error || linkInvalidNotice) && (
            <div className={styles.error}>{error || linkInvalidNotice}</div>
          )}
          {message && <div className={styles.success}>{message}</div>}

          <Button type="submit" variant="solid" disabled={loading}>
            {loading ? 'Sending…' : 'Send reset link'}
          </Button>
        </form>

        <div className={styles.footerLinks}>
          <Link href="/login" className={styles.link}>
            Back to sign in
          </Link>
        </div>
      </main>
    </div>
  );
}
