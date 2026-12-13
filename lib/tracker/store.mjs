// The database side of the collect stage, kept apart from the logic in
// collect.mjs so that logic can be tested without a database. `supabase` is
// the service-role client (lib/supabase/admin.ts).

export function createStore(supabase) {
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  return {
    async startRun(now) {
      const data = must(
        await supabase.from('tracker_runs').insert({ started_at: now.toISOString(), status: 'running' }).select('id').single(),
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
