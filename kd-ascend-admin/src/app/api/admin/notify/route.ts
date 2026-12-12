import { NextResponse } from 'next/server';
import { adminAuth, adminDb, ConfigError } from '@/server/admin';
import { sendUserEmail } from '@/server/otp';
import { deleteMemberAccount } from '@/server/accounts';
import { pushToApprovedMembers, pushToUser, pushToUsers, testPushToUser, removePushToken, type PushMessage } from '@/server/push';
import { runShiftReminders } from '@/server/reminders';
import { FieldValue } from 'firebase-admin/firestore';
import type { TemplateName } from '@/server/emailTemplates';

/**
 * POST /api/admin/notify — emails a user after an admin action in the dashboard.
 *   headers: Authorization: Bearer <admin's Firebase ID token>
 *   body:    { uid, event, reason?, jobId?, applicationId? }
 *   event:   approved | rejected | blacklisted | restored   (account decisions: email + push)
 *            bookingConfirmed | bookingNotConfirmed        (job application approved / rejected; needs jobId; email + push)
 *            newJob (needs jobId)          → push to every approved member, once per job
 *            paymentUpdate (paymentId)     → push to the member: payout processing / paid / failed, penalty deducted
 *            jobCancelled | jobChanged (jobId) → push to everyone with a pending or confirmed booking on it
 *            bookingAdded (jobId, applicationId) → push to the member an admin added to a job
 *            documentStatus (uid, status, label) → push: document verified / rejected
 * Answers { sent: true, to } or { sent: false, error } so the dashboard can show what happened.
 * Only accounts listed in /admins can call it.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EVENTS: Record<string, TemplateName> = {
  approved: 'accountApproved',
  rejected: 'accountRejected',
  blacklisted: 'accountBlacklisted',
  restored: 'accountRestored',
  bookingConfirmed: 'bookingConfirmed',
  bookingNotConfirmed: 'bookingNotConfirmed',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-02-14" → "14 Feb 2026" (same as the app). */
function shortDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return iso || '';
  return `${m[3]} ${MONTHS[Number(m[2]) - 1] ?? ''} ${m[1]}`;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

async function jobVars(jobId: string, applicationId: string): Promise<Record<string, string | null>> {
  const snap = await adminDb().doc(`jobs/${jobId}`).get();
  if (!snap.exists) throw new Error('Job not found.');
  const j = snap.data() ?? {};
  const eventDate = str(j.eventDate);
  return {
    jobTitle: str(j.title) || null,
    corporateName: str(j.corporateName) || null,
    eventDate: shortDate(eventDate) || null,
    eventTime: str(j.eventTime).replace(/\s*[–-]\s*/, ' to ') || null,
    location: str(j.location) || null,
    bookingCode: eventDate && applicationId ? `${eventDate.replace(/-/g, '')}_${applicationId.slice(0, 5)}` : null,
  };
}

/** The phone notification for an admin decision. */
function pushFor(event: string, v: Record<string, string | null>, jobId: string): PushMessage {
  const job = v.jobTitle || 'your job';
  const when = [v.eventDate, v.eventTime?.split(' to ')[0]].filter(Boolean).join(', ');
  switch (event) {
    case 'approved':
      return { title: 'Your account is approved 🎉', body: 'Welcome to KD Ascend! You can now browse and apply for jobs.', data: { type: 'account' } };
    case 'rejected':
      return {
        title: 'Your profile needs changes',
        body: v.reason ? `Your profile couldn’t be approved: ${v.reason}` : 'Your profile couldn’t be approved. Open the app to see what to fix.',
        data: { type: 'account' },
      };
    case 'blacklisted':
      return { title: 'Your account has been blocked', body: 'Open the app for details.', data: { type: 'account' } };
    case 'restored':
      return { title: 'Your account is active again', body: 'You can apply for jobs again.', data: { type: 'account' } };
    case 'bookingConfirmed':
      return { title: 'Booking confirmed ✅', body: `${job}${when ? ` · ${when}` : ''}. See you there!`, data: { type: 'booking', jobId } };
    case 'bookingNotConfirmed':
      return { title: 'Booking not confirmed', body: `Your application for ${job} wasn’t selected this time.`, data: { type: 'booking', jobId } };
    default:
      return { title: 'KD Ascend', body: 'You have a new update.', data: {} };
  }
}

/** New job published: tell every approved member once (jobs/{id}.pushedAt stops repeats). */
async function pushNewJob(jobId: string) {
  if (!jobId) return { pushed: 0, error: 'Missing job.' };
  const ref = adminDb().doc(`jobs/${jobId}`);
  const claimed = await adminDb().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.get('status') !== 'open' || snap.get('pushedAt')) return null;
    tx.update(ref, { pushedAt: FieldValue.serverTimestamp() });
    return snap.data() ?? {};
  });
  if (!claimed) return { pushed: 0, skipped: true };
  const parts = [str(claimed.corporateName), shortDate(str(claimed.eventDate)), str(claimed.salary) ? `$${str(claimed.salary)}/hr` : '']
    .filter(Boolean)
    .join(' · ');
  try {
    const { phones, members } = await pushToApprovedMembers({
      title: `New job: ${str(claimed.title) || 'Job opening'} 💼`,
      body: parts ? `${parts}. Tap to apply before slots fill up!` : 'Tap to see the details and apply.',
      data: { type: 'newJob', jobId },
    });
    return { pushed: phones, members };
  } catch (e) {
    await ref.update({ pushedAt: FieldValue.delete() }).catch(() => undefined);
    return { pushed: 0, error: (e as Error).message };
  }
}

const money = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? `$${n.toFixed(2)}` : 'Your payment');

/** A payout or penalty changed status: tell the member once per status (paymentTransactions/{id}.pushedStatus). */
async function pushPayment(paymentId: string) {
  if (!paymentId) return { pushed: 0, error: 'Missing payment.' };
  const ref = adminDb().doc(`paymentTransactions/${paymentId}`);
  const snap = await ref.get();
  const p = snap.data();
  const uid = str(p?.userUid);
  if (!p || !uid || p.status === 'draft' || p.pushedStatus === p.status) return { pushed: 0, skipped: true };
  const forJob = p.jobIdLabel ? ` for ${p.jobIdLabel}` : '';
  let msg: PushMessage | null = null;
  if (p.type === 'payout') {
    if (p.status === 'pending') msg = { title: 'Payment processing ⏳', body: `${money(p.amount)}${forJob} is being processed.` };
    else if (p.status === 'completed') msg = { title: 'Payment received 💰', body: `${money(p.amount)}${forJob} has been paid to you.` };
    else if (p.status === 'failed')
      msg = { title: 'Payment failed', body: `We couldn’t pay ${money(p.amount)}${forJob}. Please check your payment details in the app.` };
  } else if (p.type === 'penalty' && p.status === 'pending') {
    msg = {
      title: 'Late-cancellation penalty',
      body: `A ${money(p.amount)} penalty was added${forJob}. It will be deducted once the admin confirms it.`,
    };
  } else if (p.type === 'penalty' && p.status === 'completed') {
    msg = { title: 'Penalty deducted', body: `${money(p.amount)} late-cancellation penalty${forJob} has been deducted.` };
  }
  if (!msg) return { pushed: 0, skipped: true };
  try {
    const pushed = await pushToUser(uid, { ...msg, data: { type: 'payment' } });
    await ref.update({ pushedStatus: p.status }).catch(() => undefined);
    return { pushed };
  } catch (e) {
    return { pushed: 0, error: (e as Error).message };
  }
}

async function jobInfo(jobId: string) {
  const snap = await adminDb().doc(`jobs/${jobId}`).get();
  if (!snap.exists) throw new Error('Job not found.');
  const j = snap.data() ?? {};
  return {
    title: str(j.title) || 'Your job',
    date: shortDate(str(j.eventDate)),
    time: str(j.eventTime).split(/\s*[–-]\s*/)[0],
    location: str(j.location),
  };
}

/** Members holding a pending or confirmed booking on the job. */
async function bookedMembers(jobId: string): Promise<string[]> {
  const apps = await adminDb().collection(`jobs/${jobId}/applications`).where('status', 'in', ['pending', 'approved']).get();
  return apps.docs.map((d) => str(d.get('userUid'))).filter(Boolean);
}

/** Job cancelled or its date / time / place changed: tell everyone booked on it. */
async function pushJobMembers(jobId: string, kind: 'cancelled' | 'changed') {
  if (!jobId) return { pushed: 0, error: 'Missing job.' };
  try {
    const [j, uids] = await Promise.all([jobInfo(jobId), bookedMembers(jobId)]);
    const when = [j.date, j.time].filter(Boolean).join(', ');
    const msg: PushMessage =
      kind === 'cancelled'
        ? { title: 'Job cancelled ❌', body: `${j.title}${when ? ` on ${when}` : ''} has been cancelled.`, data: { type: 'booking', jobId } }
        : {
            title: 'Job details updated',
            body: `${j.title} is now ${when ? `on ${when}` : 'updated'}${j.location ? ` at ${j.location}` : ''}. Please check the details.`,
            data: { type: 'booking', jobId },
          };
    return { pushed: await pushToUsers(uids, msg) };
  } catch (e) {
    return { pushed: 0, error: (e as Error).message };
  }
}

/** Admin added the member to a job from the dashboard. */
async function pushBookingAdded(jobId: string, applicationId: string) {
  if (!jobId || !applicationId) return { pushed: 0, error: 'Missing booking.' };
  try {
    const app = await adminDb().doc(`jobs/${jobId}/applications/${applicationId}`).get();
    const uid = str(app.get('userUid'));
    if (!uid) return { pushed: 0, skipped: true };
    const j = await jobInfo(jobId);
    const pushed = await pushToUser(uid, {
      title: 'You’ve been added to a job 📋',
      body: `${j.title}${j.date ? ` · ${j.date}` : ''}. We’ll let you know once it’s confirmed.`,
      data: { type: 'booking', jobId },
    });
    return { pushed };
  } catch (e) {
    return { pushed: 0, error: (e as Error).message };
  }
}

/** An identity document was verified or rejected. */
async function pushDocument(uid: string, status: string, label: string) {
  if (!uid || (status !== 'verified' && status !== 'rejected')) return { pushed: 0, error: 'Invalid request.' };
  const doc = label.slice(0, 80) || 'document';
  const msg: PushMessage =
    status === 'verified'
      ? { title: 'Document verified ✅', body: `Your ${doc} has been verified.`, data: { type: 'account' } }
      : { title: 'Document rejected', body: `Your ${doc} couldn’t be verified. Please upload it again in the app.`, data: { type: 'account' } };
  try {
    return { pushed: await pushToUser(uid, msg) };
  } catch (e) {
    return { pushed: 0, error: (e as Error).message };
  }
}

export async function POST(req: Request) {
  try {
    const header = req.headers.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return NextResponse.json({ sent: false, error: 'Sign in again.' }, { status: 401 });
    let callerUid: string;
    try {
      callerUid = (await adminAuth().verifyIdToken(token)).uid;
    } catch (e) {
      if (e instanceof ConfigError) throw e;
      return NextResponse.json({ sent: false, error: 'Sign in again.' }, { status: 401 });
    }
    const isAdmin = (await adminDb().doc(`admins/${callerUid}`).get()).exists;
    if (!isAdmin) return NextResponse.json({ sent: false, error: 'Admins only.' }, { status: 403 });

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const event = str(body.event);

    // Push-only events: a new job for all approved members, a payout paid to one member.
    if (event === 'newJob') return NextResponse.json(await pushNewJob(str(body.jobId)));
    if (event === 'paymentCompleted' || event === 'paymentUpdate') return NextResponse.json(await pushPayment(str(body.paymentId)));
    if (event === 'jobCancelled') return NextResponse.json(await pushJobMembers(str(body.jobId), 'cancelled'));
    if (event === 'jobChanged') return NextResponse.json(await pushJobMembers(str(body.jobId), 'changed'));
    if (event === 'bookingAdded') return NextResponse.json(await pushBookingAdded(str(body.jobId), str(body.applicationId)));
    if (event === 'documentStatus') return NextResponse.json(await pushDocument(str(body.uid), str(body.status), str(body.label)));
    // Admin "Send test notification" on a user's page: reports phones and delivery results.
    if (event === 'testPush') {
      const target = str(body.uid);
      if (!target) return NextResponse.json({ error: 'Missing user.' }, { status: 400 });
      try {
        return NextResponse.json(await testPushToUser(target));
      } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 502 });
      }
    }
    if (event === 'removePushToken') {
      const target = str(body.uid);
      const token = typeof body.token === 'string' ? body.token : '';
      if (!target || !token) return NextResponse.json({ error: 'Missing user or phone.' }, { status: 400 });
      try {
        await removePushToken(target, token);
        return NextResponse.json({ removed: true });
      } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 400 });
      }
    }
    // Delete a member: profile + login, so their email can sign up again.
    if (event === 'deleteUser') {
      const target = str(body.uid);
      if (!target) return NextResponse.json({ error: 'Missing user.' }, { status: 400 });
      try {
        await deleteMemberAccount(target);
        return NextResponse.json({ deleted: true });
      } catch (e) {
        return NextResponse.json({ deleted: false, error: (e as Error).message }, { status: 500 });
      }
    }

    const uid = str(body.uid);
    const template = EVENTS[event];
    if (!uid || !template) return NextResponse.json({ sent: false, error: 'Invalid request.' }, { status: 400 });
    const reason = str(body.reason).slice(0, 500) || null;

    let vars: Record<string, string | null> = { reason };
    const jobId = str(body.jobId);
    if (template === 'bookingConfirmed' || template === 'bookingNotConfirmed') {
      if (!jobId) return NextResponse.json({ sent: false, error: 'Missing job.' }, { status: 400 });
      vars = { ...vars, ...(await jobVars(jobId, str(body.applicationId))) };
    }

    // Email and push go out together; one failing doesn't stop the other.
    const [mail, push] = await Promise.allSettled([
      sendUserEmail(uid, template, vars),
      pushToUser(uid, pushFor(event, vars, jobId)),
    ]);
    const pushed = push.status === 'fulfilled' ? push.value : 0;
    if (push.status === 'rejected') console.error(`[api/admin/notify] push ${event} to ${uid}`, push.reason);
    // A booking confirmed when the shift is already within the hour (or the day) gets its reminder now,
    // not at the next scheduled run.
    if (event === 'bookingConfirmed') await runShiftReminders().catch((e) => console.error('[api/admin/notify] reminders', e));
    if (mail.status === 'fulfilled') return NextResponse.json({ sent: true, to: mail.value, pushed });

    const e = mail.reason;
    if (e instanceof ConfigError) throw e;
    console.error(`[api/admin/notify] ${template} to ${uid}`, e);
    const msg = (e as Error).message || 'Could not send the email.';
    // Mail server errors (e.g. Gmail login refused) are technical: keep the reply short.
    const friendly = /no email address|not found/i.test(msg) ? msg : `Mail server error: ${msg.slice(0, 160)}`;
    return NextResponse.json({ sent: false, error: friendly, pushed }, { status: 502 });
  } catch (e) {
    if (e instanceof ConfigError) return NextResponse.json({ sent: false, error: 'Email server not set up (SMTP settings missing).' }, { status: 503 });
    console.error('[api/admin/notify]', e);
    return NextResponse.json({ sent: false, error: 'Something went wrong.' }, { status: 500 });
  }
}
