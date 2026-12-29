'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/common/Button';
import { GoogleLogo } from '@/components/auth/GoogleLogo';
import { createClient } from '@/lib/supabase/client';
import { markSignedIn } from '@/lib/auth/biometric';
import { getSupabaseConfig } from '@/lib/supabase/config';
import styles from './AuthForm.module.css';

/** Signs in or registers with Google. Shows nothing until Google is turned on in Supabase. */
export function GoogleSignIn({ onError }) {
  const [isOn, setIsOn] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const { url, anonKey, configured } = getSupabaseConfig();
    if (!configured) return undefined;
    fetch(`${url}/auth/v1/settings`, { headers: { apikey: anonKey } })
      .then((res) => (res.ok ? res.json() : null))
      .then((settings) => {
        if (active) setIsOn(settings?.external?.google === true);
      })
      .catch(() => {});
    // Coming back from Google with the back button shows the page as it was left.
    const onShow = () => setBusy(false);
    window.addEventListener('pageshow', onShow);
    return () => {
      active = false;
      window.removeEventListener('pageshow', onShow);
    };
  }, []);

  if (!isOn) return null;

  const handleClick = async () => {
    onError('');
    setBusy(true);
    window.sessionStorage.setItem('uw_prompt_biometric', '1');
    markSignedIn();
    const { error } = await createClient().auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        queryParams: { prompt: 'select_account' },
      },
    });
    if (error) {
      setBusy(false);
      onError(error.message);
    }
  };

  return (
    <>
      <div className={styles.divider}>or</div>
      <Button type="button" variant="secondary" disabled={busy} onClick={handleClick}>
        <GoogleLogo />
        <span>{busy ? 'Opening Google…' : 'Continue with Google'}</span>
      </Button>
    </>
  );
}
