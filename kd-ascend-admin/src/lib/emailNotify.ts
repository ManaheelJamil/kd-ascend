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

export type EmailResult = { sent: boolean; to?: string; error?: string };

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
  const message = r.sent
    ? `${WHAT[event]} sent${r.to ? ` to ${r.to}` : ''}.`
    : `${WHAT[event]} not sent: ${r.error || 'unknown error'}`;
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
    result = res.status === 404 ? { sent: false, error: 'The email service is not deployed yet.' } : { sent: !!json.sent, to: json.to, error: json.error };
  } catch (e) {
    result = { sent: false, error: (e as Error).message || 'Network error.' };
  }
  if (!result.sent) console.warn('[email]', event, uid, result.error);
  announce(event, result);
  return result;
}
