import { NextResponse } from 'next/server';
import { createAdminClient } from '../../../../lib/supabase/admin';
import { authorised } from '../../../../lib/tracker/auth.mjs';
import { runMatch } from '../../../../lib/tracker/match.mjs';
import { createRates } from '../../../../lib/tracker/rates.mjs';
import { createStore } from '../../../../lib/tracker/store.mjs';

// Stage 3 of the Defence Tech Tracker pipeline: matches each extracted item
// to a company and an event, merges duplicate reports, checks regions and
// sanctions, and decides what is held for review. Uses no API tokens.
// TRACKER_SHADOW_MODE=false ends shadow mode (default: on, every new event is held).
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handle(request) {
  if (!authorised(request)) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  try {
    const summary = await runMatch({
      store: createStore(createAdminClient()),
      rates: createRates(),
      options: {
        shadowMode: process.env.TRACKER_SHADOW_MODE !== 'false',
        // Raise for the backfill (about 40), then remove again.
        ...(Number(process.env.TRACKER_MATCH_MAX_ITEMS) > 0 ? { maxItems: Number(process.env.TRACKER_MATCH_MAX_ITEMS) } : {}),
      },
    });
    return NextResponse.json(summary);
  } catch (error) {
    console.error('tracker match failed:', error?.message || error);
    return NextResponse.json({ error: 'Match failed' }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
