import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { createAdminClient } from '../../../../lib/supabase/admin';
import { runCollect } from '../../../../lib/tracker/collect.mjs';
import { createStore } from '../../../../lib/tracker/store.mjs';

// Stage 1 of the Defence Tech Tracker pipeline: collect and filter. Called
// by the scheduler (Supabase pg_cron - see supabase/ADMIN_TASKS.md) every few
// hours with `Authorization: Bearer <TRACKER_CRON_SECRET>`. Each call polls
// only the stalest few sources, so it finishes well inside the time limit.
// Uses no API tokens.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function authorised(request) {
  const secret = process.env.TRACKER_CRON_SECRET;
  if (!secret) return false;
  const given = request.headers.get('authorization') || '';
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(request) {
  if (!authorised(request)) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  try {
    const summary = await runCollect({ store: createStore(createAdminClient()) });
    return NextResponse.json(summary);
  } catch (error) {
    console.error('tracker collect failed:', error?.message || error);
    return NextResponse.json({ error: 'Collect failed' }, { status: 500 });
  }
}

// POST from pg_net; GET so an external pinger (e.g. cron-job.org) can be a backup.
export const POST = handle;
export const GET = handle;
