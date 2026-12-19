/** Parse "9:00 AM – 5:00 PM" style ranges to minutes-from-midnight; overlap if same calendar day. */

function toMinutes(h: number, m: number, ap: string): number {
  let hour = h % 12;
  if (ap.toUpperCase() === 'PM') hour += 12;
  if (ap.toUpperCase() === 'AM' && h === 12) hour = 0;
  return hour * 60 + m;
}

export function parseEventTimeRange(eventTime: string): { startMin: number; endMin: number } | null {
  const m = eventTime.trim().match(
    /(\d{1,2}):(\d{2})\s*(AM|PM)\s*[–-]\s*(\d{1,2}):(\d{2})\s*(AM|PM)/i,
  );
  if (!m) return null;
  const startMin = toMinutes(Number(m[1]), Number(m[2]), m[3]);
  let endMin = toMinutes(Number(m[4]), Number(m[5]), m[6]);
  // Overnight shift ("6:00 PM - 12:00 AM", "10:00 PM - 6:00 AM"): it ends the next day.
  if (endMin <= startMin) endMin += 24 * 60;
  return { startMin, endMin };
}

/** "18:30" (from <input type="time">) → "6:30 PM". */
export function to12h(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** Minutes from midnight → "18:30" for <input type="time">. */
export function to24h(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Start / end pickers → the stored "6:30 PM - 9:00 PM" text the app and reminders read. */
export function formatEventTime(start24: string, end24: string): string {
  return start24 && end24 ? `${to12h(start24)} - ${to12h(end24)}` : '';
}

/** Job times are Singapore wall-clock time (UTC+8, no daylight saving), whatever timezone the device or browser is in. */
export const JOB_TZ_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Epoch ms for a Singapore date + minutes after midnight (minutes may exceed 1440). */
export function singaporeMs(y: number, m: number, d: number, minutesAfterMidnight = 0): number {
  return Date.UTC(y, m - 1, d) - JOB_TZ_OFFSET_MS + minutesAfterMidnight * 60_000;
}

/** Singapore wall-clock start of the shift (event date + range start from eventTime). */
export function eventStartMs(eventDate: string, eventTime: string): number | null {
  const range = parseEventTimeRange(eventTime);
  if (!range || !eventDate.trim()) return null;
  const parts = eventDate.split('-').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  const h = Math.floor(range.startMin / 60);
  const min = range.startMin % 60;
  return singaporeMs(y, m, d, h * 60 + min);
}

/** Singapore wall-clock end of the shift; an overnight shift ends the next day. Null when the date or time can't be read. */
export function eventEndMs(eventDate: string, eventTime: string): number | null {
  const range = parseEventTimeRange(eventTime);
  if (!range || !eventDate.trim()) return null;
  const parts = eventDate.split('-').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  return singaporeMs(y, m, d, range.endMin);
}

export function assumedHoursFromEventTime(eventTime: string, fallback = 6): number {
  const range = parseEventTimeRange(eventTime);
  if (!range) return fallback;
  const hrs = (range.endMin - range.startMin) / 60;
  return Math.round(hrs * 10) / 10;
}

export function eventSlotOverlaps(
  dateA: string,
  timeA: string,
  dateB: string,
  timeB: string,
): boolean {
  const a = slotMinutes(dateA, timeA);
  const b = slotMinutes(dateB, timeB);
  if (!a || !b) return false;
  // Overlapping, or less than 1 hour between them (same rule as the app). Works across dates / overnight.
  return a[0] < b[1] + MIN_GAP_MIN && b[0] < a[1] + MIN_GAP_MIN;
}

/** Members need at least 1 hour between two bookings. */
export const MIN_GAP_MIN = 60;

/** [start, end] in minutes since 1970 (wall clock); an unreadable time counts as the whole day. */
function slotMinutes(date: string, time: string): [number, number] | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec((date || '').trim());
  if (!d) return null;
  const day = Date.UTC(+d[1], +d[2] - 1, +d[3]) / 60000;
  const r = parseEventTimeRange(time);
  return r ? [day + r.startMin, day + r.endMin] : [day, day + 24 * 60 - 1];
}