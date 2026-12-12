/**
 * Push notifications to the KD Ascend app through Expo's push service.
 * The app saves each phone's Expo push token on users/{uid}.pushTokens (mobile-app/src/services/pushService.ts).
 * Tokens Expo reports as gone (app uninstalled / signed out) are removed.
 * Optional: EXPO_ACCESS_TOKEN on Vercel, only if "Enhanced push security" is turned on in the Expo project.
 */
import { FieldValue, type DocumentData } from 'firebase-admin/firestore';
import { adminDb } from './admin';

export type PushMessage = {
  title: string;
  body: string;
  data?: Record<string, string>;
};

type ExpoTicket = { status: 'ok' | 'error'; id?: string; message?: string; details?: { error?: string } };

const EXPO_URL = 'https://exp.host/--/api/v2/push/send';
const isExpoToken = (t: unknown): t is string => typeof t === 'string' && /^Expo(nent)?PushToken\[.+\]$/.test(t);

/** Sends one message to many tokens. Returns how many Expo accepted; removes dead tokens. */
async function sendToTokens(owners: Map<string, string>, msg: PushMessage, reached?: Set<string>): Promise<number> {
  const tokens = [...owners.keys()];
  let ok = 0;
  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100);
    const res = await fetch(EXPO_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify(
        batch.map((to) => ({
          to,
          title: msg.title,
          body: msg.body,
          data: msg.data ?? {},
          sound: 'default',
          priority: 'high',
          channelId: 'default',
        })),
      ),
    });
    const json = (await res.json().catch(() => ({}))) as { data?: ExpoTicket[]; errors?: { message: string }[] };
    if (!res.ok || !Array.isArray(json.data)) {
      throw new Error(json.errors?.[0]?.message || `Expo push service answered ${res.status}`);
    }
    const dead: { uid: string; token: string }[] = [];
    json.data.forEach((t, k) => {
      if (t.status === 'ok') {
        ok += 1;
        reached?.add(owners.get(batch[k])!);
      }
      else if (t.details?.error === 'DeviceNotRegistered') dead.push({ uid: owners.get(batch[k])!, token: batch[k] });
      else console.warn('[push] ticket error', t.message);
    });
    await Promise.all(
      dead.map((d) =>
        adminDb()
          .doc(`users/${d.uid}`)
          .update({ pushTokens: FieldValue.arrayRemove(d.token) })
          .catch(() => undefined),
      ),
    );
  }
  return ok;
}

function tokensOf(uid: string, data: DocumentData | undefined, into: Map<string, string>) {
  const list = Array.isArray(data?.pushTokens) ? data!.pushTokens : [];
  for (const t of list) if (isExpoToken(t)) into.set(t, uid);
}

/** Push to one member (all their phones). Returns the number of phones reached. */
export async function pushToUser(uid: string, msg: PushMessage): Promise<number> {
  const snap = await adminDb().doc(`users/${uid}`).get();
  const owners = new Map<string, string>();
  tokensOf(uid, snap.data(), owners);
  if (!owners.size) return 0;
  return sendToTokens(owners, msg);
}

/** Push to several members (all their phones). Returns the number of phones reached. */
export async function pushToUsers(uids: string[], msg: PushMessage): Promise<number> {
  const unique = [...new Set(uids.filter(Boolean))];
  if (!unique.length) return 0;
  const db = adminDb();
  const snaps = await db.getAll(...unique.map((u) => db.doc(`users/${u}`)));
  const owners = new Map<string, string>();
  snaps.forEach((d) => tokensOf(d.id, d.data(), owners));
  if (!owners.size) return 0;
  return sendToTokens(owners, msg);
}

/** Push to every approved member. Returns how many phones and how many members (people) were reached. */
export async function pushToApprovedMembers(msg: PushMessage): Promise<{ phones: number; members: number }> {
  const snap = await adminDb().collection('users').where('status', '==', 'approved').get();
  const owners = new Map<string, string>();
  snap.docs.forEach((d) => tokensOf(d.id, d.data(), owners));
  if (!owners.size) return { phones: 0, members: 0 };
  const reached = new Set<string>();
  const phones = await sendToTokens(owners, msg, reached);
  return { phones, members: reached.size };
}

/**
 * Admin "Send test notification": sends to every phone saved on the member and also checks Expo's
 * delivery receipts, so problems after Expo accepts the message (e.g. wrong FCM key) are reported.
 */
export async function testPushToUser(uid: string): Promise<{
  phones: number;
  results: { phone: string; token: string; accepted: boolean; delivered: boolean | null; error?: string; alsoOn: string[] }[];
}> {
  const snap = await adminDb().doc(`users/${uid}`).get();
  const tokens = (Array.isArray(snap.data()?.pushTokens) ? (snap.data()!.pushTokens as unknown[]) : []).filter(isExpoToken);
  if (!tokens.length) return { phones: 0, results: [] };
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}),
  };
  const res = await fetch(EXPO_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(
      tokens.map((to) => ({
        to,
        title: 'Test notification',
        body: 'If you can see this, notifications are working on this phone. ✅',
        data: { type: 'test' },
        sound: 'default',
        priority: 'high',
        channelId: 'default',
      })),
    ),
  });
  const json = (await res.json().catch(() => ({}))) as { data?: ExpoTicket[]; errors?: { message: string }[] };
  if (!res.ok || !Array.isArray(json.data)) throw new Error(json.errors?.[0]?.message || `Expo push service answered ${res.status}`);
  const short = (t: string) => `…${t.slice(-8, -1)}`;
  // Other accounts this same phone is saved on (an old app version kept it after switching accounts).
  const db = adminDb();
  const alsoOn = await Promise.all(
    tokens.map(async (tok) => {
      const q = await db.collection('users').where('pushTokens', 'array-contains', tok).get();
      return q.docs
        .filter((d) => d.id !== uid)
        .map((d) => String(d.get('profile.fullName') || d.get('email') || d.id));
    }),
  );
  const results = json.data.map((t, k) => ({
    phone: short(tokens[k]),
    token: tokens[k],
    alsoOn: alsoOn[k],
    accepted: t.status === 'ok',
    delivered: null as boolean | null,
    error: t.status === 'ok' ? undefined : t.details?.error || t.message,
    id: t.id,
  }));
  // Receipts say whether Google/Apple actually took the message. They take a few seconds.
  const ids = results.map((r) => r.id).filter((x): x is string => !!x);
  if (ids.length) {
    for (let attempt = 0; attempt < 3; attempt++) {
      await new Promise((r) => setTimeout(r, 2500));
      const rr = await fetch('https://exp.host/--/api/v2/push/getReceipts', { method: 'POST', headers, body: JSON.stringify({ ids }) });
      const rj = (await rr.json().catch(() => ({}))) as { data?: Record<string, ExpoTicket> };
      const map = rj.data ?? {};
      for (const r of results) {
        const rec = r.id ? map[r.id] : undefined;
        if (!rec) continue;
        r.delivered = rec.status === 'ok';
        if (rec.status !== 'ok') r.error = rec.details?.error || rec.message;
      }
      if (results.every((r) => !r.id || r.delivered !== null)) break;
    }
  }
  return { phones: tokens.length, results: results.map(({ id: _id, ...r }) => r) };
}

/** Admin: unlink one phone from a member (e.g. the owner's test phone left on someone else's account). */
export async function removePushToken(uid: string, token: string): Promise<void> {
  if (!isExpoToken(token)) throw new Error('Not a phone token.');
  await adminDb().doc(`users/${uid}`).update({ pushTokens: FieldValue.arrayRemove(token) });
}
