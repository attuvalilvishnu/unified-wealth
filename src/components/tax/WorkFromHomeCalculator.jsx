'use client';

import { MoneyInput } from './MoneyInput';
import { WFH_COSTS, calculateWorkFromHome } from '@/lib/tax/workFromHome';
import styles from './TaxCalculatorClient.module.css';

const money = (v) =>
  Number(v || 0).toLocaleString('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: 2 });
const percent = (v) => `${(v * 100).toLocaleString('en-CA', { maximumFractionDigits: 2 })}%`;

function CountInput({ value, onChange, unit, max, label }) {
  return (
    <div className={styles.inputWrap}>
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        className={`${styles.numberInput} tabular-nums`}
        value={value}
        onChange={(e) => {
          const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 6);
          onChange(max && Number(digits) > max ? String(max) : digits);
        }}
      />
      <span className={styles.prefix}>{unit}</span>
    </div>
  );
}

/** Works out the home office claim from the home, the work space and the year's bills. */
export function WorkFromHomeCalculator({ value, onChange }) {
  const set = (key) => (next) => onChange({ ...value, [key]: next });
  const result = calculateWorkFromHome(value);

  return (
    <div className={styles.wfhCalc}>
      <p className={styles.wfhHint}>
        CRA detailed method (form T777). Your employer signs a T2200. Mortgage interest, property tax and
        home insurance can&apos;t be claimed by employees. Office supplies count in full.
      </p>

      <div className={styles.wfhGrid}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Home size</span>
          <CountInput label="Home size" unit="sq ft" value={value.homeArea} onChange={set('homeArea')} />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Work space size</span>
          <CountInput label="Work space size" unit="sq ft" value={value.workArea} onChange={set('workArea')} />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Months worked from home</span>
          <CountInput label="Months worked from home" unit="of 12" max={12} value={value.months} onChange={set('months')} />
        </label>
        {!value.onlyForWork && (
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Work hours a week</span>
            <CountInput label="Work hours a week" unit="hrs" max={168} value={value.hoursPerWeek} onChange={set('hoursPerWeek')} />
          </label>
        )}
      </div>

      <label className={styles.checkRow}>
        <input
          type="checkbox"
          checked={value.onlyForWork}
          onChange={(e) => onChange({ ...value, onlyForWork: e.target.checked })}
        />
        The space is used only for work
      </label>

      <p className={styles.wfhSubhead}>Bills for the whole home, for the year</p>
      <div className={styles.wfhGrid}>
        {WFH_COSTS.map(([key, label]) => (
          <label key={key} className={styles.field}>
            <span className={styles.fieldLabel}>{label}</span>
            <MoneyInput value={value[key]} onChange={set(key)} />
          </label>
        ))}
        <label className={styles.field}>
          <span className={styles.fieldLabel}>Office supplies</span>
          <MoneyInput value={value.supplies} onChange={set('supplies')} />
        </label>
      </div>

      <dl className={styles.wfhResult}>
        <div>
          <dt>Work share of home</dt>
          <dd className="tabular-nums">
            {percent(result.share)}
            {!value.onlyForWork && result.areaShare > 0 && (
              <span className={styles.boxTag}>
                {' '}
                ({percent(result.areaShare)} of space × {percent(result.timeShare)} of the week)
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt>Home bills for the months at home</dt>
          <dd className="tabular-nums">{money(result.homeCosts)}</dd>
        </div>
        <div>
          <dt>Work share of the bills</dt>
          <dd className="tabular-nums">{money(result.homeClaimed)}</dd>
        </div>
        <div>
          <dt>Office supplies</dt>
          <dd className="tabular-nums">{money(result.supplies)}</dd>
        </div>
        <div className={styles.wfhTotal}>
          <dt>Work from home claim</dt>
          <dd className="tabular-nums">{money(result.total)}</dd>
        </div>
      </dl>
    </div>
  );
}
