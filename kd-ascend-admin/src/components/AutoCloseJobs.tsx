'use client';

import { useEffect, useRef } from 'react';
import { eventEndMs } from '@/lib/jobSchedule';
import { subscribeJobs, updateJobStatus, type Job } from '@/lib/jobs';

const CHECK_EVERY_MS = 60_000;

/**
 * Closes a job automatically once its shift has finished (open or filled, end time passed).
 * Runs while the admin dashboard is open; it uses the same close path as the Close button,
 * so draft payouts are still created. Jobs with an unreadable time are left alone.
 */
export default function AutoCloseJobs() {
  const inFlight = useRef<Set<string>>(new Set());

  useEffect(() => {
    let jobs: Job[] = [];

    const check = () => {
      const now = Date.now();
      for (const job of jobs) {
        if (job.status !== 'open' && job.status !== 'filled') continue;
        if (inFlight.current.has(job.id)) continue;
        const end = eventEndMs(job.eventDate, job.eventTime);
        if (end == null || end > now) continue;
        inFlight.current.add(job.id);
        updateJobStatus(job.id, 'closed')
          .catch((e) => console.warn('[auto-close] could not close job', job.id, e))
          .finally(() => inFlight.current.delete(job.id));
      }
    };

    const off = subscribeJobs(
      (list) => {
        jobs = list;
        check();
      },
      (e) => console.warn('[auto-close] could not load jobs', e),
    );
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => {
      clearInterval(timer);
      off();
    };
  }, []);

  return null;
}
