import { NextResponse } from 'next/server';
import { NEWS_ITEM_PATHS } from '../../../../lib/tags';
import { revalidatePath } from 'next/cache';
import { createAdminClient } from '../../../../lib/supabase/admin';
import { getNewsBySlug } from '../../../../lib/prismic';
import { authorised } from '../../../../lib/tracker/auth.mjs';
import { createClaude } from '../../../../lib/tracker/claude.mjs';
import { createStore } from '../../../../lib/tracker/store.mjs';
import { runWrite } from '../../../../lib/tracker/write.mjs';

// Stage 4 of the Defence Tech Tracker pipeline: writes the articles for
// qualifying events, publishes or holds them, and keeps them up to date.
// Spends tokens (Sonnet by default, TRACKER_WRITER_MODEL to change), and
// stops once TRACKER_MONTHLY_CAP_USD has been spent this month.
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
    const options = {};
    if (Number.isFinite(cap) && cap > 0) options.monthlyCapUsd = cap;
    if (process.env.TRACKER_WRITER_MODEL) options.model = process.env.TRACKER_WRITER_MODEL;

    const summary = await runWrite({
      store: createStore(createAdminClient()),
      claude: createClaude({ apiKey: process.env.ANTHROPIC_API_KEY, timeoutMs: 45_000 }),
      // A human-written news post with the same address would share its comments and votes.
      isSlugTaken: async (slug) => !!(await getNewsBySlug(slug)),
      options,
    });

    // Make changes visible without waiting for the page cache.
    const slugs = [...summary.published, ...summary.released, ...summary.withdrawn, ...summary.updated];
    if (slugs.length) {
      revalidatePath('/news');
      revalidatePath('/news/tag/[tag]', 'page');
      NEWS_ITEM_PATHS.forEach((path) => revalidatePath(path));
      revalidatePath('/');
      for (const slug of slugs) revalidatePath(`/news/${slug}`);
    }
    return NextResponse.json(summary);
  } catch (error) {
    console.error('tracker write failed:', error?.message || error);
    return NextResponse.json({ error: 'Write failed' }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
