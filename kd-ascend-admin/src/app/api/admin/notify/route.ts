import { NextResponse } from 'next/server';
import { adminAuth, adminDb, ConfigError } from '@/server/admin';
import { sendUserEmail } from '@/server/otp';
import type { TemplateName } from '@/server/emailTemplates';

/**
 * POST /api/admin/notify — emails a user after an admin action in the dashboard.
 *   headers: Authorization: Bearer <admin's Firebase ID token>
 *   body:    { uid, event, reason?, jobId?, applicationId? }
 *   event:   approved | rejected | blacklisted | restored   (account decisions)
 *            bookingConfirmed | bookingNotConfirmed        (job application approved / rejected; needs jobId)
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
    const uid = str(body.uid);
    const event = str(body.event);
    const template = EVENTS[event];
    if (!uid || !template) return NextResponse.json({ sent: false, error: 'Invalid request.' }, { status: 400 });
    const reason = str(body.reason).slice(0, 500) || null;

    let vars: Record<string, string | null> = { reason };
    if (template === 'bookingConfirmed' || template === 'bookingNotConfirmed') {
      const jobId = str(body.jobId);
      if (!jobId) return NextResponse.json({ sent: false, error: 'Missing job.' }, { status: 400 });
      vars = { ...vars, ...(await jobVars(jobId, str(body.applicationId))) };
    }

    try {
      const to = await sendUserEmail(uid, template, vars);
      return NextResponse.json({ sent: true, to });
    } catch (e) {
      if (e instanceof ConfigError) throw e;
      console.error(`[api/admin/notify] ${template} to ${uid}`, e);
      const msg = (e as Error).message || 'Could not send the email.';
      // Mail server errors (e.g. Gmail login refused) are technical: keep the reply short.
      const friendly = /no email address|not found/i.test(msg) ? msg : `Mail server error: ${msg.slice(0, 160)}`;
      return NextResponse.json({ sent: false, error: friendly }, { status: 502 });
    }
  } catch (e) {
    if (e instanceof ConfigError) return NextResponse.json({ sent: false, error: 'Email server not set up (SMTP settings missing).' }, { status: 503 });
    console.error('[api/admin/notify]', e);
    return NextResponse.json({ sent: false, error: 'Something went wrong.' }, { status: 500 });
  }
}
