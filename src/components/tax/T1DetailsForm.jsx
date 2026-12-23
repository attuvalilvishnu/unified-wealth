'use client';

import { useEffect, useState } from 'react';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { ArrowLeft, ArrowRight, Check, Loader2, SkipForward } from 'lucide-react';
import { ModalHeaderButton } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { PROVINCES } from '@/lib/tax/canadianTax';
import {
  cleanPersonal,
  cleanSin,
  formatSin,
  keepSessionSin,
  MARITAL_STATUSES,
  namesFrom,
  sessionSin,
  sinLooksValid,
} from '@/lib/tax/t1Personal';
import styles from './T1DetailsForm.module.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');
const daysIn = (year, month) => new Date(Number(year) || 2000, Number(month), 0).getDate();

/**
 * Date of birth as Year, Month and Day lists: quicker than a calendar for a year long ago. Gives
 * 'YYYY-MM-DD' once all three are picked, else ''.
 */
function BirthDate({ value, onChange, taxYear }) {
  const [initYear = '', initMonth = '', initDay = ''] = value ? value.split('-') : [];
  const [parts, setParts] = useState({ year: initYear, month: initMonth, day: initDay });
  const years = Array.from({ length: 111 }, (_, i) => Number(taxYear) - i);
  const days = parts.month ? daysIn(parts.year, parts.month) : 31;
  const pick = (key) => (value) => {
    const next = { ...parts, [key]: value };
    // A day past the month's end (like 31 for April) moves back to its last day.
    if (next.day && next.month && Number(next.day) > daysIn(next.year, next.month)) next.day = pad(daysIn(next.year, next.month));
    setParts(next);
    onChange(next.year && next.month && next.day ? `${next.year}-${next.month}-${next.day}` : '');
  };
  return (
    <fieldset className={styles.date}>
      <legend>Date of birth</legend>
      <div className={styles.dateParts}>
        <FilterPillDropdown
          fullWidth
          align="left"
          ariaLabel="Year of birth"
          value={parts.year}
          isActive={false}
          options={[{ value: '', label: 'Year' }, ...years.map((year) => ({ value: String(year), label: String(year) }))]}
          onChange={pick('year')}
        />
        <FilterPillDropdown
          fullWidth
          align="left"
          ariaLabel="Month of birth"
          value={parts.month}
          isActive={false}
          options={[{ value: '', label: 'Month' }, ...MONTHS.map((name, i) => ({ value: pad(i + 1), label: name }))]}
          onChange={pick('month')}
        />
        <FilterPillDropdown
          fullWidth
          ariaLabel="Day of birth"
          value={parts.day}
          isActive={false}
          options={[{ value: '', label: 'Day' }, ...Array.from({ length: days }, (_, i) => ({ value: pad(i + 1), label: String(i + 1) }))]}
          onChange={pick('day')}
        />
      </div>
    </fieldset>
  );
}

/**
 * Step 1 of the T1 for one year: name, SIN, date of birth, address and marital status. Saved for
 * the year with the account when asked; the SIN only with the member's OK, else on this device
 * until the browser closes.
 */
export function T1DetailsForm({ taxYear, onDone, onBack, onSkip }) {
  const { user } = usePreferences() || {};
  const [form, setForm] = useState(null);
  // What the form started with, to tell whether anything changed.
  const [start, setStart] = useState(null);
  const [saveForYear, setSaveForYear] = useState(true);
  const [saveSin, setSaveSin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      let saved = {};
      try {
        const res = await fetch(`/api/tax/personal?year=${taxYear}`);
        if (res.ok) saved = (await res.json()).details || {};
      } catch {
        // Start empty
      }
      if (stopped) return;
      const sin = saved.sin || sessionSin(taxYear);
      setSaveSin(Boolean(saved.sin));
      const first = { ...namesFrom(user?.displayName), ...saved, sin: formatSin(sin) || '' };
      setForm(first);
      setStart({ details: JSON.stringify(cleanPersonal(first)), saveSin: Boolean(saved.sin), saved: Object.keys(saved).length > 0 });
    };
    load();
    return () => {
      stopped = true;
    };
  }, [taxYear, user?.displayName]);

  if (!form) return <p className={styles.loading}>Loading your details…</p>;

  const set = (key) => (event) => setForm((before) => ({ ...before, [key]: event.target.value }));
  const sinTyped = String(form.sin || '').replace(/\D/g, '');
  // Nothing new to save: not saved before, or changed, or the SIN choice changed.
  const changed =
    !start?.saved || JSON.stringify(cleanPersonal(form)) !== start.details || saveSin !== start.saveSin;
  const saving = saveForYear && changed;
  const sinWrong = sinTyped.length > 0 && !sinLooksValid(sinTyped);

  const submit = async (event) => {
    event.preventDefault();
    if (sinWrong) {
      setError('That SIN doesn’t look right: check the 9 digits, or leave it blank.');
      return;
    }
    setBusy(true);
    setError('');
    const details = cleanPersonal({ ...form, sin: cleanSin(form.sin) });
    try {
      if (saving) {
        const res = await fetch('/api/tax/personal', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ year: taxYear, details, saveSin: saveSin && Boolean(details.sin) }),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save your details.');
      }
      // Not saved with the account: kept on this device until the browser closes.
      keepSessionSin(taxYear, saveForYear && saveSin ? '' : details.sin);
      onDone(details);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form id="t1-details-form" className={styles.form} onSubmit={submit} aria-label={`Your details for ${taxYear}`}>
      {/* Back and Save & continue sit in the window's header, beside Close. */}
      <ModalHeaderButton label="Back" onClick={onBack} disabled={busy}>
        <ArrowLeft size={18} aria-hidden="true" />
      </ModalHeaderButton>
      {/* Without details: Step 1 stays blank, to fill in by hand. Nothing is saved. */}
      <ModalHeaderButton label="Skip details" onClick={onSkip} disabled={busy}>
        <SkipForward size={18} aria-hidden="true" />
      </ModalHeaderButton>
      {/* Green tick only when there is something to save; else a plain arrow on to the preview. */}
      <ModalHeaderButton
        label={saving ? 'Save and continue' : 'Continue'}
        type="submit"
        form="t1-details-form"
        className={saving ? styles.go : ''}
        disabled={busy}
      >
        {busy ? (
          <Loader2 size={18} className={styles.spin} aria-hidden="true" />
        ) : saving ? (
          <Check size={18} aria-hidden="true" />
        ) : (
          <ArrowRight size={18} aria-hidden="true" />
        )}
      </ModalHeaderButton>
      <p className={styles.intro}>Step 1 of the T1. Leave anything blank to write it in yourself, or skip it.</p>
      <div className={styles.grid}>
        <label>
          <span>First name and initial</span>
          <input value={form.firstName || ''} onChange={set('firstName')} autoComplete="given-name" maxLength={120} />
        </label>
        <label>
          <span>Last name</span>
          <input value={form.lastName || ''} onChange={set('lastName')} autoComplete="family-name" maxLength={120} />
        </label>
        <label>
          <span>Social insurance number</span>
          <input
            value={form.sin || ''}
            onChange={set('sin')}
            inputMode="numeric"
            autoComplete="off"
            placeholder="123 456 789"
            maxLength={11}
            aria-invalid={sinWrong || undefined}
          />
        </label>
        <BirthDate
          value={form.birthDate || ''}
          taxYear={taxYear}
          onChange={(birthDate) => setForm((before) => ({ ...before, birthDate }))}
        />
        <label className={styles.wide}>
          <span>Mailing address</span>
          <input value={form.street || ''} onChange={set('street')} autoComplete="street-address" maxLength={120} placeholder="Apt – Street number and name" />
        </label>
        <label>
          <span>City</span>
          <input value={form.city || ''} onChange={set('city')} autoComplete="address-level2" maxLength={120} />
        </label>
        <div className={styles.field}>
          <span>Province or territory</span>
          <FilterPillDropdown
            fullWidth
            align="left"
            ariaLabel="Province or territory"
            value={form.provinceCode || ''}
            isActive={false}
            options={[{ value: '', label: 'Choose' }, ...PROVINCES.map(({ code, name }) => ({ value: code, label: name }))]}
            onChange={(provinceCode) => setForm((before) => ({ ...before, provinceCode }))}
          />
        </div>
        <label>
          <span>Postal code</span>
          <input value={form.postalCode || ''} onChange={set('postalCode')} autoComplete="postal-code" maxLength={7} placeholder="A1A 1A1" />
        </label>
        <div className={styles.field}>
          <span>Marital status on December 31, {taxYear}</span>
          <FilterPillDropdown
            fullWidth
            ariaLabel={`Marital status on December 31, ${taxYear}`}
            value={form.maritalStatus || ''}
            isActive={false}
            options={[{ value: '', label: 'Choose' }, ...MARITAL_STATUSES.map((status) => ({ value: status, label: status }))]}
            onChange={(maritalStatus) => setForm((before) => ({ ...before, maritalStatus }))}
          />
        </div>
      </div>

      <label className={styles.check}>
        <input type="checkbox" checked={saveForYear} onChange={(event) => setSaveForYear(event.target.checked)} />
        <span>Save these details for {taxYear}</span>
      </label>
      {saveForYear && (
        <label className={styles.check}>
          <input type="checkbox" checked={saveSin} onChange={(event) => setSaveSin(event.target.checked)} />
          <span>
            Also save my SIN in my account, to use it on any device
            <small>Without this, your SIN stays only on this device and is forgotten when the browser closes.</small>
          </span>
        </label>
      )}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
