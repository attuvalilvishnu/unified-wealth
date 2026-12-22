'use client';

import { useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { MAX_BROKERAGE_LABEL } from '@/lib/portfolio/brokerageLabels';
import styles from './BrokerageNameField.module.css';

/**
 * The name shown for one brokerage everywhere: its real name until the member changes it.
 * Saved when the field is left or Enter is pressed. The reset button goes back to the real
 * name, as does saving it blank or with the real name.
 */
export function BrokerageNameField({ name }) {
  const { brokerageLabels, setBrokerageLabels } = usePreferences();
  const shown = brokerageLabels[name] || name;
  const isOwn = shown !== name;
  const [field, setField] = useState({ shown, draft: shown });
  const [state, setState] = useState('idle');
  // Saved elsewhere (another tab, a reload): show that (adjusted while rendering).
  if (field.shown !== shown) setField({ shown, draft: shown });

  const saveAs = async (next) => {
    const draft = next.trim() || name;
    if (draft === shown) {
      setField((prev) => ({ ...prev, draft: shown }));
      return;
    }
    setState('saving');
    try {
      // The real name is kept as no own name at all.
      await setBrokerageLabels({ ...brokerageLabels, [name]: draft === name ? '' : draft });
      setState('saved');
    } catch {
      setState('failed');
    }
  };

  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={`brokerage-name-${name}`}>
        Show as
      </label>
      <div className={styles.inputWrap}>
        <input
          id={`brokerage-name-${name}`}
          className={styles.input}
          value={field.draft}
          aria-label={`Name shown for ${name}`}
          maxLength={MAX_BROKERAGE_LABEL}
          onChange={(event) => {
            setState('idle');
            setField((prev) => ({ ...prev, draft: event.target.value }));
          }}
          onBlur={() => saveAs(field.draft)}
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        />
        {isOwn && (
          <button
            type="button"
            className={styles.reset}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => saveAs(name)}
            aria-label={`Use original name (${name})`}
            title={`Use original name (${name})`}
          >
            <RotateCcw size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      <span className={styles.note} role="status">
        {state === 'saving' && 'Saving…'}
        {state === 'saved' && (
          <>
            <Check size={13} aria-hidden="true" /> Saved
          </>
        )}
        {state === 'failed' && <span className={styles.failed}>Could not save</span>}
      </span>
    </div>
  );
}
