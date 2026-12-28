import { nameKey, slugify, similarity, isWordPrefix, firstWord, stripGeoSuffix, isEurope, isBlocked, isExcludedHq } from './names.mjs';

// Stage 3 of the tracker pipeline: connect each extracted item to a company
// and an event, merge duplicate reports, check regions and sanctions, and
// decide whether the event is held for review. Uses no API tokens.

export const DEFAULTS = {
  maxItems: 25,
  budgetMs: 45_000,
  claimStaleMinutes: 10,
  windowDays: 14,              // reports within this many days of an event can be the same event
  amountTolerance: 0.03,       // same-currency amounts closer than this are the same figure
  amountToleranceFx: 0.06,     // across currencies, via the hidden USD value
  lowConfidence: 0.6,
  holdAboveUsd: 110_000_000,   // about EUR 100m
  nearSanctionsScore: 0.85,
  similarCompanyScore: 0.9,
  shadowMode: true,            // hold every new event until the publish stage releases it
};

const DAY = 86_400_000;
const PARTY_ROLES_FOR_CONFLICT = new Set(['customer', 'counterparty', 'acquirer', 'target', 'supplier']);

// Which sources win a field. Government notices lead for contract details;
// company or investor releases lead everywhere else (spec, "Per-field source ranking").
const STANDARD_ORDER = [1, 2, 3, 4, 5];
const GOVERNMENT_FIRST = [2, 1, 3, 4, 5];
const orderFor = (type, field) => (type === 'deal' && ['amount', 'event_date', 'contract_ref'].includes(field) ? GOVERNMENT_FIRST : STANDARD_ORDER);
const beats = (order, newRank, oldRank) => order.indexOf(newRank) !== -1 && order.indexOf(newRank) < (order.indexOf(oldRank) === -1 ? 99 : order.indexOf(oldRank));

const dateOnly = (value) => (value ? new Date(value).toISOString().slice(0, 10) : null);
const daysBetween = (a, b) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) / DAY;

function partyKeys(parties) {
  return (parties || []).filter((p) => PARTY_ROLES_FOR_CONFLICT.has(p.role)).map((p) => nameKey(p.name));
}
function keysOverlap(a, b) {
  return a.some((x) => b.some((y) => x === y || x.includes(y) || y.includes(x) || similarity(x, y) >= 0.85));
}

// Decides whether a new report conflicts with an existing event.
// Returns null (compatible) or the kind of conflict:
//   'contract'  different notice or contract ids: clearly two events
//   'party'     different customers or counterparties: clearly two events
//   'subtype'   a different round or deal type
//   'amount'    figures that disagree: separate event, but flagged for review
// The same contract id always means the same event.
export function eventConflict(existing, incoming, config = DEFAULTS) {
  if (existing.contract_ref && incoming.contractRef) {
    return existing.contract_ref.trim().toLowerCase() === incoming.contractRef.trim().toLowerCase() ? null : 'contract';
  }
  if (incoming.type === 'deal') {
    const a = partyKeys(existing.parties);
    const b = incoming.counterpartyKeys;
    if (a.length && b.length && !keysOverlap(a, b)) return 'party';
  }
  if (existing.subtype && incoming.subtype && existing.subtype !== incoming.subtype &&
      !existing.subtype.startsWith('other_') && !incoming.subtype.startsWith('other_')) return 'subtype';
  if (existing.amount != null && incoming.amount != null) {
    if (existing.currency === incoming.currency) {
      const gap = Math.abs(existing.amount - incoming.amount) / Math.max(existing.amount, incoming.amount);
      if (gap > config.amountTolerance) return 'amount';
    } else if (existing.amount_normalised != null && incoming.amountUsd != null) {
      const gap = Math.abs(existing.amount_normalised - incoming.amountUsd) / Math.max(existing.amount_normalised, incoming.amountUsd);
      if (gap > config.amountToleranceFx) return 'amount';
    }
  }
  return null;
}

// What a later report adds to an event. Fills empty fields; replaces a value
// only when this source's rank wins for that field. Locked fields are never
// touched. Returns { patch, ranks } (patch is empty when nothing changes).
export function mergeFields(event, incoming, rank, config = DEFAULTS) {
  const patch = {};
  const ranks = { ...(event.field_ranks || {}) };
  const locked = new Set(event.locked_fields || []);
  const take = (field, value, group = [field]) => {
    if (value == null || group.some((g) => locked.has(g))) return;
    const fill = event[field] == null;
    const replace = !fill && ranks[field] != null && beats(orderFor(event.type, field), rank, ranks[field]);
    if (!fill && !replace) return; // a value set by hand or by an unknown source is left alone
    group.forEach((g) => { if (incoming.fields[g] !== undefined) patch[g] = incoming.fields[g]; });
    ranks[field] = rank;
  };

  take('amount', incoming.fields.amount, ['amount', 'currency', 'amount_is_ceiling', 'amount_normalised']);
  take('event_date', incoming.fields.event_date);
  take('subtype', incoming.fields.subtype);
  take('contract_ref', incoming.fields.contract_ref);
  return { patch, ranks };
}

// Reasons an event goes to the held queue instead of being published.
export function holdReasons({ confidence, amount, amountUsd, sanctionsLoaded, nearSanctions, conflictWithExisting, imported, config }) {
  const reasons = [];
  if (imported) reasons.push('imported: waiting for approval');
  if (config.shadowMode) reasons.push('shadow mode');
  if (!sanctionsLoaded) reasons.push('sanctions lists not loaded');
  if (confidence != null && confidence < config.lowConfidence) reasons.push('low extraction confidence');
  if (amountUsd != null ? amountUsd > config.holdAboveUsd : (amount != null && amount > 100_000_000)) reasons.push('amount above EUR 100m');
  if (nearSanctions) reasons.push(`near-match to sanctioned entity: ${nearSanctions}`);
  if (conflictWithExisting) reasons.push('figures differ from a recent report of the same company');
  return reasons;
}

// Checks a company name against the stored sanctions entries.
// An exact name match counts as a hit (the company is flagged) only when the
// entry's countries are unknown or include the company's country; the same
// name from a different country is treated as a near-match, so it is held
// for a person to look at rather than labelled "Sanctioned" in public.
// Returns { exact: [lists], near: 'Entity Name' | null }.
export function checkSanctions(key, entries, country = null, config = DEFAULTS) {
  const exact = new Set();
  let near = null;
  let best = 0;
  for (const e of entries) {
    const countries = e.countries || [];
    const sameCountry = !country || countries.length === 0 || countries.includes(country);
    const score = e.name_key === key ? 1 : similarity(key, e.name_key || '');
    if (e.name_key === key && sameCountry) exact.add(e.list_name);
    else if (score >= config.nearSanctionsScore && score > best) { best = score; near = e.name; }
  }
  return { exact: [...exact], near: exact.size ? null : near };
}

const RELEVANCE_MAP = { core_defence_tech: 'core', prime_or_contractor: 'prime' };

// Finds the company an item is about. Returns one of:
//   { company }                      existing company
//   { create: {...} }                no match; make a pending one
//   { review: 'reason' }             ambiguous or looks like a variant; a person decides
async function resolveCompany(facts, store, config) {
  const key = nameKey(facts.company.name);
  const found = await store.findCompaniesByKey(key);
  if (found.length === 1) return { company: found[0], key };
  if (found.length > 1) {
    const sameCountry = found.filter((c) => c.hq_country && c.hq_country === facts.company.country);
    if (sameCountry.length === 1) return { company: sameCountry[0], key };
    return { review: `ambiguous: matches ${found.map((c) => c.name).join(' / ')}`, key };
  }
  const similar = await store.findSimilarCompanies(firstWord(key));

  // One group, several branches: "Anduril UK" belongs with "Anduril". The reported
  // name is remembered as an alias so the next report resolves straight away.
  const group = stripGeoSuffix(key);
  const members = new Map();
  if (group !== key) for (const c of await store.findCompaniesByKey(group)) members.set(c.id, c);
  for (const c of similar) if (c.name_key !== key && stripGeoSuffix(c.name_key || nameKey(c.name)) === group) members.set(c.id, c);
  if (members.size > 0) {
    const list = [...members.values()];
    const parent = list.find((c) => (c.name_key || nameKey(c.name)) === group) || (list.length === 1 ? list[0] : null);
    if (parent) return { company: parent, key, viaGroup: true };
    return { review: `ambiguous group: matches ${list.map((c) => c.name).join(' / ')}`, key };
  }

  for (const c of similar) {
    const other = c.name_key || nameKey(c.name);
    const countriesFit = !c.hq_country || !facts.company.country || c.hq_country === facts.company.country;
    if (countriesFit && (isWordPrefix(key, other) || similarity(key, other) >= config.similarCompanyScore)) {
      return { review: `possible variant of existing company "${c.name}"`, key };
    }
  }
  return {
    key,
    create: {
      name: facts.company.name,
      name_key: key,
      hq_country: facts.company.country,
      is_europe: isEurope(facts.company.country),
      // Borderline classifications are not shown until someone has looked.
      relevance: facts.confidence < config.lowConfidence ? 'review' : RELEVANCE_MAP[facts.relevance] || 'review',
      // Approved at once, so that every company in the tracker table has a page.
      status: isExcludedHq(facts.company.country) ? 'rejected' : 'approved',
    },
  };
}

function regionFlags(facts, company) {
  // The company's own headquarters and the country of the entity named in the report (a UK branch of a U.S. group counts as both).
  const countries = [company.hq_country, facts.company.country, ...facts.parties.map((p) => p.country)].filter(Boolean);
  return {
    has_european_party: countries.some(isEurope),
    has_uk_party: countries.includes('GB'),
    has_blocked_region_party: countries.some(isBlocked),
  };
}

async function matchOne(item, ctx) {
  const { store, config, rates, now } = ctx;
  const facts = item.extracted_facts;
  const isLead = item.rank === 6;
  // Entries imported by hand (review_note starts with "import") are never shown until approved.
  const imported = String(item.review_note || '').startsWith('import');
  const when = facts.event_date || dateOnly(item.published_at) || dateOnly(now);
  const out = { result: null };

  const resolved = await resolveCompany(facts, store, config);
  if (resolved.review) {
    await store.markNeedsReview(item.id, resolved.review);
    return { result: 'needs_review' };
  }

  let company = resolved.company;
  if (!company) {
    if (isLead) return { result: 'lead_waits' }; // a lead never creates a company
    // A company that is new with an import waits too, so it gets no page or map pin yet.
    const create = imported && resolved.create.status === 'approved' ? { ...resolved.create, status: 'pending' } : resolved.create;
    company = await store.insertCompany(create, slugify(resolved.key), facts.company.country);
    out.companyCreated = true;
  } else if (resolved.viaGroup) {
    await store.addAlias(company.id, facts.company.name, resolved.key);
  }
  // (a branch's country says nothing about where the group is headquartered, so it is not copied to the group)
  if (company && !resolved.create && !resolved.viaGroup && !company.hq_country && facts.company.country && !(company.locked_fields || []).includes('hq_country')) {
    await store.updateCompany(company.id, { hq_country: facts.company.country, is_europe: isEurope(facts.company.country) });
    company.hq_country = facts.company.country;
  }

  // Sanctions
  const entries = await store.findSanctions(resolved.key, firstWord(resolved.key));
  const sanctions = checkSanctions(resolved.key, entries, company.hq_country || facts.company.country, config);
  if (sanctions.exact.length && !company.sanctioned) {
    await store.updateCompany(company.id, { sanctioned: true, sanctioned_lists: sanctions.exact });
    company.sanctioned = true;
    out.sanctioned = true;
  }

  const amountUsd = facts.amount != null ? await rates.toUsd(facts.amount, facts.currency, when) : null;
  const incoming = {
    type: facts.event_type,
    subtype: facts.subtype,
    amount: facts.amount,
    currency: facts.currency,
    amountUsd,
    contractRef: facts.contract_ref,
    counterpartyKeys: partyKeys(facts.parties),
    fields: {
      amount: facts.amount, currency: facts.currency, amount_is_ceiling: facts.amount_is_ceiling, amount_normalised: amountUsd,
      event_date: facts.event_date || dateOnly(item.published_at), subtype: facts.subtype, contract_ref: facts.contract_ref,
    },
  };

  const lo = new Date(new Date(when).getTime() - config.windowDays * DAY).toISOString().slice(0, 10);
  const hi = new Date(new Date(when).getTime() + config.windowDays * DAY).toISOString().slice(0, 10);
  const candidates = await store.findCandidateEvents(company.id, facts.event_type, lo, hi);

  let target = null;
  let amountConflict = false;
  // Shown entries are tried first: one hidden as a duplicate must not take in
  // later reports, which would then never be seen.
  const hidden = (e) => (e.visibility === 'hidden' ? 1 : 0);
  for (const e of candidates.sort((a, b) => hidden(a) - hidden(b) || daysBetween(a.event_date || when, when) - daysBetween(b.event_date || when, when))) {
    const conflict = eventConflict(e, incoming, config);
    if (conflict === null) { target = e; break; }
    if (conflict === 'amount') amountConflict = true;
  }

  if (target) {
    if (isLead) {
      await store.linkSource(item.id, target.id, 'matched'); // attached, never changes the event
      return { ...out, result: 'lead_attached' };
    }
    const { patch, ranks } = mergeFields(target, incoming, item.rank, config);
    const confidence = Math.max(target.confidence ?? 0, facts.confidence);
    const extra = { confidence };
    // Entries made before short headlines existed pick one up from a later report.
    if (!target.headline && facts.short_headline && !(target.locked_fields || []).includes('headline')) extra.headline = facts.short_headline;
    if (Object.keys(patch).length) extra.field_ranks = ranks;
    // A merge can push an unheld event over the size threshold; then it waits for review.
    const merged = { ...target, ...patch };
    if (!target.held) {
      const reasons = holdReasons({ confidence, amount: merged.amount, amountUsd: merged.amount_normalised, sanctionsLoaded: true, config: { ...config, shadowMode: false } });
      if (reasons.includes('amount above EUR 100m')) Object.assign(extra, { held: true, held_reason: 'amount above EUR 100m' });
    }
    await store.updateEvent(target.id, { ...patch, ...extra });
    const known = new Set((target.parties || []).map((p) => nameKey(p.name)));
    const fresh = facts.parties.filter((p) => !known.has(nameKey(p.name)));
    if (fresh.length) await store.addParties(target.id, fresh);
    await store.linkSource(item.id, target.id, 'matched');
    return { ...out, result: 'merged', changed: Object.keys(patch) };
  }

  if (isLead) return { ...out, result: 'lead_waits' }; // a lead never creates an event

  const flags = regionFlags(facts, company);
  const reasons = holdReasons({
    confidence: facts.confidence, amount: facts.amount, amountUsd,
    sanctionsLoaded: ctx.sanctionsLoaded, nearSanctions: sanctions.near, conflictWithExisting: amountConflict, imported, config,
  });
  const event = await store.insertEvent({
    company_id: company.id,
    type: facts.event_type,
    subtype: facts.subtype,
    amount: facts.amount,
    currency: facts.currency,
    amount_is_ceiling: facts.amount_is_ceiling,
    amount_normalised: amountUsd,
    event_date: incoming.fields.event_date,
    contract_ref: facts.contract_ref,
    headline: facts.short_headline || null,
    ...flags,
    // A company the editor has rejected (or a name that is not a company) stays off.
    visibility: company.status === 'rejected' || flags.has_blocked_region_party || isExcludedHq(company.hq_country || facts.company.country) ? 'hidden' : 'visible',
    held: reasons.length > 0,
    held_reason: reasons.length ? reasons.join('; ') : null,
    backfilled: !!item.backfill,
    confidence: facts.confidence,
    field_ranks: Object.fromEntries(['amount', 'event_date', 'subtype', 'contract_ref'].filter((f) => incoming.fields[f] != null).map((f) => [f, item.rank])),
  }, facts.parties);
  await store.linkSource(item.id, event.id, 'matched');
  return { ...out, result: 'created', held: reasons.length > 0, reasons };
}

// store: see lib/tracker/store.mjs (a fake one is used in the tests).
// rates: see lib/tracker/rates.mjs.
export async function runMatch({ store, rates, now = new Date(), options = {} }) {
  const config = { ...DEFAULTS, ...options };
  const started = Date.now();
  const runId = await store.startRun(now, 'match');
  const summary = {
    claimed: 0, created: 0, merged: 0, leadsAttached: 0, leadsWaiting: 0, needsReview: 0, failed: 0,
    companiesCreated: 0, sanctionedFlagged: 0, held: 0, stoppedBecause: null,
  };
  try {
    await store.backfillKeys(nameKey);
    const sanctionsLoaded = (await store.countSanctions()) > 0;
    const ctx = { store, config, rates, now, sanctionsLoaded };

    // Ranked items first (they create events), then leads still waiting (they can only attach).
    const items = await store.claimExtracted(config.maxItems, now, config.claimStaleMinutes);
    const leads = items.length < config.maxItems ? await store.getPendingLeads(config.maxItems - items.length) : [];
    summary.claimed = items.length;

    for (const item of [...items, ...leads]) {
      if (Date.now() - started > config.budgetMs) { summary.stoppedBecause = 'time budget'; await store.releaseClaim(item.id).catch(() => {}); continue; }
      try {
        const r = await matchOne(item, ctx);
        if (r.companyCreated) summary.companiesCreated += 1;
        if (r.sanctioned) summary.sanctionedFlagged += 1;
        if (r.result === 'created') { summary.created += 1; if (r.held) summary.held += 1; }
        else if (r.result === 'merged') summary.merged += 1;
        else if (r.result === 'lead_attached') summary.leadsAttached += 1;
        else if (r.result === 'lead_waits') summary.leadsWaiting += 1;
        else if (r.result === 'needs_review') summary.needsReview += 1;
      } catch (error) {
        summary.failed += 1;
        summary.lastError = String(error?.message || error).slice(0, 300);
        await store.releaseClaim(item.id).catch(() => {});
      }
    }
    await store.finishRun(runId, {
      status: summary.failed && summary.failed === summary.claimed ? 'failed' : 'ok',
      items_extracted: 0,
      error: summary.lastError || null,
    });
    return summary;
  } catch (error) {
    await store.finishRun(runId, { status: 'failed', error: String(error?.message || error).slice(0, 500) }).catch(() => {});
    throw error;
  }
}
