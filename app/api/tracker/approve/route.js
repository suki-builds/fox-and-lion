import { NextResponse } from 'next/server';
import { NEWS_ITEM_PATHS } from '../../../../lib/tags';
import { revalidatePath } from 'next/cache';
import { createAdminClient } from '../../../../lib/supabase/admin';
import { applyApproval, hashToken } from '../../../../lib/tracker/approvals.mjs';
import { createStore } from '../../../../lib/tracker/store.mjs';
import { SITE_URL } from '../../../../lib/siteUrl';

// Carries out an Approve or Reject decision from the daily email. The link in
// the email only opens a confirmation page (GET, which changes nothing); this
// POST, from that page's button, is what uses the single-use token. The token
// is the only credential: it is random, stored only as a hash, expires after
// seven days, and each item's pair of links is retired together.
// (The admin client is used here, but only to apply the fixed set of
// decisions in lib/tracker/approvals.mjs - never to write anything the
// request itself supplies.)
export const dynamic = 'force-dynamic';

const back = (params) => NextResponse.redirect(`${SITE_URL}/tracker/approve?${new URLSearchParams(params)}`, 303);

export async function POST(request) {
  let token = '';
  try {
    token = String((await request.formData()).get('t') || '');
  } catch {
    return back({ result: 'invalid' });
  }
  if (token.length < 20 || token.length > 100) return back({ result: 'invalid' });

  try {
    const store = createStore(createAdminClient());
    const now = new Date();
    const row = await store.consumeApproval(hashToken(token), now);
    if (!row) return back({ result: 'used' });
    const message = await applyApproval(store, row, now);
    if (row.target_type === 'company') revalidatePath('/tracker');
    revalidatePath('/news');
    NEWS_ITEM_PATHS.forEach((path) => revalidatePath(path));
    return back({ result: 'done', message });
  } catch (error) {
    console.error('tracker approval failed:', error?.message || error);
    return back({ result: 'error' });
  }
}
