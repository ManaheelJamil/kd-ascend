import 'server-only';
import { adminAuth, adminDb } from './admin';

type Handler = (data: Record<string, unknown>, uid: string | null) => Promise<unknown>;

/** A login younger than this may still be in the middle of signing up (profile not saved yet). */
const SIGNUP_GRACE_MS = 15 * 60 * 1000;

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const code = (e: unknown) => (e as { code?: string; errorInfo?: { code?: string } }).errorInfo?.code ?? (e as { code?: string }).code ?? '';

/**
 * Removes a member completely: their profile (users/{uid}) and their login (Firebase Auth), so the
 * email can be used to sign up again. Admin accounts are never removed this way.
 */
export async function deleteMemberAccount(uid: string): Promise<void> {
  const db = adminDb();
  if ((await db.doc(`admins/${uid}`).get()).exists) throw new Error('Admin accounts can’t be deleted here.');
  await db.doc(`users/${uid}`).delete();
  try {
    await adminAuth().deleteUser(uid);
  } catch (e) {
    if (code(e) !== 'auth/user-not-found') throw e;
  }
}

export const accountHandlers: Record<string, Handler> = {
  /**
   * Sign up said "email already exists" but the admin had deleted that member (older dashboard
   * versions deleted only the profile, not the login). If the login has no member profile, isn't an
   * admin, and isn't a sign-up in progress, remove it so the person can register again.
   */
  async releaseDeletedEmail(data) {
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    if (!isEmail(email)) return { released: false };
    let user;
    try {
      user = await adminAuth().getUserByEmail(email);
    } catch (e) {
      if (code(e) === 'auth/user-not-found') return { released: true };
      throw e;
    }
    const db = adminDb();
    const [profile, admin] = await Promise.all([db.doc(`users/${user.uid}`).get(), db.doc(`admins/${user.uid}`).get()]);
    if (profile.exists || admin.exists) return { released: false };
    const created = Date.parse(user.metadata.creationTime);
    if (Number.isFinite(created) && Date.now() - created < SIGNUP_GRACE_MS) return { released: false };
    await adminAuth().deleteUser(user.uid);
    return { released: true };
  },
};
