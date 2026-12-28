import test from 'node:test';
import assert from 'node:assert/strict';
import { nameKey, similarity, isWordPrefix, stripGeoSuffix } from '../../lib/tracker/names.mjs';
import { eventConflict, mergeFields, checkSanctions, runMatch, DEFAULTS } from '../../lib/tracker/match.mjs';

const NOW = new Date('2026-12-13T12:00:00Z');

test('nameKey folds legal suffixes, accents, case and punctuation', () => {
  assert.equal(nameKey('Helsing GmbH'), 'helsing');
  assert.equal(nameKey('HELSING, Inc.'), 'helsing');
  assert.equal(nameKey('Kongsberg Gruppen ASA'), 'kongsberg gruppen');
  assert.equal(nameKey('Škoda & Co'), 'skoda');
  assert.equal(nameKey('Quantum Systems GmbH'), 'quantum systems');
  assert.equal(nameKey('Rheinmetall AG'), 'rheinmetall');
  assert.equal(nameKey('AB'), 'ab'); // never reduced to nothing
  assert.ok(isWordPrefix('shield', 'shield ai'));
  assert.ok(!isWordPrefix('shield', 'shielded'));
  assert.ok(similarity('rheinmetall', 'rheinmetal') > 0.9);
});

const inc = (o = {}) => ({ type: 'deal', subtype: 'contract', amount: null, currency: null, amountUsd: null, contractRef: null, counterpartyKeys: [], ...o });
const ev = (o = {}) => ({ type: 'deal', subtype: 'contract', amount: null, currency: null, amount_normalised: null, contract_ref: null, parties: [], ...o });

test('eventConflict: same contract id merges, different ids and customers stay apart', () => {
  assert.equal(eventConflict(ev({ contract_ref: 'ABC-1' }), inc({ contractRef: 'abc-1', amount: 5 })), null);
  assert.equal(eventConflict(ev({ contract_ref: 'ABC-1' }), inc({ contractRef: 'ABC-2' })), 'contract');
  const mod = ev({ parties: [{ name: 'UK Ministry of Defence', role: 'customer' }] });
  assert.equal(eventConflict(mod, inc({ counterpartyKeys: [nameKey('Bundeswehr')] })), 'party');
  assert.equal(eventConflict(mod, inc({ counterpartyKeys: [nameKey('Ministry of Defence')] })), null);
  assert.equal(eventConflict(ev(), inc({ counterpartyKeys: [nameKey('Bundeswehr')] })), null); // nothing to compare
});

test('eventConflict: amounts and subtypes', () => {
  const f = (o) => ev({ type: 'funding', subtype: 'series_b', amount: 100, currency: 'EUR', amount_normalised: 108, ...o });
  const g = (o) => inc({ type: 'funding', subtype: 'series_b', amount: 100, currency: 'EUR', amountUsd: 108, ...o });
  assert.equal(eventConflict(f(), g({ amount: 101 })), null);        // rounding
  assert.equal(eventConflict(f(), g({ amount: 150 })), 'amount');
  assert.equal(eventConflict(f(), g({ subtype: 'series_c' })), 'subtype');
  assert.equal(eventConflict(f(), g({ subtype: 'other_funding' })), null);
  assert.equal(eventConflict(f(), g({ amount: 90, currency: 'GBP', amountUsd: 110 })), null);   // across currencies, within 6%
  assert.equal(eventConflict(f(), g({ amount: 90, currency: 'GBP', amountUsd: 160 })), 'amount');
  assert.equal(eventConflict(f(), g({ amount: 90, currency: 'TWD', amountUsd: null })), null);  // cannot compare
});

test('mergeFields: fills empty, ranks per field, respects locks', () => {
  const funding = { type: 'funding', amount: 100, currency: 'EUR', amount_is_ceiling: false, amount_normalised: 108, subtype: null, event_date: '2026-12-01', contract_ref: null, field_ranks: { amount: 3, event_date: 3 }, locked_fields: [] };
  const incoming = { fields: { amount: 120, currency: 'EUR', amount_is_ceiling: false, amount_normalised: 130, subtype: 'seed', event_date: '2026-12-02', contract_ref: null } };
  // A company release (1) beats trade press (3) on the amount; the empty subtype is filled.
  const a = mergeFields(funding, incoming, 1);
  assert.equal(a.patch.amount, 120); assert.equal(a.patch.subtype, 'seed'); assert.equal(a.patch.event_date, '2026-12-02');
  // General press (4) does not replace trade press (3), but fills the empty subtype.
  const b = mergeFields(funding, incoming, 4);
  assert.equal(b.patch.amount, undefined); assert.equal(b.patch.subtype, 'seed'); assert.equal(b.patch.event_date, undefined);
  // For a deal, a government notice (2) beats a company release (1) on value.
  const deal = { ...funding, type: 'deal', field_ranks: { amount: 1 } };
  assert.equal(mergeFields(deal, incoming, 2).patch.amount, 120);
  assert.equal(mergeFields({ ...funding, field_ranks: { amount: 2 }, type: 'deal' }, incoming, 1).patch.amount, undefined);
  // A hand-edited field is never touched.
  assert.equal(mergeFields({ ...funding, locked_fields: ['amount'] }, incoming, 1).patch.amount, undefined);
  // A value with no recorded rank (set by hand before locking, or older data) is not replaced.
  assert.equal(mergeFields({ ...funding, field_ranks: {} }, incoming, 1).patch.amount, undefined);
});

test('checkSanctions: exact flags, near-match warns', () => {
  const entries = [{ name: 'Rostec', name_key: 'rostec', list_name: 'uk' }, { name: 'Rostec', name_key: 'rostec', list_name: 'eu' }, { name: 'Kalashnikov Concern', name_key: 'kalashnikov concern', list_name: 'ofac' }];
  assert.deepEqual(checkSanctions('rostec', entries).exact.sort(), ['eu', 'uk']);
  const near = checkSanctions('kalashnikov consern', entries);
  assert.equal(near.exact.length, 0);
  assert.equal(near.near, 'Kalashnikov Concern');
  assert.equal(checkSanctions('helsing', entries).near, null);
  // The same name listed for another country is not an exact hit.
  const ru = [{ name: 'Alpha', name_key: 'alpha', list_name: 'uk', countries: ['RU'] }];
  assert.deepEqual(checkSanctions('alpha', ru, 'RU').exact, ['uk']);
  const other = checkSanctions('alpha', ru, 'DE');
  assert.deepEqual(other.exact, []);
  assert.equal(other.near, 'Alpha');
  assert.deepEqual(checkSanctions('alpha', ru, null).exact, ['uk']); // unknown country: treated as a hit
});

// ---- the whole stage, against an in-memory store ----
function memoryStore({ sanctions = [] } = {}) {
  const s = { companies: [], events: [], parties: [], sources: new Map(), n: 0, runs: [], reviews: {} };
  const id = (p) => `${p}${++s.n}`;
  const api = {
    s,
    async startRun() { return 'r'; }, async finishRun(_, p) { s.runs.push(p); },
    async backfillKeys() {}, async countSanctions() { return sanctions.length; },
    async claimExtracted() { return [...s.sources.values()].filter((x) => x.status === 'extracted' && x.rank < 6); },
    async getPendingLeads() { return [...s.sources.values()].filter((x) => x.status === 'pending_confirmation'); },
    async releaseClaim() {},
    async markNeedsReview(i, note) { s.sources.get(i).status = 'needs_review'; s.reviews[i] = note; },
    async linkSource(i, eventId, status) { Object.assign(s.sources.get(i), { event_id: eventId, status }); },
    async findCompaniesByKey(k) { return s.companies.filter((c) => c.name_key === k || (c.aliasKeys || []).includes(k)); },
    async findSimilarCompanies(w) { return s.companies.filter((c) => c.name_key.startsWith(w)); },
    async insertCompany(row, slug) { const c = { id: id('c'), slug, locked_fields: [], sanctioned: false, ...row }; s.companies.push(c); return c; },
    async updateCompany(i, p) { Object.assign(s.companies.find((c) => c.id === i), p); },
    async addAlias(companyId, alias, aliasKey) { s.aliases = s.aliases || []; s.aliases.push({ companyId, alias, aliasKey }); const c = s.companies.find((x) => x.id === companyId); (c.aliasKeys = c.aliasKeys || []).push(aliasKey); },
    async findSanctions() { return sanctions; },
    async findCandidateEvents(cid, type, from, to) { return s.events.filter((e) => e.company_id === cid && e.type === type && e.event_date >= from && e.event_date <= to).map((e) => ({ ...e, parties: s.parties.filter((p) => p.event_id === e.id) })); },
    async insertEvent(row, parties) { const e = { id: id('e'), locked_fields: [], ...row }; s.events.push(e); await api.addParties(e.id, parties); return e; },
    async updateEvent(i, p) { Object.assign(s.events.find((e) => e.id === i), p); },
    async addParties(eid, ps) { ps.forEach((p) => s.parties.push({ event_id: eid, ...p })); },
  };
  return api;
}
let k = 0;
function add(store, facts, { rank = 3, status = 'extracted', published = '2026-12-10T10:00:00Z' } = {}) {
  const sid = `s${++k}`;
  store.s.sources.set(sid, { id: sid, rank, status, platform: rank === 6 ? 'bluesky' : null, published_at: published, extracted_facts: { is_event: true, event_type: 'funding', subtype: 'series_a', relevance: 'core_defence_tech', amount_is_ceiling: false, parties: [], confidence: 0.9, ...facts } });
  return sid;
}
const rates = { async toUsd(amount, cur) { return cur === 'USD' ? amount : cur === 'EUR' ? Math.round(amount * 1.08) : null; } };
const run = (store, options = {}) => runMatch({ store, rates, now: NOW, options: { shadowMode: false, ...options } });
const sanctionsLoaded = [{ name: 'Rostec', name_key: 'rostec', list_name: 'uk' }];

test('a new company and event are created approved and visible once past shadow mode', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'Helsing GmbH', country: 'DE' }, amount: 50_000_000, currency: 'EUR', headline_en: 'h' });
  const r = await run(st);
  assert.equal(r.created, 1); assert.equal(r.companiesCreated, 1);
  const [c] = st.s.companies; const [e] = st.s.events;
  assert.equal(c.status, 'approved'); assert.equal(c.relevance, 'core'); assert.equal(c.is_europe, true); assert.equal(c.slug, 'helsing');
  assert.equal(e.held, false); assert.equal(e.has_european_party, true); assert.equal(e.amount_normalised, 54_000_000);
});

test('shadow mode and missing sanctions lists hold new events', async () => {
  const st = memoryStore();
  add(st, { company: { name: 'Helsing', country: 'DE' }, amount: 1000, currency: 'EUR', headline_en: 'h' });
  await run(st, { shadowMode: true });
  assert.equal(st.s.events[0].held, true);
  assert.match(st.s.events[0].held_reason, /shadow mode/);
  assert.match(st.s.events[0].held_reason, /sanctions lists not loaded/);
});

test('a second report of the same round merges; a better source wins the amount', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'Helsing', country: 'DE' }, amount: 100_000_000, currency: 'EUR', event_date: '2026-12-09', headline_en: 'a' }, { rank: 4 });
  await run(st);
  add(st, { company: { name: 'HELSING GmbH', country: 'DE' }, amount: 101_000_000, currency: 'EUR', event_date: '2026-12-10', parties: [{ name: 'Lightspeed', role: 'lead_investor', country: 'US' }], headline_en: 'b' }, { rank: 1 });
  const r = await run(st);
  assert.equal(r.merged, 1); assert.equal(st.s.events.length, 1);
  assert.equal(st.s.events[0].amount, 101_000_000);          // company release (1) beats general press (4)
  assert.equal(st.s.events[0].field_ranks.amount, 1);
  assert.equal(st.s.parties.length, 1);
  assert.equal(st.s.companies.length, 1);
});

test('two contracts for different customers in the same week stay separate events', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  const deal = (customer) => ({ event_type: 'deal', subtype: 'contract', company: { name: 'Quantum Systems', country: 'DE' }, parties: [{ name: customer, role: 'customer' }], event_date: '2026-12-09', headline_en: 'x' });
  add(st, deal('UK Ministry of Defence'), { rank: 2 });
  add(st, deal('Bundeswehr'), { rank: 2 });
  await run(st);
  assert.equal(st.s.events.length, 2);
});

test('a conflicting amount creates a separate event and holds it', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'Tekever', country: 'PT' }, amount: 20_000_000, currency: 'EUR', event_date: '2026-12-08', headline_en: 'a' });
  await run(st);
  add(st, { company: { name: 'Tekever', country: 'PT' }, amount: 60_000_000, currency: 'EUR', event_date: '2026-12-09', headline_en: 'b' });
  await run(st);
  assert.equal(st.s.events.length, 2);
  assert.equal(st.s.events[1].held, true);
  assert.match(st.s.events[1].held_reason, /figures differ/);
});

test('reports more than 14 days apart are separate events', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'Tekever', country: 'PT' }, amount: 20_000_000, currency: 'EUR', event_date: '2026-11-01', headline_en: 'a' });
  add(st, { company: { name: 'Tekever', country: 'PT' }, amount: 20_000_000, currency: 'EUR', event_date: '2026-12-09', headline_en: 'b' });
  await run(st);
  assert.equal(st.s.events.length, 2);
});

test('a name that looks like a variant of an existing company goes to review, not a duplicate', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'Shield', country: 'US' }, headline_en: 'a' });
  await run(st);
  const sid = add(st, { company: { name: 'Shield AI', country: 'US' }, headline_en: 'b', event_date: '2026-11-01' });
  const r = await run(st);
  assert.equal(r.needsReview, 1); assert.equal(st.s.companies.length, 1);
  assert.match(st.s.reviews[sid], /variant of existing company "Shield"/);
});

test('leads attach to a matching event but never create one', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'Tekever', country: 'PT' }, amount: 20_000_000, currency: 'EUR', event_date: '2026-12-08', headline_en: 'a' });
  add(st, { company: { name: 'Unknown Co', country: 'FR' }, amount: 1, currency: 'EUR', headline_en: 'lead' }, { rank: 6, status: 'pending_confirmation' });
  const lead = add(st, { company: { name: 'Tekever', country: 'PT' }, amount: 20_000_000, currency: 'EUR', event_date: '2026-12-08', headline_en: 'lead2' }, { rank: 6, status: 'pending_confirmation' });
  const r = await run(st);
  assert.equal(r.created, 1); assert.equal(r.leadsAttached, 1); assert.equal(r.leadsWaiting, 1);
  assert.equal(st.s.companies.length, 1);
  assert.equal(st.s.sources.get(lead).status, 'matched');
});

test('a Russian or Belarusian party hides the event; a sanctions match flags the company', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { event_type: 'deal', subtype: 'export_order', company: { name: 'Acme Defence', country: 'DE' }, parties: [{ name: 'Rosoboron', role: 'customer', country: 'RU' }], headline_en: 'a' });
  add(st, { company: { name: 'Rostec', country: 'RU' }, headline_en: 'b' });
  const r = await run(st);
  const acme = st.s.events.find((e) => e.has_blocked_region_party);
  assert.equal(acme.visibility, 'hidden');
  assert.equal(r.sanctionedFlagged, 1);
  assert.equal(st.s.companies.find((c) => c.name === 'Rostec').sanctioned, true);
});

test('an Indian company is left off the tracker; an Indian customer of another company is not', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'Raphe', country: 'IN' }, headline_en: 'a' });
  add(st, { event_type: 'deal', subtype: 'export_order', company: { name: 'Acme Defence', country: 'DE' }, parties: [{ name: 'Indian Army', role: 'customer', country: 'IN' }], headline_en: 'b' });
  await run(st);
  const hidden = st.s.events.filter((e) => e.visibility === 'hidden');
  assert.equal(hidden.length, 1);
  assert.equal(st.s.companies.find((c) => c.name === 'Raphe').status, 'rejected');
  assert.equal(st.s.companies.find((c) => c.name === 'Acme Defence').status, 'approved');
});

test('large amounts and low confidence are held after launch', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'BigCo', country: 'GB' }, amount: 200_000_000, currency: 'EUR', headline_en: 'a' });
  add(st, { company: { name: 'FuzzyCo', country: 'GB' }, confidence: 0.3, headline_en: 'b' });
  await run(st);
  const big = st.s.events[0]; const fuzzy = st.s.events[1];
  assert.match(big.held_reason, /amount above/);
  assert.match(fuzzy.held_reason, /low extraction confidence/);
  assert.equal(st.s.companies.find((c) => c.name === 'FuzzyCo').relevance, 'review');
});

test('stripGeoSuffix only removes country and region words from the end', () => {
  assert.equal(stripGeoSuffix('anduril uk'), 'anduril');
  assert.equal(stripGeoSuffix('thales australia'), 'thales');
  assert.equal(stripGeoSuffix('bae systems united kingdom'), 'bae systems');
  assert.equal(stripGeoSuffix('rheinmetall international'), 'rheinmetall');
  assert.equal(stripGeoSuffix('shield ai'), 'shield ai');          // not a country word
  assert.equal(stripGeoSuffix('uk'), 'uk');                         // a name that is only such a word is left alone
});

test('a branch of an existing group resolves to the group, is remembered as an alias, and keeps its own country tag', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'Anduril', country: 'US' }, headline_en: 'a', event_date: '2026-11-01' });
  await run(st);
  add(st, { event_type: 'deal', subtype: 'contract', company: { name: 'Anduril UK', country: 'GB' }, amount: 27_000_000, currency: 'GBP', event_date: '2026-12-10', headline_en: 'b' });
  const r = await run(st);
  assert.equal(st.s.companies.length, 1);                              // no second company
  assert.equal(st.s.companies[0].hq_country, 'US');                    // the group keeps its own headquarters
  assert.equal(st.s.aliases.length, 1); assert.equal(st.s.aliases[0].aliasKey, 'anduril uk');
  const deal = st.s.events.find((e) => e.type === 'deal');
  assert.equal(deal.company_id, st.s.companies[0].id);
  assert.equal(deal.has_uk_party, true);                               // the UK branch still counts as a UK party
  assert.equal(deal.has_european_party, true);
  assert.equal(r.needsReview, 0);
  // the next report using the branch name finds the alias directly
  add(st, { event_type: 'deal', subtype: 'contract', company: { name: 'Anduril UK', country: 'GB' }, amount: 1_000_000, currency: 'GBP', event_date: '2026-12-11', headline_en: 'c' });
  await run(st);
  assert.equal(st.s.aliases.length, 1); assert.equal(st.s.companies.length, 1);
});

test('the group can arrive after its branch, and a group with no known parent is not guessed at', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'Thales UK', country: 'GB' }, headline_en: 'a' });
  await run(st);
  add(st, { company: { name: 'Thales', country: 'FR' }, headline_en: 'b', event_date: '2026-11-01' });
  await run(st);
  assert.equal(st.s.companies.length, 1);                              // filed with the existing record, not duplicated
  assert.equal(st.s.companies[0].name, 'Thales UK');                   // (a person can rename it)
  const st2 = memoryStore({ sanctions: sanctionsLoaded });
  add(st2, { company: { name: 'Shield', country: 'US' }, headline_en: 'a' });
  await run(st2);
  const sid = add(st2, { company: { name: 'Shield AI', country: 'US' }, headline_en: 'b', event_date: '2026-11-01' });
  const r = await run(st2);
  assert.equal(r.needsReview, 1); assert.match(st2.s.reviews[sid], /variant of existing company/);   // different companies still go to a person
});

test('a new event keeps the short headline, and an older one without it picks one up', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  const report = { company: { name: 'Helsing', country: 'DE' }, event_date: '2026-12-09', headline_en: 'h' };
  add(st, report);
  await run(st);
  assert.equal(st.s.events[0].headline, null);
  add(st, { ...report, short_headline: 'Series A funding round' });
  await run(st);
  assert.equal(st.s.events[0].headline, 'Series A funding round');
  add(st, { ...report, short_headline: 'A different wording' });
  await run(st);
  assert.equal(st.s.events.length, 1);
  assert.equal(st.s.events[0].headline, 'Series A funding round'); // the first one stays
});

test('a later report about a rejected name stays off the tracker', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'National Armaments', country: 'US' }, event_date: '2026-10-01', headline_en: 'a' });
  await run(st);
  st.s.companies[0].status = 'rejected';
  add(st, { company: { name: 'National Armaments', country: 'US' }, event_date: '2026-12-09', headline_en: 'b' });
  await run(st);
  assert.equal(st.s.events.length, 2);
  assert.equal(st.s.events[1].visibility, 'hidden');
});

test('an imported item is held, and a company new with it waits for approval', async () => {
  const st = memoryStore({ sanctions: sanctionsLoaded });
  add(st, { company: { name: 'Helsing', country: 'DE' }, amount: 1000, currency: 'EUR', headline_en: 'h' });
  [...st.s.sources.values()].at(-1).review_note = 'import: test';
  await run(st);
  assert.equal(st.s.events[0].held, true);
  assert.match(st.s.events[0].held_reason, /waiting for approval/);
  assert.equal(st.s.companies[0].status, 'pending');
});
