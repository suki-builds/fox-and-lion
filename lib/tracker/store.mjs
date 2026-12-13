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

    // ---- matching (stage 3) ----

    // Fills in lookup keys for companies, aliases and sanctions entries added
    // or renamed by hand (their key is empty). `keyOf` is names.mjs nameKey.
    async backfillKeys(keyOf) {
      const targets = [['tracker_companies', 'name', 'name_key'], ['tracker_company_aliases', 'alias', 'alias_key'], ['tracker_sanctions_entries', 'name', 'name_key']];
      for (const [table, source, target] of targets) {
        const rows = must(await supabase.from(table).select(`id, ${source}`).is(target, null).limit(200), `find unkeyed ${table}`) || [];
        for (const row of rows) must(await supabase.from(table).update({ [target]: keyOf(row[source]) }).eq('id', row.id), `key ${table}`);
      }
    },

    async countSanctions() {
      const { count, error } = await supabase.from('tracker_sanctions_entries').select('id', { count: 'exact', head: true });
      if (error) throw new Error(`count sanctions: ${error.message}`);
      return count || 0;
    },

    async claimExtracted(limit, now, staleMinutes) {
      const cutoff = new Date(now.getTime() - staleMinutes * 60_000).toISOString();
      const columns = 'id, url, outlet, platform, rank, published_at, extracted_facts';
      const candidates = must(
        await supabase.from('tracker_sources').select('id').eq('status', 'extracted').lt('rank', 6)
          .or(`extract_claimed_at.is.null,extract_claimed_at.lt.${cutoff}`)
          .order('rank', { ascending: true }).order('published_at', { ascending: true }).limit(limit),
        'find extracted items'
      ) || [];
      if (!candidates.length) return [];
      return must(
        await supabase.from('tracker_sources').update({ extract_claimed_at: now.toISOString() })
          .in('id', candidates.map((c) => c.id)).eq('status', 'extracted')
          .or(`extract_claimed_at.is.null,extract_claimed_at.lt.${cutoff}`).select(columns),
        'claim extracted items'
      ) || [];
    },

    async getPendingLeads(limit) {
      return must(
        await supabase.from('tracker_sources')
          .select('id, url, outlet, platform, rank, published_at, extracted_facts')
          .eq('status', 'pending_confirmation').order('fetched_at', { ascending: true }).limit(limit),
        'pending leads'
      ) || [];
    },

    async markNeedsReview(id, note) {
      must(await supabase.from('tracker_sources').update({ status: 'needs_review', review_note: note.slice(0, 300), extract_claimed_at: null }).eq('id', id), 'mark needs review');
    },

    async linkSource(id, eventId, status) {
      must(await supabase.from('tracker_sources').update({ event_id: eventId, status, extract_claimed_at: null }).eq('id', id), 'link source');
    },

    // Companies whose name or an alias has this key.
    async findCompaniesByKey(key) {
      const columns = 'id, name, name_key, hq_country, relevance, status, sanctioned, locked_fields';
      const byName = must(await supabase.from('tracker_companies').select(columns).eq('name_key', key), 'find company') || [];
      const aliasRows = must(await supabase.from('tracker_company_aliases').select('company_id').eq('alias_key', key), 'find alias') || [];
      const known = new Set(byName.map((c) => c.id));
      const extraIds = aliasRows.map((a) => a.company_id).filter((id) => !known.has(id));
      const byAlias = extraIds.length ? must(await supabase.from('tracker_companies').select(columns).in('id', extraIds), 'find alias company') || [] : [];
      return [...byName, ...byAlias];
    },

    async findSimilarCompanies(firstWord) {
      if (!firstWord) return [];
      return must(
        await supabase.from('tracker_companies').select('id, name, name_key, hq_country').like('name_key', `${firstWord}%`).limit(20),
        'find similar companies'
      ) || [];
    },

    // Inserts a pending company, picking a free slug (name, then name-country, then name-2 ...).
    async insertCompany(row, baseSlug, countryCode) {
      const taken = new Set((must(await supabase.from('tracker_companies').select('slug').like('slug', `${baseSlug}%`).limit(100), 'check slugs') || []).map((r) => r.slug));
      const options = [baseSlug, countryCode ? `${baseSlug}-${countryCode.toLowerCase()}` : null].filter(Boolean);
      let slug = options.find((s) => !taken.has(s));
      for (let n = 2; !slug; n++) if (!taken.has(`${baseSlug}-${n}`)) slug = `${baseSlug}-${n}`;
      return must(await supabase.from('tracker_companies').insert({ ...row, slug }).select('id, name, name_key, hq_country, relevance, status, sanctioned, locked_fields').single(), 'insert company');
    },

    async updateCompany(id, patch) {
      must(await supabase.from('tracker_companies').update(patch).eq('id', id), 'update company');
    },

    // Entries with this exact key or sharing its first word, for exact and near-match checks.
    async findSanctions(key, firstWord) {
      const columns = 'name, name_key, list_name, countries';
      const exact = must(await supabase.from('tracker_sanctions_entries').select(columns).eq('name_key', key).limit(20), 'sanctions exact') || [];
      const near = firstWord ? must(await supabase.from('tracker_sanctions_entries').select(columns).like('name_key', `${firstWord}%`).limit(50), 'sanctions near') || [] : [];
      const seen = new Set();
      return [...exact, ...near].filter((e) => { const k = `${e.list_name}|${e.name_key}`; return seen.has(k) ? false : (seen.add(k), true); });
    },

    async findCandidateEvents(companyId, type, from, to) {
      return must(
        await supabase.from('tracker_events')
          .select('id, type, subtype, amount, currency, amount_normalised, event_date, contract_ref, confidence, held, field_ranks, locked_fields, tracker_event_parties(name, role)')
          .eq('company_id', companyId).eq('type', type).gte('event_date', from).lte('event_date', to),
        'find candidate events'
      ).map(({ tracker_event_parties, ...e }) => ({ ...e, parties: tracker_event_parties || [] }));
    },

    async insertEvent(row, parties) {
      const event = must(await supabase.from('tracker_events').insert(row).select('id').single(), 'insert event');
      if (parties.length) await this.addParties(event.id, parties);
      return event;
    },

    async updateEvent(id, patch) {
      must(await supabase.from('tracker_events').update(patch).eq('id', id), 'update event');
    },

    async addParties(eventId, parties) {
      must(
        await supabase.from('tracker_event_parties').insert(parties.map((p) => ({ event_id: eventId, name: p.name, role: p.role, hq_country: p.country || null }))),
        'add parties'
      );
    },

    // ---- sanctions lists ----

    async getSanctionsStates() {
      const rows = must(await supabase.from('tracker_sanctions_lists').select('list_name, last_refreshed_at, entry_count'), 'sanctions states') || [];
      return Object.fromEntries(rows.map((r) => [r.list_name, r]));
    },

    // Adds the new rows first and deletes the old ones afterwards, so the
    // list is never empty while it is being replaced.
    async replaceSanctions(listName, rows, now, batchSize) {
      const stamp = now.toISOString();
      for (let i = 0; i < rows.length; i += batchSize) {
        must(await supabase.from('tracker_sanctions_entries').insert(rows.slice(i, i + batchSize).map((r) => ({ ...r, refreshed_at: stamp }))), 'insert sanctions');
      }
      must(await supabase.from('tracker_sanctions_entries').delete().eq('list_name', listName).lt('refreshed_at', stamp), 'remove old sanctions');
    },

    async saveSanctionsState(listName, { ok, count = 0, error = null, now }) {
      const row = { list_name: listName, last_status: ok ? 'ok' : 'failed', last_error: ok ? null : error };
      if (ok) Object.assign(row, { last_refreshed_at: now.toISOString(), entry_count: count });
      must(await supabase.from('tracker_sanctions_lists').upsert(row), 'save sanctions state');
    },

    // Re-checks every company against the current lists. Returns { flagged, unflagged }.
    async sweepSanctions() {
      const data = must(await supabase.rpc('tracker_sanction_sweep'), 'sanctions sweep');
      const r = Array.isArray(data) ? data[0] : data;
      return { flagged: r?.flagged ?? 0, unflagged: r?.unflagged ?? 0 };
    },

    // ---- articles (stage 4) ----

    // Drafts whose event is now clear (to publish) and published articles whose
    // event is no longer eligible or has been held again (to withdraw).
    async getArticlesToSync() {
      return must(
        await supabase.from('tracker_article_queue').select('article_id, slug, article_status, eligible, held')
          .or('and(article_status.eq.draft,eligible.eq.true,held.eq.false),and(article_status.eq.published,or(eligible.eq.false,held.eq.true))')
          .limit(100),
        'articles to sync'
      ) || [];
    },

    async getEventsNeedingArticles(limit) {
      return must(
        await supabase.from('tracker_article_queue').select('event_id')
          .eq('eligible', true).eq('draftable', true).is('article_id', null)
          .order('has_uk_party', { ascending: false }).order('event_created_at', { ascending: true }).limit(limit),
        'events needing articles'
      ) || [];
    },

    async getArticlesToUpdate(limit) {
      return must(
        await supabase.from('tracker_article_queue').select('article_id, event_id, slug, facts_hash, update_until')
          .eq('article_status', 'published').eq('eligible', true).eq('event_changed', true).limit(limit),
        'articles to update'
      ) || [];
    },

    // Everything the writer needs about one event.
    async loadEventForWriting(eventId) {
      const row = must(
        await supabase.from('tracker_events')
          .select('id, type, subtype, amount, currency, amount_is_ceiling, event_date, contract_ref, held, tracker_companies(name, hq_country), tracker_event_parties(name, role, hq_country), tracker_sources(rank, title_en, title_original, extracted_facts, status)')
          .eq('id', eventId).maybeSingle(),
        'load event'
      );
      if (!row) return null;
      const { tracker_companies: company, tracker_event_parties: parties, tracker_sources: sources, ...event } = row;
      return { event, company, parties: parties || [], sources: (sources || []).filter((s) => s.status !== 'dropped') };
    },

    async slugExists(slug) {
      const { count, error } = await supabase.from('tracker_articles').select('id', { count: 'exact', head: true }).eq('slug', slug);
      if (error) throw new Error(`check slug: ${error.message}`);
      return (count || 0) > 0;
    },

    async insertArticle(row, tagSlug) {
      const article = must(await supabase.from('tracker_articles').insert(row).select('id').single(), 'insert article');
      const tag = must(await supabase.from('tracker_tags').select('id').eq('slug', tagSlug).maybeSingle(), 'find tag');
      if (tag) must(await supabase.from('tracker_article_tags').insert({ article_id: article.id, tag_id: tag.id }), 'tag article');
      return article;
    },

    async updateArticle(id, patch) {
      must(await supabase.from('tracker_articles').update(patch).eq('id', id), 'update article');
    },

    async setArticleStatus(id, patch) {
      must(await supabase.from('tracker_articles').update(patch).eq('id', id), 'set article status');
    },

    async touchArticle(id, now) {
      must(await supabase.from('tracker_articles').update({ written_at: now.toISOString() }).eq('id', id), 'touch article');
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
