import type { Timestamp } from 'firebase/firestore';
import { displayName } from './format';
import type { UserDoc } from './types';
import type { JobApplication } from './jobApplications';
import type { Job } from './jobs';

/**
 * Admin bell notifications, worked out live from the `users` collection. It is a history: items stay
 * after they are read or the user is approved, so the admin can track what happened.
 * - a user added by an admin (Add User page)
 * - a user who signed up in the app (shows whether they are still waiting or already handled)
 * - a rejected / blocked user who resubmitted their profile
 * - a user approved, rejected or blocked (with who did it)
 * "Read" is remembered per admin in this browser.
 */
export type AdminNotificationKind =
  | 'added'
  | 'pending'
  | 'signup'
  | 'resubmitted'
  | 'approved'
  | 'rejected'
  | 'blocked'
  | 'applied'
  | 'cancelled'
  | 'completed';

export type AdminNotification = {
  id: string;
  kind: AdminNotificationKind;
  title: string;
  body: string;
  href: string;
  at: number;
  /** The user's status right now, for history items (e.g. a sign-up that has since been approved). */
  badge?: 'Pending' | 'Approved' | 'Rejected' | 'Blocked';
};

const DAY = 24 * 60 * 60 * 1000;
const MAX_AGE = 90 * DAY;
const MAX_ITEMS = 150;

/** A serverTimestamp() that has not come back from the server yet is null: treat it as "now". */
function ms(t: Timestamp | null | undefined, pendingIsNow: boolean, now: number): number | null {
  if (t && typeof t.toMillis === 'function') return t.toMillis();
  return pendingIsNow && t === null ? now : null;
}

function badgeOf(u: UserDoc): AdminNotification['badge'] {
  if (u.status === 'approved') return 'Approved';
  if (u.status === 'rejected') return 'Rejected';
  if (u.status === 'blacklisted') return 'Blocked';
  return 'Pending';
}

export function buildAdminNotifications(users: UserDoc[], now = Date.now()): AdminNotification[] {
  const out: AdminNotification[] = [];
  for (const u of users) {
    const name = displayName(u);
    const href = `/users/${u.uid}`;
    const badge = badgeOf(u);
    const waiting = u.status === 'under_review';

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
    } else {
      // Signed up in the app. Stays in the list after the admin approves / rejects them.
      const at = ms(u.submittedAt, true, now) ?? ms(u.createdAt, false, now) ?? (waiting ? ms(u.updatedAt, false, now) : null);
      if (at != null) {
        out.push({
          id: `signup:${u.uid}:${at}`,
          kind: waiting && !u.resubmittedFrom ? 'pending' : 'signup',
          title: waiting && !u.resubmittedFrom ? 'Waiting for approval' : 'New sign-up',
          body:
            waiting && !u.resubmittedFrom
              ? `${name} submitted their profile and is waiting for approval.`
              : `${name} signed up in the app and submitted their profile.`,
          href,
          at,
          badge,
        });
      }
    }

    if (u.resubmittedFrom || u.resubmittedAt) {
      const at = ms(u.resubmittedAt, true, now) ?? (waiting ? ms(u.updatedAt, false, now) : null);
      if (at != null) {
        out.push({
          id: `resubmitted:${u.uid}:${at}`,
          kind: 'resubmitted',
          title: 'Profile resubmitted',
          body: `${name} updated their profile${u.resubmittedFrom ? ` after being ${u.resubmittedFrom === 'blacklisted' ? 'blocked' : 'rejected'}` : ''}${waiting ? ' and is waiting for approval' : ''}.`,
          href,
          at,
          badge,
        });
      }
    }

    // Admin decisions (the latest of each kind is kept on the user).
    const approvedAt = u.createdBy === 'admin' ? null : ms(u.approvedAt, false, now);
    if (approvedAt != null) {
      out.push({
        id: `approved:${u.uid}:${approvedAt}`,
        kind: 'approved',
        title: 'User approved',
        body: `${name} was approved${u.approvedBy ? ` by ${u.approvedBy}` : ''}.`,
        href,
        at: approvedAt,
        badge,
      });
    }
    const rejectedAt = ms(u.rejectedAt, false, now);
    if (rejectedAt != null) {
      out.push({
        id: `rejected:${u.uid}:${rejectedAt}`,
        kind: 'rejected',
        title: 'User rejected',
        body: `${name} was rejected${u.rejectedBy ? ` by ${u.rejectedBy}` : ''}.`,
        href,
        at: rejectedAt,
        badge,
      });
    }
    const blockedAt = ms(u.blacklistedAt, false, now);
    if (blockedAt != null) {
      out.push({
        id: `blocked:${u.uid}:${blockedAt}`,
        kind: 'blocked',
        title: 'User blocked',
        body: `${name} was blacklisted${u.blacklistedBy ? ` by ${u.blacklistedBy}` : ''}.`,
        href,
        at: blockedAt,
        badge,
      });
    }
  }
  return out
    .filter((n) => now - n.at <= MAX_AGE)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_ITEMS);
}

/** Milliseconds of a Firestore timestamp, or null while a serverTimestamp() is still pending. */
function tsMs(t: Timestamp | null | undefined): number | null {
  return t && typeof t.toMillis === 'function' ? t.toMillis() : null;
}

/**
 * Job activity for the bell: who applied, who cancelled, and jobs that closed (completed).
 * - applied: a member applied in the app (admin-added applicants are not listed here)
 * - cancelled: a member cancelled their booking
 * - completed: a job was closed (the shift ended, or the admin closed it); time = when it was closed
 */
export function buildActivityNotifications(
  byJob: Map<string, JobApplication[]>,
  jobs: Job[],
  now = Date.now(),
): AdminNotification[] {
  const jobById = new Map(jobs.map((j) => [j.id, j]));
  const out: AdminNotification[] = [];

  for (const [jobId, apps] of byJob) {
    const job = jobById.get(jobId);
    const label = job?.jobId || jobId;
    for (const app of apps) {
      const name = app.name || app.email || 'A member';
      const href = `/jobs/${jobId}`;
      if (app.addedBy === 'app') {
        const at = tsMs(app.addedAt) ?? (app.addedAt === null ? now : null);
        if (at != null) {
          out.push({
            id: `applied:${jobId}:${app.id}`,
            kind: 'applied',
            title: 'Job application',
            body: `${name} applied for ${label}${job?.title ? ` (${job.title})` : ''}.`,
            href,
            at,
            badge: app.status === 'approved' ? 'Approved' : app.status === 'rejected' ? 'Rejected' : 'Pending',
          });
        }
      }
      if (app.status === 'cancelled') {
        const at = app.cancelledAt ? Date.parse(app.cancelledAt) : null;
        if (at != null && Number.isFinite(at)) {
          out.push({
            id: `cancelled:${jobId}:${app.id}:${at}`,
            kind: 'cancelled',
            title: 'Booking cancelled',
            body: `${name} cancelled their booking for ${label}.`,
            href,
            at,
          });
        }
      }
    }
  }

  for (const job of jobs) {
    if (job.status !== 'closed') continue;
    const at = tsMs(job.updatedAt) ?? (job.updatedAt === null ? now : null);
    if (at == null) continue;
    const approved = (byJob.get(job.id) ?? []).filter((a) => a.status === 'approved').length;
    out.push({
      id: `completed:${job.id}:${at}`,
      kind: 'completed',
      title: 'Job completed',
      body: `${job.jobId || job.id}${job.title ? ` (${job.title})` : ''} is closed${approved ? ` with ${approved} member${approved === 1 ? '' : 's'} approved` : ''}.`,
      href: `/jobs/${job.id}`,
      at,
    });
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
