import type { Timestamp } from 'firebase/firestore';
import { displayName } from './format';
import type { UserDoc } from './types';

/**
 * Admin bell notifications, worked out live from the `users` collection:
 * - a user added by an admin (Add User page)
 * - a user who signed up in the app and is waiting for approval
 * - a rejected / blocked user who resubmitted their profile
 * "Read" is remembered per admin in this browser.
 */
export type AdminNotificationKind = 'added' | 'pending' | 'resubmitted';

export type AdminNotification = {
  id: string;
  kind: AdminNotificationKind;
  title: string;
  body: string;
  href: string;
  at: number;
};

const DAY = 24 * 60 * 60 * 1000;
const MAX_AGE = 30 * DAY;
const MAX_ITEMS = 30;

/** A serverTimestamp() that has not come back from the server yet is null: treat it as "now". */
function ms(t: Timestamp | null | undefined, pendingIsNow: boolean, now: number): number | null {
  if (t && typeof t.toMillis === 'function') return t.toMillis();
  return pendingIsNow && t === null ? now : null;
}

export function buildAdminNotifications(users: UserDoc[], now = Date.now()): AdminNotification[] {
  const out: AdminNotification[] = [];
  for (const u of users) {
    const name = displayName(u);
    const href = `/users/${u.uid}`;

    if (u.createdBy === 'admin') {
      const at = ms(u.createdAt, true, now);
      if (at != null) {
        out.push({
          id: `added:${u.uid}`,
          kind: 'added',
          title: 'New user added',
          body: `${name} was added by ${u.approvedBy || 'an admin'}.`,
          href,
          at,
        });
      }
    }

    if (u.status === 'under_review') {
      if (u.resubmittedFrom) {
        const at = ms(u.resubmittedAt, true, now) ?? ms(u.updatedAt, false, now);
        if (at != null) {
          out.push({
            id: `resubmitted:${u.uid}:${at}`,
            kind: 'resubmitted',
            title: 'Profile resubmitted',
            body: `${name} updated their profile after being ${u.resubmittedFrom === 'blacklisted' ? 'blocked' : 'rejected'} and is waiting for approval.`,
            href,
            at,
          });
        }
      } else {
        const at = ms(u.submittedAt, true, now) ?? ms(u.updatedAt, false, now) ?? ms(u.createdAt, false, now);
        if (at != null) {
          out.push({
            id: `pending:${u.uid}:${at}`,
            kind: 'pending',
            title: 'Waiting for approval',
            body: `${name} submitted their profile and is waiting for approval.`,
            href,
            at,
          });
        }
      }
    }
  }
  return out
    .filter((n) => now - n.at <= MAX_AGE)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_ITEMS);
}

export function timeAgo(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return 'Just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

const seenKey = (admin: string) => `kd.admin.notifSeenAt.${admin}`;

export function loadSeenAt(admin: string): number {
  try {
    return Number(localStorage.getItem(seenKey(admin))) || 0;
  } catch {
    return 0;
  }
}

export function saveSeenAt(admin: string, at: number) {
  try {
    localStorage.setItem(seenKey(admin), String(at));
  } catch {
    /* storage blocked: unread state just won't persist */
  }
}
