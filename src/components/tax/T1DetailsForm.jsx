'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { ArrowLeft, ArrowRight, Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { ModalHeaderButton } from '@/components/common/Modal';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { PROVINCES } from '@/lib/tax/canadianTax';
import {
  cleanPersonal,
  cleanSin,
  formatSin,
  hasPartner,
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
 * The street line, with Canadian addresses suggested as it is typed; picking one fills in the
 * city, province and postal code too. Typing it all by hand works the same, lookup or not.
 */
function AddressLookup({ value, onType, onPick }) {
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = useRef(false);
  const inputRef = useRef(null);
  // The list is drawn over the whole page, under the field, so the window it is in can't clip it.
  const [place, setPlace] = useState(null);

  useEffect(() => {
    const text = value.trim();
    // Only what was typed here: not a saved address, and not one just picked.
    if (!typed.current || text.length < 4) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/address?q=${encodeURIComponent(text)}`, { signal: controller.signal });
        const data = res.ok ? await res.json() : {};
        setResults(data.results || []);
        setActive(-1);
        setOpen(true);
      } catch {
        // Typing by hand still works.
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value]);

  const pick = (item) => {
    typed.current = false;
    setOpen(false);
    setResults([]);
    onPick(item);
  };
  const shown = open && results.length > 0;
  useLayoutEffect(() => {
    if (!shown) return undefined;
    const update = () => {
      const box = inputRef.current?.getBoundingClientRect();
      if (box) setPlace({ top: box.bottom + 4, left: box.left, width: box.width });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [shown]);
  const onKeyDown = (event) => {
    if (!shown) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + results.length) % results.length);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      pick(results[active]);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className={`${styles.field} ${styles.wide} ${styles.lookup}`}>
      <label htmlFor="t1-street">Mailing address</label>
      <input
        id="t1-street"
        ref={inputRef}
        role="combobox"
        aria-expanded={shown}
        aria-controls="t1-street-list"
        aria-autocomplete="list"
        aria-activedescendant={shown && active >= 0 ? `t1-street-${active}` : undefined}
        value={value}
        onChange={(event) => {
          typed.current = true;
          onType(event.target.value);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        // Off here only: the browser's saved-address popup would cover the suggestions.
        autoComplete="off"
        maxLength={120}
        placeholder="Start typing your address"
      />
      {shown &&
        place &&
        createPortal(
          <ul
            id="t1-street-list"
            role="listbox"
            aria-label="Matching addresses"
            className={styles.suggestions}
            style={{ top: place.top, left: place.left, width: place.width }}
          >
            {results.map((item, i) => (
              <li
                key={item.label}
                id={`t1-street-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? styles.suggestionActive : undefined}
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(item);
                }}
              >
                {item.label}
              </li>
            ))}
            <li className={styles.suggestionNote} aria-hidden="true">
              Not listed? Keep typing it yourself.
            </li>
          </ul>,
          document.body
        )}
    </div>
  );
}

/**
 * Step 1 of the T1 for one year: name, SIN, date of birth, address and marital status. Saved for
 * the year with the account when asked; the SIN only with the member's OK, else on this device
 * until the browser closes.
 */
export function T1DetailsForm({ taxYear, onDone, onBack, onSkip, spouseName = '' }) {
  const { user } = usePreferences() || {};
  const [form, setForm] = useState(null);
  // What the form started with, to tell whether anything changed.
  const [start, setStart] = useState(null);
  const [saveForYear, setSaveForYear] = useState(true);
  const [saveSin, setSaveSin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The latest earlier year's saved details ({ year, details }), and whether the form was filled from them
  const [previous, setPrevious] = useState(null);
  const [filledFrom, setFilledFrom] = useState(null);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      let saved = {};
      let before = null;
      try {
        const res = await fetch(`/api/tax/personal?year=${taxYear}`);
        if (res.ok) {
          const body = await res.json();
          saved = body.details || {};
          before = body.previous?.details && Object.keys(body.previous.details).length ? body.previous : null;
        }
      } catch {
        // Start empty
      }
      if (stopped) return;
      setPrevious(before);
      // Nothing saved for this year yet: start from the latest earlier year's details
      const fromBefore = Object.keys(saved).length === 0 && before;
      setFilledFrom(fromBefore ? before.year : null);
      if (fromBefore) saved = { ...before.details };
      const sin = saved.sin || sessionSin(taxYear);
      const spouseSin = saved.spouseSin || sessionSin(taxYear, 'spouse');
      setSaveSin(Boolean(saved.sin || saved.spouseSin));
      // The linked spouse's first name, until one is saved.
      const spouseFirstName = saved.spouseFirstName || namesFrom(spouseName).firstName || '';
      const first = {
        ...namesFrom(user?.displayName),
        ...saved,
        sin: formatSin(sin) || '',
        spouseSin: formatSin(spouseSin) || '',
        ...(spouseFirstName ? { spouseFirstName } : {}),
      };
      setForm(first);
      setStart({
        details: JSON.stringify(cleanPersonal(first)),
        saveSin: Boolean(saved.sin || saved.spouseSin),
        // Filled from an earlier year: not saved for this one yet
        saved: !fromBefore && Object.keys(saved).length > 0,
      });
    };
    load();
    return () => {
      stopped = true;
    };
  }, [taxYear, user?.displayName, spouseName]);

  if (!form) return <p className={styles.loading}>Loading your details…</p>;

  // Fills the form with the earlier year's details (SINs only when they were saved with them)
  const fillFromPrevious = () => {
    if (!previous) return;
    const d = previous.details;
    setForm((before) => ({
      ...before,
      ...d,
      sin: formatSin(d.sin) || before.sin || '',
      spouseSin: formatSin(d.spouseSin) || before.spouseSin || '',
    }));
    if (d.sin || d.spouseSin) setSaveSin(true);
    setFilledFrom(previous.year);
  };

  const set = (key) => (event) => setForm((before) => ({ ...before, [key]: event.target.value }));
  const sinTyped = String(form.sin || '').replace(/\D/g, '');
  // Nothing new to save: not saved before, or changed, or the SIN choice changed.
  const changed =
    !start?.saved || JSON.stringify(cleanPersonal(form)) !== start.details || saveSin !== start.saveSin;
  const saving = saveForYear && changed;
  const sinWrong = sinTyped.length > 0 && !sinLooksValid(sinTyped);
  const partner = hasPartner(form.maritalStatus);
  const spouseSinTyped = String(form.spouseSin || '').replace(/\D/g, '');
  const spouseSinWrong = partner && spouseSinTyped.length > 0 && !sinLooksValid(spouseSinTyped);

  const submit = async (event) => {
    event.preventDefault();
    if (sinWrong || spouseSinWrong) {
      setError(
        `${sinWrong ? 'Your' : 'Your spouse’s'} SIN doesn’t look right: check the 9 digits, or leave it blank.`
      );
      return;
    }
    setBusy(true);
    setError('');
    // The spouse's details only while married or common-law.
    const details = cleanPersonal({
      ...form,
      sin: cleanSin(form.sin),
      ...(partner ? {} : { spouseFirstName: '', spouseSin: '', spouseSelfEmployed: false }),
    });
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
      keepSessionSin(taxYear, saveForYear && saveSin ? '' : details.spouseSin, 'spouse');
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
      {filledFrom ? (
        <p className={styles.fromYear} role="status">
          Filled in from your {filledFrom} details. Check that they’re still right for {taxYear}, above all the address and
          marital status on December 31, {taxYear}.
        </p>
      ) : (
        previous && (
          <p className={styles.fromYear}>
            <span>Your {previous.year} details are saved.</span>
            <Button variant="secondary" size="sm" onClick={fillFromPrevious} disabled={busy}>
              Fill from {previous.year}
            </Button>
          </p>
        )
      )}
      <div className={styles.grid}>
        <label>
          <span>First name</span>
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
          // Its lists keep their own state: a fill from an earlier year starts them again
          key={`birth-${filledFrom || 'own'}`}
          value={form.birthDate || ''}
          taxYear={taxYear}
          onChange={(birthDate) => setForm((before) => ({ ...before, birthDate }))}
        />
        <AddressLookup
          value={form.street || ''}
          onType={(street) => setForm((before) => ({ ...before, street }))}
          onPick={(item) =>
            setForm((before) => ({
              ...before,
              street: item.street,
              city: item.city || before.city,
              provinceCode: item.provinceCode || before.provinceCode,
              postalCode: item.postalCode || before.postalCode,
            }))
          }
        />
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

      {partner && (
        <fieldset className={styles.spouse}>
          <legend>Your spouse or common-law partner</legend>
          <p className={styles.intro}>
            Step 1 asks for this. Their net income (line 23600) comes from their Tax page, or what you entered.
          </p>
          <div className={styles.grid}>
            <label>
              <span>Their first name</span>
              <input value={form.spouseFirstName || ''} onChange={set('spouseFirstName')} autoComplete="off" maxLength={120} />
            </label>
            <label>
              <span>Their social insurance number</span>
              <input
                value={form.spouseSin || ''}
                onChange={set('spouseSin')}
                inputMode="numeric"
                autoComplete="off"
                placeholder="123 456 789"
                maxLength={11}
                aria-invalid={spouseSinWrong || undefined}
              />
            </label>
          </div>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={Boolean(form.spouseSelfEmployed)}
              onChange={(event) => setForm((before) => ({ ...before, spouseSelfEmployed: event.target.checked }))}
            />
            <span>They were self-employed in {taxYear}</span>
          </label>
        </fieldset>
      )}

      <label className={styles.check}>
        <input type="checkbox" checked={saveForYear} onChange={(event) => setSaveForYear(event.target.checked)} />
        <span>Save these details for {taxYear}</span>
      </label>
      {saveForYear && (
        <label className={styles.check}>
          <input type="checkbox" checked={saveSin} onChange={(event) => setSaveSin(event.target.checked)} />
          <span>
            {partner ? 'Also save the SINs in my account' : 'Also save my SIN in my account'}, to use{' '}
            {partner ? 'them' : 'it'} on any device
            <small>
              Without this, {partner ? 'they stay' : 'your SIN stays'} only on this device and{' '}
              {partner ? 'are' : 'is'} forgotten when the browser closes.
            </small>
          </span>
        </label>
      )}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {/* Without details: Step 1 stays blank, to fill in by hand. Nothing is saved. Kept out of
          the header, where an icon for it read as "next" beside Continue. */}
      <div className={styles.actions}>
        <Button variant="ghost" size="sm" onClick={onSkip} disabled={busy}>
          Skip details
        </Button>
        <span className={styles.actionsHint}>Makes it with Step 1 blank</span>
        <Button type="submit" variant="primary" size="sm" disabled={busy} className={styles.actionsGo}>
          {saving ? 'Save and continue' : 'Continue'}
        </Button>
      </div>
    </form>
  );
}
