import { createClient as createSupabaseClient } from '@supabase/supabase-js';

// Service-role client - bypasses Row Level Security entirely. Used by the
// cron-triggered sync route (app/api/sync-jobs/route.js) to write ats_jobs,
// and by lib/newsThumbnails.js to write news_post_thumbnails (from the
// Prismic publish webhook and, as a self-healing fallback, from Server
// Component render paths). The public forms
// (lib/formsSupabase.js) also write with it, so anything a visitor types must
// pass lib/security/input.js first. Requires SUPABASE_SERVICE_ROLE_KEY,
// found in the Supabase dashboard under Project Settings > API - kept
// separate from the public anon key, and never exposed to the browser.
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must both be set');
  }
  return createSupabaseClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
