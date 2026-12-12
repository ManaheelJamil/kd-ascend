'use client';

import { useState } from 'react';
import { BellRing } from 'lucide-react';
import { auth } from '@/lib/firebase';
import { Button } from './ui';

type PhoneResult = { phone: string; token: string; accepted: boolean; delivered: boolean | null; error?: string; alsoOn: string[] };
type Result = { phones?: number; results?: PhoneResult[]; error?: string };

/** Plain-language reason for an Expo / FCM error code. */
function explain(code?: string): string {
  switch (code) {
    case 'DeviceNotRegistered':
      return 'the app was uninstalled or signed out on that phone (removed from the list)';
    case 'InvalidCredentials':
      return 'the FCM key for Android (or APNs key for iPhone) is missing or wrong in EAS credentials';
    case 'MismatchSenderId':
      return 'the phone’s app was built with a different Firebase project than the FCM key';
    case 'MessageTooBig':
      return 'message too big';
    case 'MessageRateExceeded':
      return 'too many messages to this phone, try again in a minute';
    default:
      return code || 'unknown error';
  }
}

async function call(body: Record<string, string>) {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch('/api/admin/notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Result & { removed?: boolean };
  if (!res.ok || json.error) throw new Error(json.error || `error ${res.status}`);
  return json;
}

function statusText(p: PhoneResult): string {
  if (!p.accepted) return `not sent – ${explain(p.error)}`;
  if (p.delivered === true) return 'delivered ✅';
  if (p.delivered === false) return `not delivered – ${explain(p.error)}`;
  return 'sent, delivery not confirmed yet';
}

/**
 * User page: sends a test push to the member and shows each linked phone, whether it got it, and
 * whether the same phone is also saved on other accounts (then that phone gets this member's
 * notifications too, e.g. the admin's own test phone). Such a phone can be unlinked here.
 */
export function TestPushButton({ uid }: { uid: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phones, setPhones] = useState<PhoneResult[] | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    setPhones(null);
    try {
      const r = await call({ event: 'testPush', uid });
      setPhones(r.results ?? []);
    } catch (e) {
      setError(`Couldn’t send: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const unlink = async (p: PhoneResult) => {
    setRemoving(p.token);
    try {
      await call({ event: 'removePushToken', uid, token: p.token });
      setPhones((list) => (list ?? []).filter((x) => x.token !== p.token));
    } catch (e) {
      setError(`Couldn’t remove the phone: ${(e as Error).message}`);
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Button variant="outline" size="lg" className="h-[51px] font-semibold" loading={busy} onClick={run}>
        <BellRing className="size-5" />
        Send test notification
      </Button>
      {error ? <p className="max-w-[440px] text-[13px] text-danger">{error}</p> : null}
      {phones ? (
        <div className="max-w-[440px] space-y-2 rounded-control border border-line bg-white px-3 py-2 text-[13px] leading-snug">
          {phones.length === 0 ? (
            <p className="text-danger">
              No phone is linked to this user, so they can’t get notifications. On their own phone: install the latest app,
              sign in to this account and tap Allow for notifications.
            </p>
          ) : (
            phones.map((p, i) => (
              <div key={p.token} className="space-y-1">
                <p className={p.accepted && p.delivered !== false ? 'text-success' : 'text-danger'}>
                  Phone {i + 1} ({p.phone}): {statusText(p)}
                </p>
                {p.alsoOn.length ? (
                  <p className="text-amber-700">
                    This phone is also signed up for: {p.alsoOn.join(', ')}. If it isn’t this user’s own phone, remove it so
                    their notifications stop going to it.
                  </p>
                ) : null}
                <button
                  type="button"
                  className="text-[12.5px] font-semibold text-danger underline disabled:opacity-50"
                  disabled={removing === p.token}
                  onClick={() => void unlink(p)}
                >
                  {removing === p.token ? 'Removing…' : 'Not their phone? Remove it from this user'}
                </button>
              </div>
            ))
          )}
          {phones.some((p) => p.delivered) ? (
            <p className="text-muted">Delivered but nothing popped up? On that phone: Settings → Apps → KD Ascend → Notifications → On.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
