import { NextResponse } from 'next/server';
import { createAdminClient } from '../../../../lib/supabase/admin';
import { authorised } from '../../../../lib/tracker/auth.mjs';
import { LISTS, runSanctions } from '../../../../lib/tracker/sanctions.mjs';
import { createStore } from '../../../../lib/tracker/store.mjs';

// Refreshes whichever sanctions list (UK, EU, OFAC, BIS Entity List) is most
// overdue, then re-checks every company against the lists. Called by the
// scheduler (see supabase/TRACKER_LAUNCH_CHECKLIST.md). Uses no API tokens.
// Memory note: the lists are read as a stream, never held whole.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handle(request) {
  if (!authorised(request)) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  }
  try {
    // ?list=eu forces one list now (for example after a failure).
    const only = new URL(request.url).searchParams.get('list');
    return NextResponse.json(await runSanctions({ store: createStore(createAdminClient()), options: LISTS[only] ? { only } : {} }));
  } catch (error) {
    console.error('tracker sanctions failed:', error?.message || error);
    return NextResponse.json({ error: 'Sanctions refresh failed' }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
