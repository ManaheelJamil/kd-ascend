'use client';

import { useState } from 'react';
import { BellRing } from 'lucide-react';
import { auth } from '@/lib/firebase';
import { Button } from './ui';

type Result = {
  phones?: number;
  results?: { phone: string; accepted: boolean; delivered: boolean | null; error?: string }[];
  error?: string;
};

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

/** User page: sends a test push to the member and shows what happened on each of their phones. */
export function TestPushButton({ uid }: { uid: string }) {
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<{ ok: boolean; text: string }[] | null>(null);

  const run = async () => {
    setBusy(true);
    setLines(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ event: 'testPush', uid }),
      });
      const r = (await res.json().catch(() => ({}))) as Result;
      if (!res.ok || r.error) {
        setLines([{ ok: false, text: `Couldn’t send: ${r.error || `error ${res.status}`}` }]);
      } else if (!r.phones) {
        setLines([
          {
            ok: false,
            text: 'No phone is linked to this user. They need the latest app: sign in to this account on their phone and tap Allow for notifications. (A phone signed in to another account afterwards moves to that account.)',
          },
        ]);
      } else {
        setLines(
          (r.results ?? []).map((p, i) => ({
            ok: p.accepted && p.delivered !== false,
            text: `Phone ${i + 1} (${p.phone}): ${
              !p.accepted
                ? `not sent – ${explain(p.error)}`
                : p.delivered === true
                  ? 'delivered ✅ (if it didn’t pop up, check the phone’s notification settings for KD Ascend)'
                  : p.delivered === false
                    ? `not delivered – ${explain(p.error)}`
                    : 'sent, delivery not confirmed yet'
            }`,
          })),
        );
      }
    } catch (e) {
      setLines([{ ok: false, text: `Couldn’t send: ${(e as Error).message}` }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Button variant="outline" size="lg" className="h-[51px] font-semibold" loading={busy} onClick={run}>
        <BellRing className="size-5" />
        Send test notification
      </Button>
      {lines ? (
        <div className="max-w-[420px] rounded-control border border-line bg-white px-3 py-2 text-[13px] leading-snug">
          {lines.map((l, i) => (
            <p key={i} className={l.ok ? 'text-success' : 'text-danger'}>
              {l.text}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
