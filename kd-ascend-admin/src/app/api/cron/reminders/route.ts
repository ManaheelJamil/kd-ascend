import { NextResponse } from 'next/server';
import { ConfigError } from '@/server/admin';
import { runShiftReminders } from '@/server/reminders';

/**
 * GET /api/cron/reminders — sends due shift reminder emails (1 day / 1 hour before).
 * Called every 10 minutes by .github/workflows/shift-reminders.yml (or any scheduler).
 * Needs header  Authorization: Bearer <CRON_SECRET>  (CRON_SECRET is set on Vercel and in GitHub secrets).
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handle(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ ok: false, error: 'CRON_SECRET is not set on the server.' }, { status: 503 });
  const auth = req.headers.get('authorization') ?? '';
  if (auth !== `Bearer ${secret}`) return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  try {
    const result = await runShiftReminders();
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    if (e instanceof ConfigError) return NextResponse.json({ ok: false, error: e.message }, { status: 503 });
    console.error('[cron/reminders]', e);
    return NextResponse.json({ ok: false, error: (e as Error).message || 'Failed.' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
