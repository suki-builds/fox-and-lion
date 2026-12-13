import { NextResponse } from 'next/server';
import { createAdminClient } from '../../../../lib/supabase/admin';
import { authorised } from '../../../../lib/tracker/auth.mjs';
import { inboxFromEnv } from '../../../../lib/tracker/imap.mjs';
import { runInbox } from '../../../../lib/tracker/inbox.mjs';
import { createStore } from '../../../../lib/tracker/store.mjs';

// Reads the tracker's dedicated mailbox: newsletter issues and forwarded tips
// become leads for the extraction stage. Uses no API tokens.
//   TRACKER_INBOX_ADDRESS, TRACKER_INBOX_APP_PASSWORD   the mailbox
//   TRACKER_INBOX_NEWSLETTER_SENDERS   comma-separated sender domains or addresses (default linkedin.com)
//   TRACKER_INBOX_TIP_SENDERS          comma-separated addresses allowed to send tips (your own)
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const list = (value) => String(value || '').split(',').map((s) => s.trim()).filter(Boolean);

async function handle(request) {
  if (!authorised(request)) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
  let mailbox;
  try {
    mailbox = inboxFromEnv();
  } catch (error) {
    return NextResponse.json({ error: String(error.message) }, { status: 500 });
  }
  try {
    const options = { tipSenders: list(process.env.TRACKER_INBOX_TIP_SENDERS) };
    const newsletters = list(process.env.TRACKER_INBOX_NEWSLETTER_SENDERS);
    if (newsletters.length) options.newsletterSenders = newsletters;
    return NextResponse.json(await runInbox({ store: createStore(createAdminClient()), mailbox, options }));
  } catch (error) {
    console.error('tracker inbox failed:', error?.message || error);
    return NextResponse.json({ error: 'Inbox failed' }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
