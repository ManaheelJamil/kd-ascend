import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useMyBookings } from './useJobs';
import { loadNotifSettings, onNotifPrefsChange } from '../services/notificationsService';
import { syncShiftReminders } from '../services/shiftReminders';

/**
 * Keeps the phone's 1-day / 1-hour shift reminders in step with My Bookings.
 * Mounted once at the top of the signed-in app (RootNavigator), so it runs whatever screen is open,
 * and again whenever the app comes back to the foreground (e.g. after a "Booking confirmed" popup).
 */
export function useShiftReminderSync(uid: string | undefined) {
  const { bookings, loading } = useMyBookings(uid);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!uid) return;
    let alive = true;
    const refresh = () => void loadNotifSettings(uid).then((s) => alive && setEnabled(s.reminder));
    refresh();
    const off = onNotifPrefsChange(refresh);
    return () => {
      alive = false;
      off();
    };
  }, [uid]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && setTick((t) => t + 1));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!uid || loading || enabled == null) return;
    void syncShiftReminders(bookings, enabled);
  }, [uid, loading, enabled, bookings, tick]);
}
