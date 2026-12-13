import { NextResponse } from 'next/server';
import { createAdminClient } from '../../../../lib/supabase/admin';
import { authorised } from '../../../../lib/tracker/auth.mjs';
import { runDigest } from '../../../../lib/tracker/digest.mjs';
import { mailerFromEnv } from '../../../../lib/tracker/mail.mjs';
import { createStore } from '../../../../lib/tracker/store.mjs';
import { SITE_URL } from '../../../../lib/siteUrl';

// The daily tracker email: decisions with Approve and Reject links, shadow-mode
// drafts, and pipeline health. Scheduled once a day (supabase/TRACKER_LAUNCH_CHECKLIST.md).
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

async function handle(request) {
  if (!authorised(request)) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  try {
    const cap = Number(process.env.TRACKER_MONTHLY_CAP_USD);
    const result = await runDigest({
      store: createStore(createAdminClient()),
      mailer: mailerFromEnv(),
      baseUrl: SITE_URL,
      options: { shadowMode: process.env.TRACKER_SHADOW_MODE !== 'false', ...(Number.isFinite(cap) && cap > 0 ? { monthlyCapUsd: cap } : {}) },
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error('tracker digest failed:', error?.message || error);
    return NextResponse.json({ error: 'Digest failed' }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
