'use client';

import { useMemo, useState } from 'react';
import { Link2, Mail, Search, Sparkles, UserCheck, Users } from 'lucide-react';
import { GoogleLogo } from '@/components/auth/GoogleLogo';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { PillSwitch } from '@/components/common/PillSwitch';
import { RelativeTime } from '@/components/common/RelativeTime';
import { ProfilePicture } from '@/components/layout/ProfilePicture';
import { formatShortDate } from '@/utils/format';
import styles from './AdminView.module.css';

const WEEK = 7 * 86400000;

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

const isActive = (member, now) =>
  Boolean(member.lastSignInAt) && now - new Date(member.lastSignInAt).getTime() < WEEK;

const MATCHES = {
  all: () => true,
  active: isActive,
  brokerage: (member) => member.brokerages.length > 0,
  unconfirmed: (member) => !member.isConfirmed,
};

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

function MemberRow({ member, now }) {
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

export function AdminView({ overview }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [now] = useState(() => Date.now());

  const members = overview?.members;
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
          <PillSwitch label="Show" value={filter} options={FILTERS} onChange={setFilter} />
          <span className={styles.count}>
            {shown.length === members.length
              ? `${members.length} ${members.length === 1 ? 'member' : 'members'}`
              : `${shown.length} of ${members.length}`}
          </span>
        </div>

        {shown.length > 0 ? (
          <ul className={styles.list}>
            {shown.map((member) => (
              <MemberRow key={member.id} member={member} now={now} />
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>No members match.</p>
        )}
      </Card>
    </div>
  );
}
