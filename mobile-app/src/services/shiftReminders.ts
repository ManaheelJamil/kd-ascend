/**
 * Phone notifications 1 day and 1 hour before each confirmed shift.
 * They are scheduled on the device (expo-notifications), so they arrive even when the app is closed.
 * Kept in step with My Bookings: a cancelled or rejected booking, a changed time, or "Job Reminders"
 * turned off in Notification Settings removes / moves the reminders.
 */
import { Platform } from 'react-native';
import { bookingState, eventStartMs, parseEventTimeRange, type Booking } from './jobsService';
import { REMINDER_DAY_MS, REMINDER_HOUR_MS } from './notificationsService';

type NotificationsModule = typeof import('expo-notifications');

// Loaded lazily so an older build without the native module still runs (just without phone reminders).
let N: NotificationsModule | null | undefined;
function mod(): NotificationsModule | null {
  if (N !== undefined) return N;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    N = require('expo-notifications') as NotificationsModule;
    N.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
  } catch {
    N = null;
  }
  return N;
}

const PREFIX = 'kd-shift-';
const CHANNEL = 'job-reminders';

type Wanted = { id: string; at: number; title: string; body: string; jobId: string };

function startTime(eventTime: string): string {
  const m = (eventTime || '').match(/^\s*(\d{1,2}:\d{2}\s*[AP]M)/i);
  return m ? m[1].replace(/\s+/, ' ').toUpperCase() : 'the scheduled time';
}

/** The reminders that should exist right now. */
export function wantedReminders(bookings: Booking[], now = Date.now()): Wanted[] {
  const out: Wanted[] = [];
  for (const b of bookings) {
    if (bookingState(b, now) !== 'confirmed') continue;
    // No readable start time ("7:00 -- 8:00"): don't guess a reminder time.
    if (!parseEventTimeRange(b.job.eventTime)) continue;
    const start = eventStartMs(b.job);
    if (start == null || start <= now) continue;
    const where = `${b.job.corporateName}, ${b.job.title}`;
    const at = startTime(b.job.eventTime);
    // A booking confirmed less than a day ahead still gets its "1 day" reminder, a minute after confirmation.
    const confirmedAt = (b.app.statusUpdatedAtMs ?? 0) + 60_000;
    const day = Math.max(start - REMINDER_DAY_MS, confirmedAt);
    const hour = Math.max(start - REMINDER_HOUR_MS, confirmedAt);
    const dayWord = (t: number) => (new Date(start).toDateString() === new Date(t).toDateString() ? 'today' : 'tomorrow');
    // Times already passed are skipped (delivered earlier, or the app wasn't open in time).
    if (day > now + 5_000 && day < start - 2 * REMINDER_HOUR_MS) {
      out.push({
        id: `${PREFIX}day-${b.app.id}-${b.job.id}`,
        at: day,
        title: `Shift ${dayWord(day)}`,
        body: `Your shift for ${where} starts ${dayWord(day)} at ${at}. Don't be late!`,
        jobId: b.job.id,
      });
    }
    if (hour > now + 5_000 && hour < start) {
      out.push({
        id: `${PREFIX}hour-${b.app.id}-${b.job.id}`,
        at: hour,
        title: 'Your shift starts in 1 hour',
        body: `${where} starts at ${at}${b.job.location ? ` at ${b.job.location}` : ''}. Please be on time!`,
        jobId: b.job.id,
      });
    }
  }
  return out;
}

let permissionAsked = false;

async function canNotify(n: NotificationsModule): Promise<boolean> {
  const current = await n.getPermissionsAsync();
  if (current.granted) return true;
  if (permissionAsked || !current.canAskAgain) return false;
  permissionAsked = true;
  const asked = await n.requestPermissionsAsync();
  return asked.granted;
}

let running: Promise<void> = Promise.resolve();

/** Brings the scheduled phone reminders in line with the bookings. Safe to call often. */
export function syncShiftReminders(bookings: Booking[], enabled: boolean): Promise<void> {
  running = running.then(() => doSync(bookings, enabled)).catch((e) => console.warn('[reminders]', e));
  return running;
}

async function doSync(bookings: Booking[], enabled: boolean) {
  const n = mod();
  if (!n) return;
  const wanted = enabled ? wantedReminders(bookings) : [];
  const scheduled = (await n.getAllScheduledNotificationsAsync()).filter((r) => r.identifier.startsWith(PREFIX));
  const wantedById = new Map(wanted.map((w) => [w.id, w]));

  // Remove reminders for bookings that are gone, moved or switched off.
  for (const r of scheduled) {
    const w = wantedById.get(r.identifier);
    const at = Number((r.content.data as { at?: unknown } | undefined)?.at);
    if (!w || at !== w.at) await n.cancelScheduledNotificationAsync(r.identifier);
    else wantedById.delete(r.identifier); // already scheduled correctly
  }
  if (!wantedById.size) return;
  if (!(await canNotify(n))) return;

  if (Platform.OS === 'android') {
    await n.setNotificationChannelAsync(CHANNEL, {
      name: 'Job reminders',
      importance: n.AndroidImportance.HIGH,
    });
  }
  for (const w of wantedById.values()) {
    await n.scheduleNotificationAsync({
      identifier: w.id,
      content: { title: w.title, body: w.body, data: { at: w.at, jobId: w.jobId, type: 'shiftReminder' }, sound: true },
      trigger: { type: n.SchedulableTriggerInputTypes.DATE, date: new Date(w.at), channelId: CHANNEL },
    });
  }
}
