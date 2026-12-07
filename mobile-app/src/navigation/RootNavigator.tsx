import React, { useEffect, useMemo, useState } from 'react';
import { Alert } from 'react-native';
import { NavigationContainer, DefaultTheme, CommonActions, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../context/AuthContext';
import { isOnboardingComplete, type UserDoc } from '../services/userService';
import type { FirebaseAuthTypes } from '@react-native-firebase/auth';
import type { OnboardingRoute, RootStackParamList } from './types';
import { colors } from '../theme';
import { config } from '../config';
import { useResetLink } from './resetLink';
import { registerPushToken, type PushData } from '../services/pushService';
import { notificationsModule } from '../services/notificationsModule';
import { useShiftReminderSync } from '../hooks/useShiftReminderSync';

const navRef = createNavigationContainerRef<RootStackParamList>();

import SplashScreen from '../screens/SplashScreen';
import LoginScreen from '../screens/LoginScreen';
import SignUpScreen from '../screens/SignUpScreen';
import ForgotPasswordScreen from '../screens/ForgotPasswordScreen';
import ResetVerifyScreen from '../screens/ResetVerifyScreen';
import CreateNewPasswordScreen from '../screens/CreateNewPasswordScreen';
import VerifyPhoneScreen from '../screens/VerifyPhoneScreen';
import VerifyEmailScreen from '../screens/VerifyEmailScreen';
import PersonalInfoScreen from '../screens/PersonalInfoScreen';
import IdentityUploadScreen from '../screens/IdentityUploadScreen';
import PayoutMethodScreen from '../screens/PayoutMethodScreen';
import PayNowDetailsScreen from '../screens/PayNowDetailsScreen';
import BankDetailsScreen from '../screens/BankDetailsScreen';
import BookingsScreen from '../screens/BookingsScreen';
import BookingDetailScreen from '../screens/BookingDetailScreen';
import JobDetailScreen from '../screens/JobDetailScreen';
import JobSearchScreen from '../screens/JobSearchScreen';
import HomeScreen from '../screens/HomeScreen';
import AccountStatusScreen from '../screens/AccountStatusScreen';
import AccountScreen from '../screens/AccountScreen';
import EditProfileScreen from '../screens/EditProfileScreen';
import NotificationSettingsScreen from '../screens/NotificationSettingsScreen';
import HelpSupportScreen from '../screens/HelpSupportScreen';
import ContactAdminScreen from '../screens/ContactAdminScreen';
import ReportIssueScreen from '../screens/ReportIssueScreen';
import EarningsScreen from '../screens/EarningsScreen';
import NotificationsScreen from '../screens/NotificationsScreen';
import IdentityDocumentsScreen from '../screens/IdentityDocumentsScreen';
import UploadDocumentScreen from '../screens/UploadDocumentScreen';
import PaymentDetailsScreen from '../screens/PaymentDetailsScreen';
import ResubmitScreen from '../screens/ResubmitScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();

type Target =
  | { kind: 'splash' }
  | { kind: 'auth' }
  | { kind: 'onboarding'; initial: OnboardingRoute }
  | { kind: 'status' }
  | { kind: 'app' };

/**
 * Where an unfinished account resumes. Uses the data already saved as well as onboardingStep,
 * so a user who signs in again never repeats a step they completed (e.g. Personal Info).
 */
function firstOnboardingRoute(p: UserDoc): OnboardingRoute {
  if (!p.phoneVerified) return 'VerifyPhone';
  if (!p.emailVerified) return 'VerifyEmail';
  if (p.identityDocument || p.identityDocuments || p.onboardingStep === 'payout') return 'PayoutMethod';
  if (p.profile?.fullName || p.onboardingStep === 'identity') return 'IdentityUpload';
  return 'PersonalInfo';
}

function computeTarget(
  initializing: boolean,
  user: FirebaseAuthTypes.User | null,
  profile: UserDoc | null,
  profileLoaded: boolean,
): Target {
  if (initializing) return { kind: 'splash' };
  if (!user) return { kind: 'auth' };
  if (!profileLoaded || !profile) return { kind: 'splash' };
  // Admin decisions win over everything else and apply immediately (the profile is a live listener).
  if (profile.status === 'blacklisted' || profile.status === 'rejected') return { kind: 'status' };
  // Approved by an admin (including accounts the admin created) → straight to Home on every sign-in.
  if (profile.status === 'approved') return { kind: 'app' };
  // Approved before and now re-checking an edited profile / new document: keeps using the app
  // (the Account card shows "Unverified" until an admin approves again).
  // (Not after a resubmission from blocked / rejected: those wait for the admin first.)
  if (profile.status === 'under_review' && profile.approvedAt && !profile.resubmittedFrom) return { kind: 'app' };
  // Finished onboarding (all details already saved) and waiting for review → "Waiting for Approval".
  // A returning user, e.g. after a password reset, never fills the profile in again.
  if (profile.status === 'under_review' || isOnboardingComplete(profile)) {
    return { kind: 'status' };
  }
  return { kind: 'onboarding', initial: firstOnboardingRoute(profile) };
}

const ONBOARDING_SCREENS: Record<OnboardingRoute, React.ComponentType<any>> = {
  VerifyPhone: VerifyPhoneScreen,
  VerifyEmail: VerifyEmailScreen,
  PersonalInfo: PersonalInfoScreen,
  IdentityUpload: IdentityUploadScreen,
  PayoutMethod: PayoutMethodScreen,
  PayNowDetails: PayNowDetailsScreen,
  BankDetails: BankDetailsScreen,
};

const navTheme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.dark } };

export default function RootNavigator({ fontsReady }: { fontsReady: boolean }) {
  const { initializing, user, profile, profileLoaded, routingLocked } = useAuth();
  const [minSplashDone, setMinSplashDone] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setMinSplashDone(true), config.splashMinMs);
    return () => clearTimeout(t);
  }, []);

  const live = computeTarget(initializing, user, profile, profileLoaded);
  const [target, setTarget] = useState<Target>(live);

  // Only move between groups when nothing has locked routing.
  const liveKey = live.kind === 'onboarding' ? `onboarding` : live.kind;
  useEffect(() => {
    if (routingLocked) return;
    setTarget((current) => {
      const currentKey = current.kind === 'onboarding' ? 'onboarding' : current.kind;
      return currentKey === liveKey ? current : live;
    });
  }, [liveKey, routingLocked]); // eslint-disable-line react-hooks/exhaustive-deps

  const showSplash = !fontsReady || !minSplashDone || target.kind === 'splash';

  // Password reset link from the email: open Create New Password with the link's token.
  const resetLink = useResetLink();
  const [navReady, setNavReady] = useState(false);
  useEffect(() => {
    if (!resetLink.token || showSplash || !navReady || !navRef.isReady()) return;
    const token = resetLink.token;
    resetLink.clear();
    if (target.kind !== 'auth') {
      Alert.alert('Already signed in', 'Log out first, then open the reset link from your email again.');
      return;
    }
    navRef.dispatch(
      CommonActions.reset({
        index: 1,
        routes: [{ name: 'Login' }, { name: 'CreateNewPassword', params: { mode: 'email', resetToken: token } }],
      }),
    );
  }, [resetLink.token, showSplash, navReady, target.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (showSplash) setNavReady(false);
  }, [showSplash]);

  // Push notifications: register this phone once signed in, and open the right screen when one is tapped.
  const uid = user?.uid;
  useEffect(() => {
    if (uid && profileLoaded) void registerPushToken(uid);
  }, [uid, profileLoaded]);

  // Shift reminders on the phone, whichever screen is open (only for members in the main app).
  useShiftReminderSync(target.kind === 'app' ? uid : undefined);

  const [tapped, setTapped] = useState<PushData | null>(null);
  useEffect(() => {
    const n = notificationsModule();
    if (!n) return;
    // Opened from a notification while the app was closed.
    void n.getLastNotificationResponseAsync().then((r) => {
      if (r) setTapped((r.notification.request.content.data ?? {}) as PushData);
    });
    const sub = n.addNotificationResponseReceivedListener((r) => {
      setTapped((r.notification.request.content.data ?? {}) as PushData);
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!tapped || target.kind !== 'app' || !navReady || !navRef.isReady()) return;
    const d = tapped;
    setTapped(null);
    if ((d.type === 'booking' || d.type === 'shiftReminder') && d.jobId) navRef.navigate('BookingDetail', { jobId: d.jobId });
    else if (d.type === 'newJob' && d.jobId) navRef.navigate('JobDetail', { jobId: d.jobId });
    else if (d.type === 'payment') navRef.navigate('Earnings');
    else if (d.type === 'account') navRef.navigate('Home');
    else navRef.navigate('Notifications');
  }, [tapped, target.kind, navReady]);

  // The first screen registered in a group is the one shown when the group mounts.
  const onboardingOrder = useMemo(() => {
    if (target.kind !== 'onboarding') return [];
    const all = Object.keys(ONBOARDING_SCREENS) as OnboardingRoute[];
    return [target.initial, ...all.filter((r) => r !== target.initial)];
  }, [target]);

  if (showSplash) return <SplashScreen />;

  return (
    <NavigationContainer ref={navRef} theme={navTheme} onReady={() => setNavReady(true)}>
      <Stack.Navigator screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
        {target.kind === 'auth' && (
          <Stack.Group>
            <Stack.Screen name="Login" component={LoginScreen} />
            <Stack.Screen name="SignUp" component={SignUpScreen} />
            <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
            <Stack.Screen name="ResetVerify" component={ResetVerifyScreen} />
            <Stack.Screen name="CreateNewPassword" component={CreateNewPasswordScreen} />
          </Stack.Group>
        )}
        {target.kind === 'onboarding' && (
          <Stack.Group>
            {onboardingOrder.map((name) => (
              <Stack.Screen key={name} name={name} component={ONBOARDING_SCREENS[name]} />
            ))}
          </Stack.Group>
        )}
        {target.kind === 'status' && (
          <Stack.Group>
            <Stack.Screen name="AccountStatus" component={AccountStatusScreen} />
            <Stack.Screen name="Resubmit" component={ResubmitScreen} />
            <Stack.Screen name="PaymentDetails" component={PaymentDetailsScreen} />
          </Stack.Group>
        )}
        {target.kind === 'app' && (
          <Stack.Group>
            <Stack.Screen name="Home" component={HomeScreen} options={{ animation: 'none' }} />
            <Stack.Screen name="Account" component={AccountScreen} options={{ animation: 'none' }} />
            <Stack.Screen name="Bookings" component={BookingsScreen} options={{ animation: 'none' }} />
            <Stack.Screen name="JobSearch" component={JobSearchScreen} />
            <Stack.Screen name="JobDetail" component={JobDetailScreen} />
            <Stack.Screen name="BookingDetail" component={BookingDetailScreen} />
            <Stack.Screen name="Earnings" component={EarningsScreen} options={{ animation: 'none' }} />
            <Stack.Screen name="Notifications" component={NotificationsScreen} />
            <Stack.Screen name="EditProfile" component={EditProfileScreen} />
            <Stack.Screen name="IdentityDocuments" component={IdentityDocumentsScreen} />
            <Stack.Screen name="UploadDocument" component={UploadDocumentScreen} />
            <Stack.Screen name="PaymentDetails" component={PaymentDetailsScreen} />
            <Stack.Screen name="NotificationSettings" component={NotificationSettingsScreen} />
            <Stack.Screen name="HelpSupport" component={HelpSupportScreen} />
            <Stack.Screen name="ContactAdmin" component={ContactAdminScreen} />
            <Stack.Screen name="ReportIssue" component={ReportIssueScreen} />
          </Stack.Group>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
