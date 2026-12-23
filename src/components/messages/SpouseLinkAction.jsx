'use client';

import { useState } from 'react';
import { Check, HeartHandshake } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { useSpouseLink } from '@/components/tax/useSpouseLink';
import styles from './MessagesClient.module.css';

/**
 * Filing taxes together, from a person's chat in Community: ask them to link as spouses, accept
 * their ask, or end it. Nothing is shared until the other person accepts.
 */
export function SpouseLinkAction({ peer }) {
  const spouse = useSpouseLink();
  const [confirm, setConfirm] = useState(null); // 'ask' | 'end'
  if (!spouse.available || !peer) return null;

  const { link } = spouse;
  const withPeer = link && link.spouseId === peer.id;
  // Linked or waiting with someone else: nothing to offer for this person
  if (link && !withPeer) return null;

  const name = peer.displayName || 'them';
  const close = () => setConfirm(null);
  const run = async (action) => {
    if (await action()) close();
  };

  let control;
  if (!link) {
    control = (
      <Button variant="ghost" size="sm" onClick={() => setConfirm('ask')}>
        <HeartHandshake size={14} aria-hidden="true" /> Link as spouse
      </Button>
    );
  } else if (link.status === 'accepted') {
    control = (
      <button type="button" className={styles.spouseBadge} onClick={() => setConfirm('end')} title="Filing taxes together">
        <Check size={13} aria-hidden="true" /> Spouse
      </button>
    );
  } else if (link.role === 'asked') {
    control = (
      <Button variant="ghost" size="sm" onClick={() => setConfirm('end')}>
        Ask sent
      </Button>
    );
  } else {
    control = (
      <span className={styles.spouseAsk}>
        <Button variant="primary" size="sm" disabled={spouse.busy} onClick={() => run(spouse.accept)}>
          Accept as spouse
        </Button>
        <Button variant="ghost" size="sm" disabled={spouse.busy} onClick={() => setConfirm('end')}>
          Decline
        </Button>
      </span>
    );
  }

  const ending =
    link?.status === 'accepted'
      ? { title: `Unlink from ${name}?`, text: 'Your tax pages stop using each other’s numbers. Either of you can link again later.', action: 'Unlink' }
      : link?.role === 'asked'
        ? { title: 'Withdraw your ask?', text: `${name} won’t be asked any more.`, action: 'Withdraw' }
        : { title: `Decline ${name}’s ask?`, text: 'Nothing is shared. They can ask again later.', action: 'Decline' };

  return (
    <>
      {control}
      <Modal open={Boolean(confirm)} onClose={close} title={confirm === 'ask' ? `Link with ${name} as spouses?` : ending.title}>
        <div className={styles.confirm}>
          {confirm === 'ask' ? (
            <>
              <p>
                For filing taxes together. Once {name} accepts, each of your Tax pages reads the other’s saved tax numbers
                (income, deductions and slip totals), so each return can use the other’s net income for the spouse
                amount and the child benefit.
              </p>
              <p>Nothing is shared until they accept. Either of you can unlink at any time.</p>
            </>
          ) : (
            <p>{ending.text}</p>
          )}
          {spouse.error && (
            <p className={styles.confirmError} role="alert">
              {spouse.error}
            </p>
          )}
          <div className={styles.confirmActions}>
            <Button onClick={close}>Cancel</Button>
            {confirm === 'ask' ? (
              <Button variant="primary" disabled={spouse.busy} onClick={() => run(() => spouse.ask(peer.id))}>
                Send the ask
              </Button>
            ) : (
              <Button variant="danger" disabled={spouse.busy} onClick={() => run(spouse.end)}>
                {ending.action}
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
