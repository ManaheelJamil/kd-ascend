import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from './admin';
import { FnError } from './otp';
import { pushToUser } from './push';
import { dayStartMs, jobTimeZone, shiftStartMs, ymdIn } from './reminders';

type Handler = (data: Record<string, unknown>, uid: string | null) => Promise<unknown>;

/** Cancelling a booking less than this before the shift starts costs a penalty. */
export const LATE_CANCEL_MS = 24 * 60 * 60 * 1000;
export const LATE_CANCEL_PENALTY = 50;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** True when a cancel at `cancelledAt` was less than 24 h before `start` (and before it started). */
export function isLateCancel(start: number | null, cancelledAt: number): boolean {
  if (start == null || !Number.isFinite(cancelledAt) || cancelledAt >= start) return false;
  return start - cancelledAt < LATE_CANCEL_MS;
}

/**
 * Called by the app right after a member cancels a booking.
 * Uses the server's cancel time (cancelledAtServer). Within 24 hours of the shift it creates the $50
 * penalty (status "pending", so the member sees it in Earnings) and sends a push. Safe to call twice:
 * the penalty document id is fixed per booking, the same id the dashboard uses.
 */
export const bookingHandlers: Record<string, Handler> = {
  /** The app asks this right after sign-in: admin accounts may only use the dashboard, not the app. */
  async accountRole(_data, uid) {
    if (!uid) throw new FnError('unauthenticated', 'Please sign in again.');
    const admin = (await adminDb().doc(`admins/${uid}`).get()).exists;
    return { admin };
  },

  async applyCancelPenalty(data, uid) {
    if (!uid) throw new FnError('unauthenticated', 'Please sign in again.');
    const jobId = str(data.jobId);
    const applicationId = str(data.applicationId) || uid;
    if (!jobId) throw new FnError('invalid-argument', 'Missing job.');

    const db = adminDb();
    const appRef = db.doc(`jobs/${jobId}/applications/${applicationId}`);
    const [appSnap, jobSnap, userSnap] = await Promise.all([appRef.get(), db.doc(`jobs/${jobId}`).get(), db.doc(`users/${uid}`).get()]);
    const app = appSnap.data();
    if (!app || str(app.userUid) !== uid) throw new FnError('not-found', 'Booking not found.');
    if (app.status !== 'cancelled') return { penalty: false };
    const job = jobSnap.data() ?? {};

    const tz = jobTimeZone();
    const eventDate = str(job.eventDate);
    const start = shiftStartMs(eventDate, str(job.eventTime), tz) ?? dayStartMs(eventDate, tz);
    const ts = app.cancelledAtServer;
    const cancelledAt = ts && typeof ts.toMillis === 'function' ? ts.toMillis() : Date.parse(str(app.cancelledAt));
    if (!isLateCancel(start, cancelledAt)) return { penalty: false };

    const id = `penalty_${jobId}_${applicationId}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 200);
    const payRef = db.doc(`paymentTransactions/${id}`);
    const counter = db.doc('counters/paymentTxn');
    const user = userSnap.data() ?? {};
    const profile = (user.profile ?? {}) as Record<string, unknown>;
    const created = await db.runTransaction(async (tx) => {
      const existing = await tx.get(payRef);
      if (existing.exists) return false;
      const c = await tx.get(counter);
      const next = ((c.get('last') as number | undefined) ?? 0) + 1;
      tx.set(counter, { last: next }, { merge: true });
      tx.set(payRef, {
        userUid: uid,
        userName: str(app.name) || str(profile.fullName) || str(user.email),
        userEmail: str(app.email) || str(user.email),
        jobId,
        jobIdLabel: str(job.jobId),
        type: 'penalty',
        method: (user.payout as { method?: string } | undefined)?.method === 'paynow' ? 'PayNow' : 'Bank Transfer',
        assumedHours: 1,
        hourlyRate: LATE_CANCEL_PENALTY,
        adjustedHours: 1,
        bonus: 0,
        deduction: 0,
        amount: LATE_CANCEL_PENALTY,
        status: 'pending',
        note: 'Late cancellation (within 24 hours of shift start).',
        lastUpdate: ymdIn(Date.now(), tz),
        txnId: `TXN${next}`,
        applicationId,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: 'system',
        pushedStatus: 'pending',
      });
      return true;
    });

    if (created) {
      await pushToUser(uid, {
        title: 'Penalty deducted',
        body: `$${LATE_CANCEL_PENALTY.toFixed(2)} late-cancellation penalty${job.jobId ? ` for ${str(job.jobId)}` : ''} (cancelled less than 24 hours before the shift).`,
        data: { type: 'payment' },
      }).catch(() => 0);
    }
    return { penalty: true, amount: LATE_CANCEL_PENALTY };
  },
};
