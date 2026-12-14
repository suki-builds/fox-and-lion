import { NextResponse } from 'next/server';
import { createAdminClient } from '../../../../lib/supabase/admin';
import { authorised } from '../../../../lib/tracker/auth.mjs';
import { createClaude } from '../../../../lib/tracker/claude.mjs';
import { runExtract } from '../../../../lib/tracker/extract.mjs';
import { createStore } from '../../../../lib/tracker/store.mjs';

// Stage 2 of the Defence Tech Tracker pipeline: Claude Haiku reads the items
// the collect stage stored and records their facts. Called by the scheduler
// (Supabase pg_cron - see supabase/ADMIN_TASKS.md) with
// `Authorization: Bearer <TRACKER_CRON_SECRET>`. Spends tokens, so it stops
// by itself once TRACKER_MONTHLY_CAP_USD (default $10) has been spent this month.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handle(request) {
  if (!authorised(request)) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: 'ANTHROPIC_API_KEY is not set' }, { status: 500 });
  }
  try {
    const cap = Number(process.env.TRACKER_MONTHLY_CAP_USD);
    const summary = await runExtract({
      store: createStore(createAdminClient()),
      claude: createClaude({ apiKey: process.env.ANTHROPIC_API_KEY }),
      options: {
        ...(Number.isFinite(cap) && cap > 0 ? { monthlyCapUsd: cap } : {}),
        // Raise for the backfill (about 80), then remove again.
        ...(Number(process.env.TRACKER_EXTRACT_MAX_ITEMS) > 0 ? { maxItems: Number(process.env.TRACKER_EXTRACT_MAX_ITEMS) } : {}),
      },
    });
    return NextResponse.json(summary);
  } catch (error) {
    console.error('tracker extract failed:', error?.message || error);
    return NextResponse.json({ error: 'Extract failed' }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
