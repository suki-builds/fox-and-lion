// The database side of the collect stage, kept apart from the logic in
// collect.mjs so that logic can be tested without a database. `supabase` is
// the service-role client (lib/supabase/admin.ts).

export function createStore(supabase) {
  const must = ({ data, error }, what) => {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  // Saves a person's decision and adds the given columns to locked_fields, so
  // the pipeline can never overwrite it. The database keeps the old value of a
  // locked column on any service-role write, so a later decision must first
  // unlock the columns it changes, then write and lock them again.
  const lockedUpdate = async (table, id, patch, lock) => {
    const row = must(await supabase.from(table).select('locked_fields').eq('id', id).maybeSingle(), `read ${table}`);
    if (!row) throw new Error(`${table} row not found`);
    const before = row.locked_fields || [];
    if (before.some((column) => column in patch)) {
      must(await supabase.from(table).update({ locked_fields: before.filter((column) => !(column in patch)) }).eq('id', id), `unlock ${table}`);
    }
    const locked = [...new Set([...before, ...lock])];
    must(await supabase.from(table).update({ ...patch, locked_fields: locked }).eq('id', id), `update ${table}`);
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
      const rows = must(await supabase.from('tracker_source_state').select('source_key, last_polled_at, consecutive_failures, cursor'), 'source state') || [];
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
          .select('id, url, title_original, outlet, platform, rank, published_at, snippet, extraction_attempts, extracted_facts'),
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
      const columns = 'id, url, outlet, platform, rank, published_at, extracted_facts, backfill, review_note';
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
          .select('id, url, outlet, platform, rank, published_at, extracted_facts, backfill, review_note')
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

    // Remembers another name for a company, so reports using it resolve straight away. A name already taken is ignored.
    async addAlias(companyId, alias, aliasKey) {
      const { error } = await supabase.from('tracker_company_aliases').insert({ company_id: companyId, alias: String(alias).slice(0, 200), alias_key: aliasKey });
      if (error && error.code !== '23505') throw new Error(`add alias: ${error.message}`);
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
          .select('id, type, subtype, amount, currency, amount_normalised, event_date, contract_ref, headline, visibility, confidence, held, field_ranks, locked_fields, tracker_event_parties(name, role)')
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
          .select('id, company_id, type, subtype, amount, currency, amount_is_ceiling, event_date, contract_ref, held, tracker_companies(name, hq_country), tracker_event_parties(name, role, hq_country), tracker_sources(rank, title_en, title_original, extracted_facts, status)')
          .eq('id', eventId).maybeSingle(),
        'load event'
      );
      if (!row) return null;
      const { tracker_companies: company, tracker_event_parties: parties, tracker_sources: sources, ...event } = row;
      const related = await this.loadRelated(event, parties || []).catch(() => ({ history: [], investorDeals: [] }));
      return { event, company, parties: parties || [], sources: (sources || []).filter((s) => s.status !== 'dropped'), related };
    },

    // The company's earlier funding and the lead investor's other recent rounds, from released events only
    // (a held event has not been reviewed, so it is never mentioned).
    async loadRelated(event, parties) {
      const when = event.event_date || new Date().toISOString().slice(0, 10);
      const from = new Date(new Date(`${when}T00:00:00Z`).getTime() - 150 * 86_400_000).toISOString().slice(0, 10);
      const history = must(
        await supabase.from('tracker_events').select('subtype, amount, currency, event_date')
          .eq('company_id', event.company_id).eq('type', 'funding').eq('held', false).eq('visibility', 'visible')
          .lt('event_date', when).order('event_date', { ascending: false }).limit(4),
        'company history'
      ) || [];
      const leads = parties.filter((p) => p.role === 'lead_investor').map((p) => p.name);
      let investorDeals = [];
      if (leads.length) {
        const rows = must(
          await supabase.from('tracker_event_parties')
            .select('name, tracker_events!inner(id, subtype, amount, currency, event_date, tracker_companies!inner(name, sanctioned, relevance))')
            .in('name', leads).eq('role', 'lead_investor').neq('event_id', event.id)
            .eq('tracker_events.held', false).eq('tracker_events.visibility', 'visible').eq('tracker_events.has_blocked_region_party', false)
            .gte('tracker_events.event_date', from).lte('tracker_events.event_date', when).limit(12),
          'investor deals'
        ) || [];
        investorDeals = rows
          .filter((r) => !r.tracker_events.tracker_companies.sanctioned && ['core', 'prime'].includes(r.tracker_events.tracker_companies.relevance))
          .map((r) => ({ investor: r.name, company: r.tracker_events.tracker_companies.name, subtype: r.tracker_events.subtype, amount: r.tracker_events.amount, currency: r.tracker_events.currency, date: r.tracker_events.event_date }))
          .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 4);
      }
      return { history: history.map((h) => ({ subtype: h.subtype, amount: h.amount, currency: h.currency, date: h.event_date })), investorDeals };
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

    // ---- digest, approvals and alerts ----

    async getPendingCompanies(limit) {
      const rows = must(
        await supabase.from('tracker_companies')
          .select('id, name, hq_country, sector, tracker_events(type, subtype, amount, currency, amount_is_ceiling, event_date, backfilled)')
          .eq('status', 'pending').eq('sanctioned', false).in('relevance', ['core', 'prime'])
          .order('created_at', { ascending: true }).limit(limit),
        'pending companies'
      ) || [];
      // Companies known only from the backfill are reviewed in bulk, not by email.
      return rows
        .filter((c) => !['RU', 'BY', 'IN'].includes(c.hq_country))
        .filter((c) => (c.tracker_events || []).length === 0 || c.tracker_events.some((e) => !e.backfilled))
        .map(({ tracker_events, ...c }) => ({ ...c, events: tracker_events || [] }));
    },

    async getHeldEvents(limit) {
      const rows = must(
        await supabase.from('tracker_events')
          .select('id, type, subtype, amount, currency, amount_is_ceiling, event_date, held_reason, tracker_companies!inner(name, sanctioned, relevance), tracker_event_parties(name), tracker_sources(url, title_en, rank, status)')
          .eq('held', true).eq('visibility', 'visible').eq('has_blocked_region_party', false).limit(limit),
        'held events'
      ) || [];
      return rows
        .filter((e) => !e.tracker_companies.sanctioned && ['core', 'prime'].includes(e.tracker_companies.relevance))
        .map(({ tracker_companies, tracker_event_parties, tracker_sources, ...e }) => {
          const best = (tracker_sources || []).filter((s) => s.rank <= 5 && s.status !== 'dropped').sort((a, b) => a.rank - b.rank)[0];
          return { ...e, company_name: tracker_companies.name, parties: tracker_event_parties || [], source_url: best?.url, source_title: best?.title_en };
        });
    },

    // Articles waiting on a person because they failed the style checks
    // (not ones withdrawn automatically, and not ones already rejected).
    async getHeldArticles(limit) {
      return must(
        await supabase.from('tracker_articles').select('id, title, body, hold_reason')
          .eq('status', 'held').like('hold_reason', 'style check failed%').limit(limit),
        'held articles'
      ) || [];
    },

    // Articles written in shadow mode (or waiting on their event) since a time.
    async getShadowDrafts(since, limit) {
      const rows = must(
        await supabase.from('tracker_articles')
          .select('title, seo_description, body, tracker_events!inner(type, held_reason, tracker_companies(name))')
          .eq('status', 'draft').gte('written_at', since.toISOString()).order('written_at', { ascending: false }).limit(limit),
        'shadow drafts'
      ) || [];
      return rows.map(({ tracker_events: e, ...a }) => ({ ...a, event_type: e.type, held_reason: e.held_reason, company_name: e.tracker_companies?.name || '' }));
    },

    // Items that already have an unused, unexpired link: "company:<id>" and so on.
    async getLiveApprovalTargets(now) {
      const rows = must(
        await supabase.from('tracker_approvals').select('target_type, target_id').is('used_at', null).gt('expires_at', now.toISOString()).limit(5000),
        'live approvals'
      ) || [];
      return new Set(rows.map((r) => `${r.target_type}:${r.target_id}`));
    },

    async createApprovals(rows) {
      must(await supabase.from('tracker_approvals').insert(rows), 'create approvals');
    },

    async deleteApprovals(hashes) {
      must(await supabase.from('tracker_approvals').delete().in('token_hash', hashes), 'delete approvals');
    },

    async findApproval(hash) {
      return must(await supabase.from('tracker_approvals').select('id, action, target_type, target_id, expires_at, used_at').eq('token_hash', hash).maybeSingle(), 'find approval');
    },

    // Uses the link, once: returns the row only if it was still unused and unexpired.
    // The other link for the same item is retired at the same time.
    async consumeApproval(hash, now) {
      const row = must(
        await supabase.from('tracker_approvals').update({ used_at: now.toISOString() })
          .eq('token_hash', hash).is('used_at', null).gt('expires_at', now.toISOString())
          .select('id, action, target_type, target_id').maybeSingle(),
        'use approval'
      );
      if (row) must(await supabase.from('tracker_approvals').update({ used_at: now.toISOString() }).eq('target_type', row.target_type).eq('target_id', row.target_id).is('used_at', null), 'retire sibling approval');
      return row;
    },

    // A one-line description of what a link would act on, for the confirmation page.
    async describeTarget(type, id) {
      if (type === 'company') {
        const c = must(await supabase.from('tracker_companies').select('name, hq_country, sector, status').eq('id', id).maybeSingle(), 'describe company');
        return c ? { title: c.name, detail: [c.hq_country, c.sector].filter(Boolean).join(' · '), state: c.status } : null;
      }
      if (type === 'event') {
        const e = must(await supabase.from('tracker_events').select('type, subtype, amount, currency, event_date, held, held_reason, tracker_companies(name)').eq('id', id).maybeSingle(), 'describe event');
        return e ? { title: e.tracker_companies?.name || 'Event', detail: [e.type, e.subtype, e.amount && `${e.amount} ${e.currency || ''}`, e.event_date].filter(Boolean).join(' · '), state: e.held ? `held: ${e.held_reason}` : 'released' } : null;
      }
      const a = must(await supabase.from('tracker_articles').select('title, status').eq('id', id).maybeSingle(), 'describe article');
      return a ? { title: a.title, detail: 'Article', state: a.status } : null;
    },

    // Decisions are written with the field locked, so the pipeline cannot overwrite them.
    async setCompanyStatus(id, status) {
      await lockedUpdate('tracker_companies', id, { status }, ['status']);
    },
    async releaseEvent(id) {
      await lockedUpdate('tracker_events', id, { held: false, held_reason: null, visibility: 'visible' }, ['held', 'held_reason']);
    },
    async hideEvent(id) {
      await lockedUpdate('tracker_events', id, { visibility: 'hidden' }, ['visibility']);
    },
    async publishArticleNow(id, now) {
      await lockedUpdate('tracker_articles', id, {
        status: 'published', published_at: now.toISOString(), hold_reason: null,
        update_until: new Date(now.getTime() + 3 * 86_400_000).toISOString(),
      }, ['status']);
    },
    async rejectArticle(id) {
      await lockedUpdate('tracker_articles', id, { status: 'held', hold_reason: 'rejected by editor' }, ['status', 'hold_reason']);
    },

    // What the daily email says about the pipeline.
    async getHealth(now, since, monthlyCapUsd) {
      const runs = must(await supabase.from('tracker_runs').select('stage, status').gte('started_at', since.toISOString()).limit(1000), 'recent runs') || [];
      const stages = {};
      for (const r of runs) {
        const s = (stages[r.stage] = stages[r.stage] || { ok: 0, failed: 0, capped: 0 });
        if (r.status === 'ok') s.ok += 1; else if (r.status === 'failed') s.failed += 1; else if (r.status === 'capped') s.capped += 1;
      }
      const monthSpend = await this.getMonthSpend(now);
      const failing = must(await supabase.from('tracker_source_state').select('source_key').gte('consecutive_failures', 6), 'failing sources') || [];
      const anyProblem = Object.values(stages).some((s) => s.failed || s.capped) || failing.length > 0 || monthSpend >= monthlyCapUsd;
      return { stages, monthSpend, monthlyCapUsd, failingSources: failing.map((f) => f.source_key), anyProblem };
    },

    // Everything the alert checks need, gathered in a few cheap queries.
    // Public activity in the past hour, for the flood alerts.
    async getSecurityFacts(now) {
      const since = new Date(now.getTime() - 3_600_000).toISOString();
      const count = async (query) => {
        const { count: n, error } = await query;
        if (error) throw error;
        return n || 0;
      };
      return {
        formSends: await count(supabase.from('rate_limit_hits').select('key', { count: 'exact', head: true }).like('key', '%:all').gte('created_at', since)),
        guestComments: await count(supabase.from('news_comment_guest_meta').select('comment_id', { count: 'exact', head: true }).gte('created_at', since)),
      };
    },

    async getAlertFacts(now, config) {
      const iso = (hoursAgo) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
      const stages = {};
      for (const stage of config.stages) {
        const latest = must(await supabase.from('tracker_runs').select('status, error, started_at').eq('stage', stage).neq('status', 'running').order('started_at', { ascending: false }).limit(1).maybeSingle(), 'latest run');
        const ok = must(await supabase.from('tracker_runs').select('finished_at').eq('stage', stage).in('status', ['ok', 'capped']).order('started_at', { ascending: false }).limit(1).maybeSingle(), 'latest ok run');
        stages[stage] = { latestStatus: latest?.status || null, latestError: latest?.error || null, lastOkAt: ok?.finished_at || null };
      }
      const count = async (table, build) => {
        const { count: n, error } = await build(supabase.from(table).select('id', { count: 'exact', head: true }));
        if (error) throw new Error(`count ${table}: ${error.message}`);
        return n || 0;
      };
      const [anyRuns, capped, collectedRecently, eventsEver, eventsRecently, failingSources, sanctionRows] = await Promise.all([
        count('tracker_runs', (q) => q),
        count('tracker_runs', (q) => q.eq('status', 'capped').gte('started_at', monthStart)),
        count('tracker_sources', (q) => q.gte('fetched_at', iso(config.nothingCollectedHours))),
        count('tracker_events', (q) => q),
        count('tracker_events', (q) => q.gte('created_at', iso(config.noEventsDays * 24))),
        supabase.from('tracker_source_state').select('source_key, last_error').gte('consecutive_failures', config.sourceFailures).then(({ data, error }) => { if (error) throw new Error(error.message); return data || []; }),
        supabase.from('tracker_sanctions_lists').select('list_name, last_refreshed_at, last_status, last_error').then(({ data, error }) => { if (error) throw new Error(error.message); return data || []; }),
      ]);
      return {
        stages, anyRunEver: anyRuns > 0, cappedThisMonth: capped > 0, collectedRecently, eventsEver, eventsRecently, failingSources,
        sanctions: Object.fromEntries(sanctionRows.map((r) => [r.list_name, r])),
      };
    },

    async getAlertLastSent(key) {
      const row = must(await supabase.from('tracker_alerts').select('last_sent_at').eq('key', key).maybeSingle(), 'alert last sent');
      return row?.last_sent_at || null;
    },

    async saveAlertSent(key, now) {
      const { data } = await supabase.from('tracker_alerts').select('times_sent').eq('key', key).maybeSingle();
      must(await supabase.from('tracker_alerts').upsert({ key, last_sent_at: now.toISOString(), times_sent: (data?.times_sent || 0) + 1 }), 'save alert');
    },

    async saveSourceState(key, { ok, error = null, items = 0, now, cursor }) {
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
          ...(cursor !== undefined ? { cursor } : {}),
        }),
        'save source state'
      );
    },
  };
}
