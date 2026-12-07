import { useEffect } from 'react';
import { syncShiftReminders } from '../services/shiftReminders';

/**
 * Shift reminders (1 day / 1 hour before) now come from the server as push popups
 * (kd-ascend-admin/src/server/reminders.ts), so they arrive even if the app was never opened.
 * Older builds scheduled them on the phone; this clears any of those so nothing arrives twice.
 */
export function useShiftReminderSync(uid: string | undefined) {
  useEffect(() => {
    if (!uid) return;
    void syncShiftReminders([], false);
  }, [uid]);
}
