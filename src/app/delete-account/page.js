import Link from 'next/link';
import styles from '../privacy/privacy.module.css';

export const metadata = {
  title: 'Delete your account — UnifiedWealth',
  description: 'How to ask for your UnifiedWealth account and its data to be deleted.',
};

const CONTACT = 'unifiedwealth.app@gmail.com';

export default function DeleteAccountPage() {
  return (
    <main className={styles.page}>
      <Link href="/login" className={styles.back}>
        UnifiedWealth
      </Link>
      <h1>Delete your account</h1>

      <h2>In the app</h2>
      <ol>
        <li>Sign in and open Settings (your picture at the top right, then Settings).</li>
        <li>At the bottom, under Delete account, choose Request account deletion and confirm.</li>
      </ol>
      <p>
        Your account is deleted within a few days, and no later than 30 days. Until then you can
        cancel the request in the same place.
      </p>

      <h2>Without signing in</h2>
      <p>
        Email <a href={`mailto:${CONTACT}`}>{CONTACT}</a> from the address you signed up with and
        ask for your account to be deleted.
      </p>

      <h2>What is deleted</h2>
      <ul>
        <li>Your sign-in, profile and settings</li>
        <li>Your brokerage links, including at SnapTrade, which connects the brokerages</li>
        <li>Imported accounts, holdings, transactions, statements and tax documents</li>
        <li>Your messages, watchlist, alerts and notification settings</li>
      </ul>
      <p>
        Nothing is kept afterwards. Your accounts at the brokerages themselves are not affected. See
        the <Link href="/privacy">privacy policy</Link> for more.
      </p>
    </main>
  );
}
