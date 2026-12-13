import { NextResponse } from 'next/server';
import { createAdminClient } from '../../../../lib/supabase/admin';
import { authorised } from '../../../../lib/tracker/auth.mjs';
import { runAlerts } from '../../../../lib/tracker/alerts.mjs';
import { mailerFromEnv } from '../../../../lib/tracker/mail.mjs';
import { createStore } from '../../../../lib/tracker/store.mjs';

// Failure alerts. Scheduled on its own, separately from the pipeline, so it
// still notices when a stage has stopped running. Uses no API tokens.
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

async function handle(request) {
  if (!authorised(request)) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  try {
    return NextResponse.json(await runAlerts({ store: createStore(createAdminClient()), mailer: mailerFromEnv() }));
  } catch (error) {
    console.error('tracker alerts failed:', error?.message || error);
    return NextResponse.json({ error: 'Alerts failed' }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
