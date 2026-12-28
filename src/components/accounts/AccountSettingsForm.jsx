'use client';

import { useId, useState, useTransition } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useRefreshPages } from '@/lib/hooks/useRefreshPages';
import { Save } from 'lucide-react';
import { ModalHeaderAction } from '@/components/common/Modal';
import { isSavingsAccount } from '@/lib/portfolio/accountLabel';
import styles from './AccountSettingsForm.module.css';

const USES = [
  ['trading', 'Trading'],
  ['cash', 'Cash only'],
];

async function patch(url, body) {
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('Could not save. Please try again.');
  return res.json().catch(() => ({}));
}

/**
 * What the account is used for and its name. One Save for both sits in the header of the
 * window this form is in.
 * `name` is the name shown now. Sample accounts are only renamed on the page, by `onSampleRename`.
 */
export function AccountSettingsForm({
  account,
  name,
  investedAccountIds,
  isSample = false,
  onSampleRename,
}) {
  const refreshPages = useRefreshPages();
  const router = useRouter();
  const pathname = usePathname();
  const formId = useId();
  const [pickedUse, setPickedUse] = useState(null);
  const [nameDraft, setNameDraft] = useState(name);
  const [saving, setSaving] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [message, setMessage] = useState(null);

  const hasInvestments = investedAccountIds.has(account.id);
  const use =
    (!hasInvestments && pickedUse) ||
    (isSavingsAccount(account, investedAccountIds) ? 'cash' : 'trading');
  // A use that was only guessed from the name is saved too, so a new name cannot change it.
  const useChanged = !isSample && !hasInvestments && use !== account.accountUse;
  const nickname = nameDraft.trim().slice(0, 60) || null;
  const nameChanged = nickname !== name;
  const busy = saving || refreshing;

  const save = async (event) => {
    event.preventDefault();
    if (busy) return;
    setMessage(null);
    if (isSample) {
      onSampleRename?.(nickname);
      return;
    }
    setSaving(true);
    try {
      if (useChanged) await patch('/api/accounts/use', { accountId: account.id, use });
      if (nameChanged) {
        const saved = await patch('/api/accounts/nickname', { accountId: account.id, nickname });
        // An account of holdings added by hand is known by its name: its page moves with it
        const movedTo = saved?.account?.id;
        let path = pathname || '';
        try {
          path = decodeURIComponent(path);
        } catch {
          // Kept as it is
        }
        if (movedTo && movedTo !== account.id && path === `/accounts/${account.id}`) {
          router.replace(`/accounts/${encodeURIComponent(movedTo)}`);
        }
      }
      setMessage({ text: 'Saved' });
    } catch (err) {
      setMessage({ text: err?.message, isError: true });
    } finally {
      setSaving(false);
      // Reloads this page and drops the copies kept of the others, which show the old values.
      startTransition(() => refreshPages());
    }
  };

  return (
    <form id={formId} className={styles.form} onSubmit={save}>
      {!isSample && (
        <div className={styles.field}>
          <div className={styles.row}>
            <span className={styles.label}>Account use</span>
            <div className={styles.switch} role="group" aria-label="Account use">
              {USES.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={use === value}
                  disabled={busy || hasInvestments}
                  className={`${styles.option} ${use === value ? styles.active : ''}`}
                  onClick={() => {
                    setPickedUse(value);
                    setMessage(null);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <p className={styles.note}>
            {hasInvestments
              ? 'This account holds investments, so it is for trading.'
              : use === 'cash'
                ? 'Its cash is left out of "Available to trade".'
                : 'Its cash counts as available to trade.'}
          </p>
        </div>
      )}

      <div className={styles.field}>
        <label className={styles.label} htmlFor="account-display-name">
          Display name
        </label>
        <input
          id="account-display-name"
          type="text"
          className={styles.input}
          value={nameDraft}
          onChange={(event) => {
            setNameDraft(event.target.value);
            setMessage(null);
          }}
          maxLength={60}
        />
        <p className={styles.note}>Leave blank to use the default account name.</p>
      </div>

      {message?.isError && (
        <p className={styles.error} role="alert">
          {message.text}
        </p>
      )}

      <ModalHeaderAction>
        <span role="status" className={styles.saved}>
          {busy ? 'Saving…' : message && !message.isError ? message.text : ''}
        </span>
        <button
          type="submit"
          form={formId}
          className={styles.save}
          disabled={busy || !(useChanged || nameChanged)}
          aria-label="Save"
          title="Save"
        >
          <Save size={16} aria-hidden="true" />
        </button>
      </ModalHeaderAction>
    </form>
  );
}
