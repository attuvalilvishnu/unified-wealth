'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Link2, Mail, Search, Sparkles, UserCheck, Users } from 'lucide-react';
import { GoogleLogo } from '@/components/auth/GoogleLogo';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { PillSwitch } from '@/components/common/PillSwitch';
import { RelativeTime } from '@/components/common/RelativeTime';
import { AdminSchedule } from './AdminSchedule';
import { ProfilePicture } from '@/components/layout/ProfilePicture';
import { DELETION_REQUEST_EVENT } from '@/lib/account/deleteAccount';
import { formatShortDate } from '@/utils/format';
import styles from './AdminView.module.css';

const WEEK = 7 * 86400000;
const REFRESH_GAP_MS = 10000;

const initialsOf = (text) =>
  text
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');

const SIGN_IN_WAYS = {
  email: ['Email', () => <Mail size={13} strokeWidth={2.2} />],
  google: ['Google', () => <GoogleLogo size={13} />],
};
const STATUS = {
  connected: ['emerald', 'Working'],
  waiting: ['amber', 'Waiting for accounts'],
  needs_reauth: ['amber', 'Needs reconnect'],
  error: ['red', 'Error'],
  disconnected: ['neutral', 'Disconnected'],
};

const FILTERS = [
  ['all', 'All'],
  ['active', 'Active'],
  ['brokerage', 'Brokerage'],
  ['unconfirmed', 'Not confirmed'],
];
const DELETION_FILTER = ['deletion', 'Asked to delete'];
const BROKER_FILTER = ['broker', 'Asks for broker'];

const isActive = (member, now) =>
  Boolean(member.lastSignInAt) && now - new Date(member.lastSignInAt).getTime() < WEEK;

const MATCHES = {
  all: () => true,
  active: isActive,
  brokerage: (member) => member.brokerages.length > 0,
  unconfirmed: (member) => !member.isConfirmed,
  deletion: (member) => Boolean(member.deletionRequestedAt),
  broker: (member) => member.brokerAccess === 'requested',
};

/** Approves or declines a member's request to link a brokerage. */
function BrokerAccess({ member, onAnswered }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [access, setAccess] = useState(member.brokerAccess);

  const answer = async (approve) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/members/${member.id}/broker-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approve }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not save that.');
      setAccess(body.access);
      onAnswered?.(member, body.access);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (access === 'approved') return <Badge tone="emerald">Broker approved</Badge>;
  return (
    <div className={styles.deletion}>
      <Badge tone={access === 'declined' ? 'neutral' : 'amber'} dot>
        {access === 'declined'
          ? 'Broker declined'
          : `Asks to link a broker · ${formatShortDate(member.brokerAccessAt)}`}
      </Badge>
      <Button variant="primary" size="sm" disabled={busy} onClick={() => answer(true)}>
        Approve
      </Button>
      {access !== 'declined' && (
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => answer(false)}>
          Decline
        </Button>
      )}
      {error && (
        <span className={styles.deleteError} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/** Deletes a member who asked for it, after a second click. */
function DeleteMember({ member, isSelf, onDeleted }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/members/${member.id}`, { method: 'DELETE' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not delete the account.');
      onDeleted(member);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className={styles.deletion}>
      <Badge tone="red" dot>
        Asked to delete · {formatShortDate(member.deletionRequestedAt)}
      </Badge>
      {isSelf ? (
        // The admin's own account is not deleted from here.
        <span className={styles.selfNote}>That is you: cancel it in Settings.</span>
      ) : confirming ? (
        <>
          <Button variant="danger" size="sm" disabled={busy} onClick={remove}>
            {busy ? 'Deleting…' : 'Delete for good'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => setConfirming(false)}
          >
            Cancel
          </Button>
        </>
      ) : (
        <Button variant="secondary" size="sm" onClick={() => setConfirming(true)}>
          Delete account
        </Button>
      )}
      {error && (
        <span className={styles.deleteError} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

function StatTile({ icon: Icon, tone, label, value, detail }) {
  return (
    <div className={styles.stat}>
      <span className={`${styles.statIcon} ${styles[tone]}`} aria-hidden="true">
        <Icon size={16} strokeWidth={2.2} />
      </span>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
      <span className={styles.statDetail}>{detail}</span>
    </div>
  );
}

function MemberRow({ member, now, isSelf, onDeleted, onAnswered }) {
  const active = isActive(member, now);
  return (
    <li className={styles.member}>
      <div className={styles.person}>
        <span className={styles.avatar}>
          <ProfilePicture
            src={member.pictureUrl}
            initials={initialsOf(member.name || member.email)}
          />
          {active && <span className={styles.onlineDot} title="Signed in this week" />}
        </span>
        <div className={styles.who}>
          <strong className={styles.name}>{member.name || member.email}</strong>
          {member.name && <span className={styles.email}>{member.email}</span>}
          <span className={styles.dates}>
            Joined {formatShortDate(member.createdAt)}
            <span className={styles.sep} aria-hidden="true">
              ·
            </span>
            Last sign-in{' '}
            {member.lastSignInAt ? <RelativeTime date={member.lastSignInAt} /> : 'never'}
          </span>
        </div>
      </div>
      <div className={styles.tags}>
        {member.deletionRequestedAt && (
          <DeleteMember member={member} isSelf={isSelf} onDeleted={onDeleted} />
        )}
        {member.brokerAccess && member.brokerages.length === 0 && (
          <BrokerAccess member={member} onAnswered={onAnswered} />
        )}
        {!member.isConfirmed && <Badge tone="amber">Email not confirmed</Badge>}
        {member.brokerages.map((brokerage, index) => {
          const [tone, label] = STATUS[brokerage.status] || ['neutral', brokerage.status];
          return (
            <Badge key={`${brokerage.name}-${index}`} tone={tone} dot>
              {brokerage.name} · {label}
            </Badge>
          );
        })}
        {member.aiQuestions > 0 && (
          <Badge tone="blue">
            {member.aiQuestions} AI {member.aiQuestions === 1 ? 'question' : 'questions'}
          </Badge>
        )}
      </div>
      <div className={styles.signIn} role="group" aria-label="Signs in with">
        {member.signInWith.map((way) => {
          const [name, Icon] = SIGN_IN_WAYS[way] || [];
          return Icon ? (
            <span key={way} className={styles.way} role="img" aria-label={name} title={name}>
              <Icon />
            </span>
          ) : (
            <Badge key={way}>{way}</Badge>
          );
        })}
      </div>
    </li>
  );
}

export function AdminView({ overview, schedule = null, selfId = null }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [now] = useState(() => Date.now());
  const [deletedIds, setDeletedIds] = useState([]);
  const router = useRouter();

  // A copy kept from an earlier visit can miss a new request: fetch it again.
  const loadedAt = overview?.loadedAt;
  useEffect(() => {
    if (loadedAt && Date.now() - loadedAt > 5000) router.refresh();
  }, [loadedAt, router]);

  // Fetch again when a request changes in Settings over this page, or on coming back to the
  // window (another tab or device may have changed one), at most every 10 seconds.
  useEffect(() => {
    let last = Date.now();
    const again = (force) => {
      if (!force && Date.now() - last < REFRESH_GAP_MS) return;
      last = Date.now();
      router.refresh();
    };
    const onRequest = () => again(true);
    const onBack = () => {
      if (document.visibilityState === 'visible') again(false);
    };
    window.addEventListener(DELETION_REQUEST_EVENT, onRequest);
    window.addEventListener('focus', onBack);
    document.addEventListener('visibilitychange', onBack);
    return () => {
      window.removeEventListener(DELETION_REQUEST_EVENT, onRequest);
      window.removeEventListener('focus', onBack);
      document.removeEventListener('visibilitychange', onBack);
    };
  }, [router]);

  const members = useMemo(
    () => overview?.members.filter((member) => !deletedIds.includes(member.id)),
    [overview, deletedIds],
  );
  const [deletedNote, setDeletedNote] = useState('');
  const onDeleted = (member) => {
    setDeletedIds((ids) => [...ids, member.id]);
    setDeletedNote(`Deleted ${member.name || member.email}'s account and everything in it.`);
    // The totals are worked out on the server.
    router.refresh();
  };
  const deletionCount = members?.filter(MATCHES.deletion).length || 0;
  const brokerCount = members?.filter(MATCHES.broker).length || 0;
  const filters = [
    ...FILTERS,
    ...(brokerCount > 0 ? [BROKER_FILTER] : []),
    ...(deletionCount > 0 ? [DELETION_FILTER] : []),
  ];
  // The totals and the count of open requests are worked out on the server.
  const onAnswered = () => router.refresh();
  const shown = useMemo(() => {
    if (!members) return [];
    const text = query.trim().toLowerCase();
    return members.filter(
      (member) =>
        MATCHES[filter](member, now) &&
        (!text || `${member.name || ''} ${member.email}`.toLowerCase().includes(text)),
    );
  }, [members, query, filter, now]);

  if (!overview) {
    return (
      <div className={styles.page}>
        <PageHeader title="Admin" />
        <Card>
          <p className={styles.muted}>Could not load the members. Refresh the page to try again.</p>
        </Card>
      </div>
    );
  }

  const { totals } = overview;
  const stats = [
    {
      icon: Users,
      tone: 'emerald',
      label: 'Members',
      value: totals.members,
      detail: `${totals.newThisWeek} new this week`,
    },
    {
      icon: UserCheck,
      tone: 'blue',
      label: 'Signed in this week',
      value: totals.signedInThisWeek,
      detail: 'Last sign-in in 7 days',
    },
    {
      icon: Link2,
      tone: 'amber',
      label: 'Brokerages connected',
      value: totals.brokerageConnections,
      detail: `${totals.withBrokerage} ${totals.withBrokerage === 1 ? 'member' : 'members'}`,
    },
    {
      icon: Sparkles,
      tone: 'purple',
      label: 'AI questions',
      value: totals.aiQuestions,
      detail: 'This month',
    },
  ];

  return (
    <div className={styles.page}>
      <PageHeader title="Admin" />
      <dl className={styles.stats}>
        {stats.map((stat) => (
          <StatTile key={stat.label} {...stat} />
        ))}
      </dl>

      <Card
        title="Members"
        subtitle="Last signed in first. Balances and holdings are never shown here."
      >
        {deletedNote && (
          <p className={styles.done} role="status">
            {deletedNote}
          </p>
        )}
        {deletionCount > 0 && (
          <p className={styles.notice} role="status">
            {deletionCount === 1
              ? '1 member asked for their account to be deleted.'
              : `${deletionCount} members asked for their accounts to be deleted.`}{' '}
            <button type="button" onClick={() => setFilter('deletion')}>
              Show
            </button>
          </p>
        )}
        {brokerCount > 0 && (
          <p className={styles.notice} role="status">
            {brokerCount === 1
              ? '1 member asks to link a brokerage.'
              : `${brokerCount} members ask to link a brokerage.`}{' '}
            <button type="button" onClick={() => setFilter('broker')}>
              Show
            </button>
          </p>
        )}
        <div className={styles.toolbar}>
          <label className={styles.search}>
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by name or email"
              aria-label="Search members"
            />
          </label>
          <div className={styles.filters}>
            <PillSwitch label="Show" value={filter} options={filters} onChange={setFilter} />
          </div>
          <span className={styles.count}>
            {shown.length === members.length
              ? `${members.length} ${members.length === 1 ? 'member' : 'members'}`
              : `${shown.length} of ${members.length}`}
          </span>
        </div>

        {shown.length > 0 ? (
          <ul className={styles.list}>
            {shown.map((member) => (
              <MemberRow
                key={member.id}
                member={member}
                now={now}
                isSelf={member.id === selfId}
                onDeleted={onDeleted}
                onAnswered={onAnswered}
              />
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>No members match.</p>
        )}
      </Card>

      {schedule && <AdminSchedule {...schedule} />}
    </div>
  );
}
