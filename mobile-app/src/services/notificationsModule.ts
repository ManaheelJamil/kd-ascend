/**
 * expo-notifications, loaded lazily so an older build without the native module still runs
 * (just without phone notifications). Shared by push notifications and shift reminders.
 */
import { Platform } from 'react-native';

export type NotificationsModule = typeof import('expo-notifications');

/** Android channel for everything the app shows (push and reminders). */
export const ANDROID_CHANNEL = 'default';

let N: NotificationsModule | null | undefined;

export function notificationsModule(): NotificationsModule | null {
  if (N !== undefined) return N;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    N = require('expo-notifications') as NotificationsModule;
    // Show banners even while the app is open, like Instagram.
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

let channelReady = false;
export async function ensureAndroidChannel(n: NotificationsModule) {
  if (Platform.OS !== 'android' || channelReady) return;
  await n.setNotificationChannelAsync(ANDROID_CHANNEL, {
    name: 'KD Ascend',
    importance: n.AndroidImportance.MAX,
    sound: 'default',
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#FF8241',
    lockscreenVisibility: n.AndroidNotificationVisibility.PUBLIC,
  });
  channelReady = true;
}

let asked = false;
/** Asks once per app run; true when notifications are allowed. */
export async function ensurePermission(n: NotificationsModule): Promise<boolean> {
  const current = await n.getPermissionsAsync();
  if (current.granted) return true;
  if (asked || !current.canAskAgain) return false;
  asked = true;
  return (await n.requestPermissionsAsync()).granted;
}
