import { after, NextResponse } from 'next/server';
import { cronAuthorized } from '@/lib/cronAuth';
import { cycleGeneration } from '@/lib/insights/generationGate';
import { warmTodaysCycle } from '@/lib/insights/live';

// The scheduled daily cycle (docs/MVP.md, Scheduled daily cycle). Called by
// Supabase pg_cron at 05:00 and 06:00 WIB (job_trigger.warm_cycle), never by
// a browser. /api/ is open in the proxy, so the CRON_SECRET bearer check below
// is the only gate. Answers at once and builds the cycle after the response,
// within the function's 300 seconds; the second call does nothing when the
// first saved the day.

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

type WarmResponse = { ok: true; status: 'started' } | { ok: false; error: 'not_configured' | 'unauthorized' | 'not_here' };

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret?.trim()) {
    console.error('[cron/warm-cycle] CRON_SECRET is not set');
    return NextResponse.json<WarmResponse>({ ok: false, error: 'not_configured' }, { status: 503 });
  }
  if (!cronAuthorized(request.headers.get('authorization'), secret)) {
    return NextResponse.json<WarmResponse>({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  // Only the production deployment on the production domain writes the day (./generationGate)
  const gate = cycleGeneration(process.env, request.headers.get('x-forwarded-host') ?? request.headers.get('host'));
  if (!gate.allowed) {
    console.warn('[cron/warm-cycle] not generated here,', gate.reason);
    return NextResponse.json<WarmResponse>({ ok: false, error: 'not_here' }, { status: 409 });
  }
  after(async () => {
    const started = Date.now();
    const result = await warmTodaysCycle().catch((error) => {
      console.error('[cron/warm-cycle] failed', error instanceof Error ? error.message : 'unknown error');
      return 'failed' as const;
    });
    console.info('[cron/warm-cycle]', result, `${Math.round((Date.now() - started) / 1000)}s`);
  });
  return NextResponse.json<WarmResponse>({ ok: true, status: 'started' }, { status: 202 });
}
