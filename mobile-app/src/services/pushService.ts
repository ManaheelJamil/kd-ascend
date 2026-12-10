/**
 * Push notifications (Instagram-style banners that arrive even when the app is closed).
 * The phone's Expo push token is saved on users/{uid}.pushTokens; the admin dashboard's
 * server sends to it (src/server/push.ts there) when the admin approves an account or a booking,
 * posts a new job, or pays the member.
 */
import { arrayRemove, arrayUnion, doc, updateDoc } from '@react-native-firebase/firestore';
import { callFunction, db } from '../firebase';
import { ensureAndroidChannel, ensurePermission, notificationsModule } from './notificationsModule';

/** From app.json → expo.extra.eas.projectId. */
const EAS_PROJECT_ID = 'ab983723-18be-49b8-8bd9-9fc950c165d8';

let token: string | null = null;
let registeredFor: string | null = null;

/** Saves this phone's push token on the member's profile. Safe to call on every app start. */
export async function registerPushToken(uid: string): Promise<void> {
  const n = notificationsModule();
  if (!n || registeredFor === uid) return;
  try {
    await ensureAndroidChannel(n);
    if (!(await ensurePermission(n))) return;
    const res = await n.getExpoPushTokenAsync({ projectId: EAS_PROJECT_ID });
    token = res.data;
    try {
      // Server: saves the token on this account and removes it from any other account it was on.
      await callFunction('registerPushToken', { token });
    } catch {
      await updateDoc(doc(db, 'users', uid), { pushTokens: arrayUnion(token) }); // older server: just add it
    }
    registeredFor = uid;
  } catch (e) {
    console.warn('[push] register failed', e);
  }
}

/** Removes this phone from the member's profile (on sign out), so the next person on it gets nothing of theirs. */
export async function unregisterPushToken(uid: string | null | undefined): Promise<void> {
  if (!uid || !token) return;
  try {
    await callFunction('unregisterPushToken', { token }).catch(() =>
      updateDoc(doc(db, 'users', uid), { pushTokens: arrayRemove(token) }),
    );
  } catch (e) {
    console.warn('[push] unregister failed', e);
  }
  registeredFor = null;
}

export type PushData = {
  type?: 'account' | 'booking' | 'newJob' | 'payment' | 'shiftReminder';
  jobId?: string;
};
