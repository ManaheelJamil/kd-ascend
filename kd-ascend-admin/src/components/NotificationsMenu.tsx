'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Ban, Bell, Briefcase, CalendarCheck, CalendarX, CircleCheck, CircleX, Clock, RotateCcw, UserPlus, UserRound } from 'lucide-react';
import { useAdminAuth } from '@/context/AdminAuth';
import { useUsersData } from '@/context/UsersData';
import { subscribeAllApplications, type JobApplication } from '@/lib/jobApplications';
import { subscribeJobs, type Job } from '@/lib/jobs';
import {
  buildActivityNotifications,
  buildAdminNotifications,
  loadSeenAt,
  saveSeenAt,
  timeAgo,
  type AdminNotification,
  type AdminNotificationKind,
} from '@/lib/adminNotifications';
import { cn } from './ui';

const ICON: Record<AdminNotificationKind, { icon: typeof Bell; tone: string }> = {
  added: { icon: UserPlus, tone: 'bg-success/10 text-success' },
  pending: { icon: Clock, tone: 'bg-brand/10 text-brand' },
  resubmitted: { icon: RotateCcw, tone: 'bg-amber-500/10 text-amber-600' },
  signup: { icon: UserRound, tone: 'bg-brand/10 text-brand' },
  approved: { icon: CircleCheck, tone: 'bg-success/10 text-success' },
  rejected: { icon: CircleX, tone: 'bg-danger/10 text-danger' },
  blocked: { icon: Ban, tone: 'bg-ink/10 text-ink' },
  applied: { icon: Briefcase, tone: 'bg-brand/10 text-brand' },
  cancelled: { icon: CalendarX, tone: 'bg-danger/10 text-danger' },
  completed: { icon: CalendarCheck, tone: 'bg-success/10 text-success' },
};

const BADGE: Record<NonNullable<AdminNotification['badge']>, string> = {
  Pending: 'bg-brand/10 text-brand',
  Approved: 'bg-success/10 text-success',
  Rejected: 'bg-danger/10 text-danger',
  Blocked: 'bg-ink/10 text-ink',
};

type Tab = 'all' | 'pending';

/** Header bell: history of user events (sign-ups, added, resubmitted, approved, rejected, blocked). Read items stay. */
export function NotificationsMenu() {
  const { admin } = useAdminAuth();
  const { users, counts } = useUsersData();
  const adminKey = admin?.email || 'admin';
  const [open, setOpen] = useState(false);
  const [seenAt, setSeenAt] = useState(0);
  // Items newer than this stay highlighted while the panel is open, even after they are marked read.
  const [highlightAfter, setHighlightAfter] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [tab, setTab] = useState<Tab>('all');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => setSeenAt(loadSeenAt(adminKey)), [adminKey]);

  // Keep "x min ago" fresh.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  // Job activity (applications, cancellations, closed jobs), kept live.
  const [jobs, setJobs] = useState<Job[]>([]);
  const [appsByJob, setAppsByJob] = useState<Map<string, JobApplication[]>>(new Map());
  useEffect(() => {
    const unsubJobs = subscribeJobs(setJobs, () => undefined);
    const unsubApps = subscribeAllApplications(setAppsByJob, () => undefined);
    return () => {
      unsubJobs();
      unsubApps();
    };
  }, []);

  const items = useMemo(
    () =>
      [...buildAdminNotifications(users, now), ...buildActivityNotifications(appsByJob, jobs, now)]
        .sort((a, b) => b.at - a.at)
        .slice(0, 150),
    [users, appsByJob, jobs, now],
  );
  const unread = items.filter((n) => n.at > seenAt).length;
  const shown = tab === 'pending' ? items.filter((n) => n.badge === 'Pending' && (n.kind === 'pending' || n.kind === 'resubmitted')) : items;

  const markRead = () => {
    const latest = Math.max(Date.now(), ...items.map((n) => n.at));
    setSeenAt(latest);
    saveSeenAt(adminKey, latest);
  };

  const toggle = () => {
    if (open) return setOpen(false);
    setNow(Date.now());
    setHighlightAfter(seenAt);
    setOpen(true);
    markRead();
  };

  // While open, anything that arrives is read straight away.
  useEffect(() => {
    if (open && unread > 0) markRead();
  }, [open, unread]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-label={unread ? `${unread} new notifications` : 'Notifications'}
        aria-expanded={open}
        className="relative grid size-10 place-items-center rounded-card text-muted hover:bg-page md:size-[54px]"
      >
        <Bell className="size-[22px] md:size-[27px]" strokeWidth={1.6} />
        {unread > 0 ? (
          <span className="absolute top-1 right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-brand px-1 text-[11px] font-semibold leading-none text-white ring-2 ring-white md:top-2 md:right-2">
            {unread > 9 ? '9+' : unread}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="fixed inset-x-3 top-[72px] z-50 overflow-hidden rounded-card border border-line bg-white shadow-xl sm:absolute sm:inset-x-auto sm:top-[calc(100%+10px)] sm:right-0 sm:w-[400px]">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <p className="text-[17px] font-semibold text-ink">Notifications</p>
            {counts.under_review > 0 ? (
              <span className="rounded-full bg-brand/10 px-2.5 py-1 text-[12.5px] font-semibold text-brand">
                {counts.under_review} pending
              </span>
            ) : null}
          </div>

          <div className="flex gap-2 border-b border-line px-5 py-2.5">
            {(['all', 'pending'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={cn(
                  'rounded-full px-3 py-1 text-[13px] font-semibold',
                  tab === t ? 'bg-ink text-white' : 'bg-page text-muted hover:text-ink',
                )}
              >
                {t === 'all' ? 'All' : 'Pending approval'}
              </button>
            ))}
          </div>

          {shown.length ? (
            <ul className="max-h-[420px] overflow-y-auto">
              {shown.map((n) => {
                const { icon: Icon, tone } = ICON[n.kind];
                return (
                  <li key={n.id}>
                    <Link
                      href={n.href}
                      onClick={() => setOpen(false)}
                      className={cn(
                        'flex gap-3 border-b border-line px-5 py-3.5 last:border-b-0 hover:bg-page',
                        n.at > highlightAfter && 'bg-brand/[0.04]',
                      )}
                    >
                      <span className={cn('grid size-9 shrink-0 place-items-center rounded-full', tone)}>
                        <Icon className="size-[18px]" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="text-[14.5px] font-semibold text-ink">{n.title}</span>
                          {n.at > highlightAfter ? <span className="size-2 rounded-full bg-brand" aria-label="New" /> : null}
                          {n.badge ? (
                            <span className={cn('ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11.5px] font-semibold', BADGE[n.badge])}>
                              {n.badge}
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 block text-[13.5px] leading-snug text-muted">{n.body}</span>
                        <span className="mt-1 block text-[12.5px] text-muted/80">{timeAgo(n.at, now)}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-5 py-10 text-center text-[14.5px] text-muted">
              {tab === 'pending' ? 'No one is waiting for approval.' : 'No notifications in the last 90 days.'}
            </p>
          )}

          <Link
            href="/users?status=under_review"
            onClick={() => setOpen(false)}
            className="block border-t border-line px-5 py-3 text-center text-[14px] font-semibold text-brand hover:bg-page"
          >
            View pending approvals
          </Link>
        </div>
      ) : null}
    </div>
  );
}
