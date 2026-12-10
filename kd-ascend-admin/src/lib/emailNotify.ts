import { auth } from './firebase';

/**
 * Emails a member after an admin action (POST /api/admin/notify; templates in src/server/emailTemplates.ts).
 * Runs in the background: the change is already saved, so a mail problem never blocks the admin.
 * The outcome is announced as a "kd:email" window event, which the toast area shows.
 */
export type EmailEvent =
  | 'approved'
  | 'rejected'
  | 'blacklisted'
  | 'restored'
  | 'bookingConfirmed'
  | 'bookingNotConfirmed';

export type EmailResult = { sent: boolean; to?: string; error?: string; pushed?: number };

export const EMAIL_EVENT = 'kd:email';

const WHAT: Record<EmailEvent, string> = {
  approved: 'Approval email',
  rejected: 'Rejection email',
  blacklisted: 'Blocked-account email',
  restored: 'Account-restored email',
  bookingConfirmed: 'Booking confirmed email',
  bookingNotConfirmed: 'Booking not confirmed email',
};

function announce(event: EmailEvent, r: EmailResult) {
  if (typeof window === 'undefined') return;
  const phone = r.pushed ? ' + app notification' : '';
  const message = r.sent
    ? `${WHAT[event]} sent${r.to ? ` to ${r.to}` : ''}${phone}.`
    : `${WHAT[event]} not sent: ${r.error || 'unknown error'}${phone ? ` (app notification sent)` : ''}`;
  window.dispatchEvent(new CustomEvent(EMAIL_EVENT, { detail: { ok: r.sent, message } }));
}

export async function emailUser(
  uid: string,
  event: EmailEvent,
  extra: { reason?: string; jobId?: string; applicationId?: string } = {},
): Promise<EmailResult> {
  let result: EmailResult;
  try {
    const user = auth.currentUser;
    if (!user) throw new Error('Sign in again.');
    const res = await fetch('/api/admin/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
      body: JSON.stringify({ uid, event, ...extra }),
    });
    const json = (await res.json().catch(() => ({}))) as EmailResult;
    result =
      res.status === 404
        ? { sent: false, error: 'The email service is not deployed yet.' }
        : { sent: !!json.sent, to: json.to, error: json.error, pushed: json.pushed };
  } catch (e) {
    result = { sent: false, error: (e as Error).message || 'Network error.' };
  }
  if (!result.sent) console.warn('[email]', event, uid, result.error);
  announce(event, result);
  return result;
}

/** Push-only notices (no email): a newly published job to all approved members, or a payout paid. */
async function pushOnly(
  body: Record<string, string>,
): Promise<{ pushed: number; members?: number; skipped?: boolean; error?: string }> {
  try {
    const user = auth.currentUser;
    if (!user) throw new Error('Sign in again.');
    const res = await fetch('/api/admin/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { pushed?: number; members?: number; skipped?: boolean; error?: string };
    return { pushed: json.pushed ?? 0, members: json.members, skipped: json.skipped, error: json.error ?? (res.ok ? undefined : `Error ${res.status}`) };
  } catch (e) {
    return { pushed: 0, error: (e as Error).message || 'Network error.' };
  }
}

function say(ok: boolean, message: string) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(EMAIL_EVENT, { detail: { ok, message } }));
}

/** Tells approved members' phones about a job that just became Open (once per job; the server checks). */
export async function pushNewJob(jobId: string) {
  const r = await pushOnly({ event: 'newJob', jobId });
  if (r.skipped) return;
  if (r.error) say(false, `New-job app notification not sent: ${r.error}`);
  else {
    // Every approved member hears about a new job (slots only limit how many can be booked).
    const people = typeof r.members === 'number' ? r.members : r.pushed;
    say(
      true,
      people
        ? `New job notification sent to ${people} approved member${people === 1 ? '' : 's'} with the app.`
        : 'New job posted (no member has app notifications on yet).',
    );
  }
}

/** Payout / penalty status changed: tells the member's phone (once per status; the server checks). */
export async function pushPaymentCompleted(paymentId: string) {
  const r = await pushOnly({ event: 'paymentUpdate', paymentId });
  if (r.error) say(false, `Payment app notification not sent: ${r.error}`);
}

/** Other member-facing changes; only failures are shown. */
export async function pushEvent(body: Record<string, string>, what: string) {
  const r = await pushOnly(body);
  if (r.error) say(false, `${what} app notification not sent: ${r.error}`);
  else if (r.pushed) say(true, `${what}: app notification sent to ${r.pushed} phone${r.pushed === 1 ? '' : 's'}.`);
}

/** Deletes a member on the server: their profile and their login, so the email is free to sign up again. */
export async function deleteUserAccount(uid: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in again.');
  const res = await fetch('/api/admin/notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify({ event: 'deleteUser', uid }),
  });
  const json = (await res.json().catch(() => ({}))) as { deleted?: boolean; error?: string };
  if (!res.ok || !json.deleted) throw new Error(json.error || `Couldn’t delete the user (error ${res.status}).`);
}
