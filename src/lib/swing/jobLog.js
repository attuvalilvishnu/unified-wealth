/**
 * Paper trading's record of its scheduled runs (migration 0032), for the trial reviews: one row
 * each time a paper-trading job ran, written when it finishes. Recording never changes what the
 * job does or answers; before the migration runs, or if the write fails, the job goes on as
 * before and the failure is only logged to the server console.
 */
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const JOB_RUNS_TABLE = 'paper_job_runs';

/** 'ok', 'skipped' (outside its hours) or 'failed', from the job's answer. */
export function jobOutcome(status, body) {
  if (status >= 400 || !body || body.ok !== true) return 'failed';
  return body.reason ? 'skipped' : 'ok';
}

/** The row for one run. */
export function jobRunRow(job, { started, finished, status, body, error }) {
  const details = body && typeof body === 'object' ? { ...body } : {};
  if (error) details.error = String(error?.message || error).slice(0, 500);
  return {
    job,
    started_at: new Date(started).toISOString(),
    finished_at: new Date(finished).toISOString(),
    http_status: status,
    outcome: error ? 'failed' : jobOutcome(status, body),
    details,
  };
}

/** Writes one run; never throws. */
export async function recordJobRun(client, row) {
  if (!client) return { ok: false };
  try {
    const { error } = await client.from(JOB_RUNS_TABLE).insert(row);
    if (error) console.error(`Could not record the ${row.job} run: ${error.message}`);
    return { ok: !error };
  } catch (err) {
    console.error(`Could not record the ${row.job} run: ${err.message}`);
    return { ok: false };
  }
}

/**
 * A cron handler that records each of its runs. Calls without the job's secret (401) are not
 * runs and are not recorded. A handler that throws is recorded as failed and answers 500.
 */
export function loggedJob(job, handler, { client = createAdminClient, now = Date.now } = {}) {
  return async function POST(request) {
    const started = now();
    let response = null;
    let error = null;
    try {
      response = await handler(request);
    } catch (err) {
      error = err;
    }
    const status = response ? response.status : 500;
    if (status !== 401) {
      let body = null;
      try {
        body = response ? await response.clone().json() : null;
      } catch {
        body = null;
      }
      await recordJobRun(
        client(),
        jobRunRow(job, { started, finished: now(), status, body, error }),
      );
    }
    return response ?? NextResponse.json({ error: 'The job failed.' }, { status: 500 });
  };
}
