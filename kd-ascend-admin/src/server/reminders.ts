/**
 * Shift reminders (phone popup + email): 1 day (24 h) and 1 hour before every confirmed (approved) booking.
 * Run every few minutes by GET /api/cron/reminders (called by the GitHub Actions schedule).
 *
 * Job times are read in JOB_TIMEZONE (default Asia/Singapore), e.g. eventDate "2026-02-14",
 * eventTime "6:00 PM – 12:00 AM". Each reminder is sent once per booking: the application doc
 * records reminderDayFor / reminderHourFor = the shift start it was sent for, so a changed
 * shift time gets new reminders.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from './admin';
import { sendUserEmail } from './otp';
import { pushToUser } from './push';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** The "1 day before" reminder is still sent for a booking confirmed later (e.g. 10 h before), unless the shift is this close. */
const DAY_CUTOFF = 2 * HOUR;
/** The scheduler calls every 5 minutes: send up to 3 minutes early so a reminder lands at the full hour / day, not after it. */
const EARLY = 3 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const jobTimeZone = () => process.env.JOB_TIMEZONE || 'Asia/Singapore';

function parts(utcMs: number, tz: string) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const p = Object.fromEntries(dtf.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, s: +p.second };
}

/** yyyy-mm-dd of a moment, in the time zone. */
export function ymdIn(utcMs: number, tz: string): string {
  const p = parts(utcMs, tz);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** Start of the job's date (midnight) in the zone: used when the time can't be read, the same as the app does. */
export function dayStartMs(eventDate: string, tz = jobTimeZone()): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec((eventDate || '').trim());
  if (!d) return null;
  return zonedToUtc(Number(d[1]), Number(d[2]), Number(d[3]), 0, tz);
}

function offsetMs(utcMs: number, tz: string): number {
  const p = parts(utcMs, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(utcMs / 1000) * 1000;
}

/** Wall-clock time in a zone → UTC ms. */
function zonedToUtc(y: number, m: number, d: number, minutes: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  let t = guess - offsetMs(guess, tz);
  const again = guess - offsetMs(t, tz);
  if (again !== t) t = again;
  return t;
}

function toMinutes(h: number, m: number, ap: string) {
  let hour = h % 12;
  if (ap.toUpperCase() === 'PM') hour += 12;
  return hour * 60 + m;
}

/** Shift start in UTC ms ("6:00 PM – 12:00 AM" → 6 PM on eventDate). Null when the date or time is unreadable. */
export function shiftStartMs(eventDate: string, eventTime: string, tz = jobTimeZone()): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec((eventDate || '').trim());
  if (!d) return null;
  const t = (eventTime || '').trim().match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  // No readable start time ("7:00 -- 8:00"): don't guess when the shift starts.
  if (!t) return null;
  const minutes = toMinutes(Number(t[1]), Number(t[2]), t[3]);
  return zonedToUtc(Number(d[1]), Number(d[2]), Number(d[3]), minutes, tz);
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

function shortDate(iso: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

export type ReminderKind = 'day' | 'hour';

/** Time left until the shift, as shown in the reminder: "1 hour", "35 minutes", "23 hours", "5 hours 20 minutes". */
export function formatTimeLeft(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 57) return `${m} minute${m === 1 ? '' : 's'}`;
  if (m <= 64) return '1 hour';
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (r <= 4) return `${h} hours`;
  if (r >= 56) return `${h + 1} hours`;
  return `${h} hour${h === 1 ? '' : 's'} ${r} minutes`;
}

/** Which reminder (if any) is due for a shift starting at `start`, given what was already sent. */
export function dueReminder(
  start: number,
  now: number,
  sent: { dayFor?: number | null; hourFor?: number | null },
): ReminderKind | null {
  if (start <= now) return null;
  if (now >= start - HOUR - EARLY) return sent.hourFor === start ? null : 'hour';
  if (now >= start - DAY - EARLY && now < start - DAY_CUTOFF) return sent.dayFor === start ? null : 'day';
  return null;
}

export type ReminderRunResult = {
  timeZone: string;
  jobsChecked: number;
  sent: { day: number; hour: number };
  /** How many of those also reached a phone as a popup. */
  pushed: number;
  failed: { uid: string; jobId: string; kind: ReminderKind; error: string }[];
};

export async function runShiftReminders(now = Date.now()): Promise<ReminderRunResult> {
  const tz = jobTimeZone();
  const db = adminDb();
  // A shift needing a reminder starts within the next ~24 h: today, tomorrow or (near midnight) the day after.
  const dates = [0, 1, 2].map((i) => ymdIn(now + i * DAY, tz));
  const jobs = await db.collection('jobs').where('eventDate', 'in', dates).get();
  const result: ReminderRunResult = { timeZone: tz, jobsChecked: 0, sent: { day: 0, hour: 0 }, pushed: 0, failed: [] };

  for (const job of jobs.docs) {
    const j = job.data();
    if (['draft', 'cancelled', 'closed'].includes(str(j.status))) continue;
    const eventDate = str(j.eventDate);
    const start = shiftStartMs(eventDate, str(j.eventTime), tz);
    if (start == null || start <= now || start - now > DAY) continue;
    result.jobsChecked += 1;

    const apps = await job.ref.collection('applications').where('status', '==', 'approved').get();
    for (const app of apps.docs) {
      const a = app.data();
      const uid = str(a.userUid);
      if (!uid) continue;
      const kind = dueReminder(start, now, { dayFor: a.reminderDayFor ?? null, hourFor: a.reminderHourFor ?? null });
      if (!kind) continue;
      const field = kind === 'day' ? 'reminderDayFor' : 'reminderHourFor';

      // Claim it first so two runs at the same time can't both send.
      const claimed = await db.runTransaction(async (tx) => {
        const fresh = await tx.get(app.ref);
        if (fresh.get('status') !== 'approved' || fresh.get(field) === start) return false;
        tx.update(app.ref, { [field]: start, [`${field}At`]: FieldValue.serverTimestamp() });
        return true;
      });
      if (!claimed) continue;

      const sameDay = ymdIn(start, tz) === ymdIn(now, tz);
      const dayWord = sameDay ? 'today' : 'tomorrow';
      const time = str(j.eventTime).split(/\s*[–-]\s*/)[0] || 'the scheduled time';
      const where = [str(j.corporateName), str(j.title)].filter(Boolean).join(', ') || 'your job';
      const left = formatTimeLeft(start - now);
      // Phone popup and email go out together; the reminder counts as sent if either works.
      const [push, mail] = await Promise.allSettled([
        pushToUser(
          uid,
          kind === 'day'
            ? {
                title: `Shift ${dayWord} ⏰`,
                body: `Your shift for ${where} starts ${dayWord} at ${time} (in ${left}). Don’t be late!`,
                data: { type: 'shiftReminder', jobId: job.id },
              }
            : {
                title: `Your shift starts in ${left} ⏰`,
                body: `${where} starts at ${time}${str(j.location) ? ` at ${str(j.location)}` : ''}. Please be on time!`,
                data: { type: 'shiftReminder', jobId: job.id },
              },
        ),
        sendUserEmail(uid, kind === 'day' ? 'shiftReminderDay' : 'shiftReminderHour', {
          jobTitle: str(j.title) || null,
          corporateName: str(j.corporateName) || null,
          eventDate: shortDate(eventDate) || null,
          eventTime: str(j.eventTime).replace(/\s*[–-]\s*/, ' to ') || null,
          location: str(j.location) || null,
          bookingCode: `${eventDate.replace(/-/g, '')}_${app.id.slice(0, 5)}`,
          dayWord,
          timeLeft: left,
        }),
      ]);
      const pushed = push.status === 'fulfilled' && push.value > 0;
      if (pushed || mail.status === 'fulfilled') {
        result.sent[kind] += 1;
        if (pushed) result.pushed += 1;
      } else {
        // Neither went out: give it back so the next run tries again.
        await app.ref.update({ [field]: FieldValue.delete(), [`${field}At`]: FieldValue.delete() }).catch(() => undefined);
        const err = mail.status === 'rejected' ? (mail.reason as Error)?.message : 'no phone registered';
        result.failed.push({ uid, jobId: job.id, kind, error: String(err).slice(0, 200) });
      }
    }
  }
  return result;
}
