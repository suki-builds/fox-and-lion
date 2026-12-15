import { NextResponse } from 'next/server';
import { createAdminClient } from '../../../../lib/supabase/admin';
import { authorised } from '../../../../lib/tracker/auth.mjs';
import { runBackfill } from '../../../../lib/tracker/backfill.mjs';
import { createStore } from '../../../../lib/tracker/store.mjs';

// The one-off backfill (see lib/tracker/backfill.mjs and the checklist). Each
// call does as much as fits in about 40 seconds and reports its progress; when
// the answer says allDone, remove its schedule. Uses no API tokens.
// TRACKER_BACKFILL_START: the first day to read (default 2026-10-01).
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handle(request) {
  if (!authorised(request)) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  try {
    const start = process.env.TRACKER_BACKFILL_START;
    const summary = await runBackfill({
      store: createStore(createAdminClient()),
      options: /^\d{4}-\d{2}-\d{2}$/.test(start || '') ? { start } : {},
    });
    return NextResponse.json(summary);
  } catch (error) {
    console.error('tracker backfill failed:', error?.message || error);
    return NextResponse.json({ error: 'Backfill failed' }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
