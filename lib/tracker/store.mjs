// The database side of the collect stage, kept apart from the logic in
// collect.mjs so that logic can be tested without a database. `supabase` is
// the service-role client (lib/supabase/admin.ts).

export function createStore(supabase) {
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  return {
    async startRun(now, stage = 'collect') {
      const data = must(
        await supabase.from('tracker_runs').insert({ started_at: now.toISOString(), status: 'running', stage }).select('id').single(),
        'start run'
      );
      return data.id;
    },

    async finishRun(id, patch) {
      must(await supabase.from('tracker_runs').update({ ...patch, finished_at: new Date().toISOString() }).eq('id', id), 'finish run');
    },

    async getTrackedAccounts() {
      return must(await supabase.from('tracker_tracked_accounts').select('platform, handle').eq('active', true), 'tracked accounts') || [];
    },

    async getSourceStates() {
      const rows = must(await supabase.from('tracker_source_state').select('source_key, last_polled_at, consecutive_failures'), 'source state') || [];
      return Object.fromEntries(rows.map((r) => [r.source_key, r]));
    },

    // Inserts only URLs not already stored; returns how many were new.
    async insertSources(rows) {
      if (rows.length === 0) return 0;
      const data = must(
        await supabase.from('tracker_sources').upsert(rows, { onConflict: 'url', ignoreDuplicates: true }).select('id'),
        'insert sources'
      );
      return (data || []).length;
    },

    // ---- extraction (stage 2) ----

    // Dollars spent by all tracker stages since the start of this month (UTC).
    async getMonthSpend(now) {
      const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
      const rows = must(await supabase.from('tracker_runs').select('dollars').gte('started_at', start), 'month spend') || [];
      return rows.reduce((sum, r) => sum + Number(r.dollars || 0), 0);
    },

    // Takes up to `limit` unread items, oldest first. The claim is a single
    // UPDATE, so two overlapping calls never get the same item.
    async claimNew(limit, now, staleMinutes, maxAttempts) {
      const cutoff = new Date(now.getTime() - staleMinutes * 60_000).toISOString();
      const candidates = must(
        await supabase.from('tracker_sources').select('id')
          .eq('status', 'new').lt('extraction_attempts', maxAttempts)
          .or(`extract_claimed_at.is.null,extract_claimed_at.lt.${cutoff}`)
          .order('fetched_at', { ascending: true }).limit(limit),
        'find unread items'
      ) || [];
      if (candidates.length === 0) return [];
      return must(
        await supabase.from('tracker_sources')
          .update({ extract_claimed_at: now.toISOString() })
          .in('id', candidates.map((c) => c.id))
          .eq('status', 'new')
          .or(`extract_claimed_at.is.null,extract_claimed_at.lt.${cutoff}`)
          .select('id, url, title_original, outlet, platform, rank, published_at, snippet, extraction_attempts'),
        'claim items'
      ) || [];
    },

    async releaseClaim(id) {
      must(await supabase.from('tracker_sources').update({ extract_claimed_at: null }).eq('id', id), 'release claim');
    },

    // Stores the facts and clears the snippet: no source text is kept.
    async saveExtraction(id, { status, facts, titleEn, now }) {
      must(
        await supabase.from('tracker_sources').update({
          status, extracted_facts: facts, title_en: titleEn || null, snippet: null,
          extract_claimed_at: null, extraction_error: null, extracted_at: now.toISOString(),
        }).eq('id', id),
        'save extraction'
      );
    },

    // A bad answer: count the attempt. After the last attempt the item is dropped and its snippet cleared.
    async recordFailure(id, error, final) {
      const { data } = await supabase.from('tracker_sources').select('extraction_attempts').eq('id', id).maybeSingle();
      const patch = { extraction_attempts: (data?.extraction_attempts || 0) + 1, extraction_error: String(error).slice(0, 300), extract_claimed_at: null };
      if (final) Object.assign(patch, { status: 'dropped', snippet: null });
      must(await supabase.from('tracker_sources').update(patch).eq('id', id), 'record failure');
    },

    // Leads nobody confirmed in time stop waiting.
    async expireLeads(now) {
      const data = must(
        await supabase.from('tracker_sources').update({ status: 'expired' })
          .eq('status', 'pending_confirmation').lt('lead_expires_at', now.toISOString()).select('id'),
        'expire leads'
      );
      return (data || []).length;
    },

    async saveSourceState(key, { ok, error = null, items = 0, now }) {
      let failures = 0;
      if (!ok) {
        const { data } = await supabase.from('tracker_source_state').select('consecutive_failures').eq('source_key', key).maybeSingle();
        failures = (data?.consecutive_failures || 0) + 1;
      }
      must(
        await supabase.from('tracker_source_state').upsert({
          source_key: key,
          last_polled_at: now.toISOString(),
          last_status: ok ? 'ok' : 'failed',
          last_error: ok ? null : error,
          consecutive_failures: failures,
          items_last_run: items,
        }),
        'save source state'
      );
    },
  };
}
