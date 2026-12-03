'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell, Clock, RotateCcw, UserPlus } from 'lucide-react';
import { useAdminAuth } from '@/context/AdminAuth';
import { useUsersData } from '@/context/UsersData';
import {
  buildAdminNotifications,
  loadSeenAt,
  saveSeenAt,
  timeAgo,
  type AdminNotificationKind,
} from '@/lib/adminNotifications';
import { cn } from './ui';

const ICON: Record<AdminNotificationKind, { icon: typeof Bell; tone: string }> = {
  added: { icon: UserPlus, tone: 'bg-success/10 text-success' },
  pending: { icon: Clock, tone: 'bg-brand/10 text-brand' },
  resubmitted: { icon: RotateCcw, tone: 'bg-amber-500/10 text-amber-600' },
};

/** Header bell: a live list of user events (added by an admin, waiting for approval, resubmitted). */
export function NotificationsMenu() {
  const { admin } = useAdminAuth();
  const { users, counts } = useUsersData();
  const adminKey = admin?.email || 'admin';
  const [open, setOpen] = useState(false);
  const [seenAt, setSeenAt] = useState(0);
  // Items newer than this stay highlighted while the panel is open, even after they are marked read.
  const [highlightAfter, setHighlightAfter] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => setSeenAt(loadSeenAt(adminKey)), [adminKey]);

  // Keep "x min ago" fresh.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const items = useMemo(() => buildAdminNotifications(users, now), [users, now]);
  const unread = items.filter((n) => n.at > seenAt).length;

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

          {items.length ? (
            <ul className="max-h-[420px] overflow-y-auto">
              {items.map((n) => {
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
            <p className="px-5 py-10 text-center text-[14.5px] text-muted">No notifications in the last 30 days.</p>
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
