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

/** What each scheduled call does and when, in New York time. */
const JOBS = {
  'low-cash': {
    name: 'Low-cash warning',
    when: 'Checked every 15 min; sent at each member’s time',
  },
  'market-open-summer': { name: 'Market open (summer time)', when: '9:30 a.m.' },
  'market-open-winter': { name: 'Market open (winter time)', when: '9:30 a.m.' },
  'market-early-close-summer': { name: 'Short-day close (summer time)', when: '1 p.m.' },
  'market-early-close-winter': { name: 'Short-day close (winter time)', when: '1 p.m.' },
  'market-close-summer': { name: 'Market close (summer time)', when: '4 p.m.' },
  'market-close-winter': { name: 'Market close (winter time)', when: '4 p.m.' },
  'brokerage-sync': {
    name: 'Brokerage sync',
    when: 'Every 30 min; deposits, dividends and trades',
  },
  'price-alerts': { name: 'Price alerts', when: 'Every 15 min' },
};

/** Each scheduled call with its last run; null when they cannot be read. */
export async function loadScheduledJobs(admin) {
  const { data, error } = await admin.rpc('scheduled_jobs_status');
  if (error || !Array.isArray(data)) return null;
  return data.map((job) => ({
    id: job.jobname,
    name: JOBS[job.jobname]?.name || job.jobname,
    when: JOBS[job.jobname]?.when || `${job.schedule} (UTC)`,
    active: job.active === true,
    lastRun: job.last_run || null,
    lastStatus: job.last_status || null,
  }));
}
