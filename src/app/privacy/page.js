import Link from 'next/link';
import styles from './privacy.module.css';

export const metadata = {
  title: 'Privacy policy — UnifiedWealth',
  description: 'What UnifiedWealth stores, why, and who it is shared with.',
};

const CONTACT = 'unifiedwealth.app@gmail.com';

export default function PrivacyPage() {
  return (
    <main className={styles.page}>
      <Link href="/login" className={styles.back}>
        UnifiedWealth
      </Link>
      <h1>Privacy policy</h1>
      <p className={styles.muted}>Last updated December 21, 2026</p>

      <p>
        UnifiedWealth shows your investments from different brokerages in one place. This page
        explains what it stores, why, and who else handles it. We do not sell your data, and there
        are no ads or advertising trackers.
      </p>

      <h2>What we store</h2>
      <ul>
        <li>
          <strong>Your account:</strong> email address, display name, and a protected form of your
          password if you use one.
        </li>
        <li>
          <strong>Google sign-in:</strong> if you use it, Google gives us your name, email address
          and profile picture. We use these only to sign you in, set up your account and show your
          picture in the app, to you and to the person who runs it. We cannot see your Google password, emails, contacts or files.
        </li>
        <li>
          <strong>Your investments:</strong> accounts, balances, holdings and transactions from the
          brokerages you connect, the files you import, and what you type in.
        </li>
        <li>
          <strong>Contributions and tax documents:</strong> CRA documents and T4 slips are read to
          find the amounts, and the files themselves are not kept. The contribution amounts you save
          are stored with your account. Tax calculator drafts stay in your browser.
        </li>
        <li>
          <strong>Your choices and messages:</strong> settings, watchlist, price alerts, and the
          messages you send in Community.
        </li>
        <li>
          <strong>Notifications:</strong> if you turn them on, the address your device gives us to
          send them to.
        </li>
      </ul>
      <p>
        We use this to show your portfolio, send the notifications you ask for, and keep your
        account working. Cookies and browser storage keep you signed in and remember your choices.
      </p>

      <h2>Your brokerage login</h2>
      <p>
        Brokerages are connected through SnapTrade, with read-only access. You sign in on
        SnapTrade&apos;s or your brokerage&apos;s page, so we never see your brokerage password.
        UnifiedWealth cannot trade or move your money.
      </p>

      <h2>What other members can see</h2>
      <p>
        Members who are signed in can see your display name, a partly hidden email address, and what
        your portfolio is made of in percentages. Sharing percentages is on when you join. You can
        turn it off in Settings. Dollar totals are hidden unless you choose to show them.
      </p>

      <h2>Who helps us run the app</h2>
      <ul>
        <li>
          <strong>Supabase</strong> stores the data and handles sign-in, and <strong>Vercel</strong>{' '}
          hosts the website.
        </li>
        <li>
          <strong>SnapTrade</strong> connects your brokerages.
        </li>
        <li>
          <strong>Google</strong> handles Google sign-in and delivers our emails.
        </li>
        <li>
          <strong>AI providers:</strong> when you ask the AI a question, your question and your
          portfolio details, such as accounts, holdings and amounts, may be sent to an AI provider
          like Google, OpenAI or Anthropic to write the answer. If you do not use the AI, nothing is
          sent to them.
        </li>
        <li>
          <strong>Market data and logo services</strong> receive the symbols of investments to return
          prices and logos, not your name or how much you own.
        </li>
        <li>
          <strong>Your browser&apos;s notification service</strong>, such as Apple&apos;s or
          Google&apos;s, delivers notifications.
        </li>
      </ul>
      <p>These companies may handle data outside Canada. We may also share data if the law requires it.</p>

      <h2>Keeping and deleting your data</h2>
      <p>
        We keep your data while you have an account. Disconnecting a brokerage stops new updates, but
        what was already imported stays. You can ask for your account and everything in it to be
        deleted in Settings; see <Link href="/delete-account">how to delete your account</Link>. To
        get a copy of your data or correct it, email us from the address you signed up with.
      </p>
      <p>
        Connections to the app are encrypted, and each member&apos;s financial records are kept
        separate from other members&apos;. No online service can promise perfect security.
      </p>

      <h2>Changes and questions</h2>
      <p>
        If this policy changes, we will update this page and its date. For any question, write to{' '}
        <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
      </p>
    </main>
  );
}
