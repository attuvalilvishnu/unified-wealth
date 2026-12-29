'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { Eye, EyeOff } from 'lucide-react';
import { GoogleSignIn } from '@/components/auth/GoogleSignIn';
import { Button } from '@/components/common/Button';
import { createClient } from '@/lib/supabase/client';
import { markSignedIn } from '@/lib/auth/biometric';
import styles from '@/components/auth/AuthForm.module.css';

const noopSubscribe = () => () => {};
const getNoticeSnapshot = () => {
  const params = new URLSearchParams(window.location.search);
  if (params.get('reason') === 'idle') return 'You were signed out due to inactivity.';
  // Google was cancelled, or a link from an email is used up or too old.
  return params.get('error') ? 'That sign-in did not finish. Please try again.' : '';
};
const getNoticeServerSnapshot = () => '';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const notice = useSyncExternalStore(noopSubscribe, getNoticeSnapshot, getNoticeServerSnapshot);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const supabase = createClient();
    if (!supabase) {
      setError('Supabase environment variables are not configured yet. Check .env.local.');
      return;
    }

    setLoading(true);
    const { error: authError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    setLoading(false);

    if (authError) {
      setError(authError.message);
      return;
    }

    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem('uw_prompt_biometric', '1');
      markSignedIn();
    }
    window.location.href = '/dashboard';
  };

  return (
    <div className={styles.authPage}>
      <main className={styles.authCard}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path
                d="M4 16L9.5 10.5L13.5 14.5L20 7"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span>UnifiedWealth</span>
        </div>

        <div>
          <h1 className={styles.heading}>Sign in</h1>
          <p className={styles.sub}>Access your unified portfolio.</p>
        </div>

        <form className={styles.form} method="post" onSubmit={handleSubmit}>
          <label className={styles.field} htmlFor="login-email">
            <span className={styles.label}>Email</span>
            <input
              id="login-email"
              type="email"
              name="email"
              required
              autoComplete="username"
              className={styles.input}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </label>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="login-password">
              Password
            </label>
            <div className={styles.passwordWrap}>
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                name="password"
                required
                autoComplete="current-password"
                className={`${styles.input} ${styles.passwordInput}`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
              <button
                type="button"
                className={styles.passwordToggle}
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {notice && !error && (
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{notice}</div>
          )}
          {error && <div className={styles.error}>{error}</div>}

          <Button type="submit" variant="solid" disabled={loading}>
            {loading ? 'Signing in…' : 'Sign in'}
          </Button>
          <GoogleSignIn onError={setError} />
        </form>

        <div className={styles.footerLinks}>
          <Link href="/forgot-password" className={styles.link}>
            Forgot password?
          </Link>
          <span>
            New here?{' '}
            <Link href="/register" className={styles.link}>
              Create account
            </Link>
          </span>
        </div>
        <Link href="/privacy" className={styles.privacy}>
          Privacy policy
        </Link>
      </main>
    </div>
  );
}
