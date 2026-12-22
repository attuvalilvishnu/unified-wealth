import { DEFAULT_LOW_CASH_TIME, normalizeLowCashTime } from '@/lib/push/alertSchedule';

const LOW_CASH_KEY = 'default_low_cash_time';

/** The low-cash time for members who did not choose one. The built-in one when none is saved. */
export async function readDefaultLowCashTime(admin) {
  try {
    const { data, error } = await admin
      .from('app_settings')
      .select('value')
      .eq('key', LOW_CASH_KEY)
      .maybeSingle();
    if (error) return DEFAULT_LOW_CASH_TIME;
    return normalizeLowCashTime(data?.value) ?? DEFAULT_LOW_CASH_TIME;
  } catch {
    return DEFAULT_LOW_CASH_TIME;
  }
}

/** Saves the default low-cash time. Throws when it is not one of the times or not saved. */
export async function saveDefaultLowCashTime(admin, value) {
  const minute = normalizeLowCashTime(value);
  if (minute === null) throw new Error('Pick a time from the list.');
  const { error } = await admin
    .from('app_settings')
    .upsert({ key: LOW_CASH_KEY, value: minute, updated_at: new Date().toISOString() });
  if (error) throw new Error('Could not save the time.');
  return minute;
}

/**
 * What each scheduled call does and when, in New York time, in the order shown. The market calls
 * run at two UTC hours, one for summer and one for winter time; older setups had a job for each,
 * named with -summer or -winter, which are shown as one.
 */
const JOBS = [
  ['low-cash', 'Low-cash warning', 'Checked every 15 min; sent at each member’s time'],
  ['market-open', 'Market open', '9:30 a.m.'],
  ['market-early-close', 'Short-day close', '1 p.m.'],
  ['market-close', 'Market close', '4 p.m.'],
  ['price-alerts', 'Price alerts', 'Every 15 min'],
  ['brokerage-sync', 'Brokerage sync', 'Every 30 min; deposits, dividends and trades'],
];

const later = (a, b) => (!a ? b : !b ? a : a > b ? a : b);

/** Each scheduled call with its last run; null when they cannot be read. */
export async function loadScheduledJobs(admin) {
  const { data, error } = await admin.rpc('scheduled_jobs_status');
  if (error || !Array.isArray(data)) return null;
  const byId = new Map();
  for (const job of data) {
    const id = job.jobname.replace(/-(summer|winter)$/, '');
    const known = JOBS.find(([key]) => key === id);
    const seen = byId.get(id);
    const lastRun = later(seen?.lastRun, job.last_run || null);
    byId.set(id, {
      id,
      name: known?.[1] || id,
      when: known?.[2] || `${job.schedule} (UTC)`,
      active: Boolean(seen?.active) || job.active === true,
      lastRun,
      lastStatus:
        lastRun && lastRun === job.last_run ? job.last_status || null : seen?.lastStatus || null,
    });
  }
  const order = (id) => {
    const i = JOBS.findIndex(([key]) => key === id);
    return i === -1 ? JOBS.length : i;
  };
  return [...byId.values()].sort((a, b) => order(a.id) - order(b.id));
}
