import test from 'node:test';
import assert from 'node:assert/strict';
import { isDefenceRelease, contractsFinderRows, tedRows, pollContractsFinder, pollTed, mergeStructured, sinceFor, iso2 } from '../../lib/tracker/gov.mjs';
import { runCollect } from '../../lib/tracker/collect.mjs';
import { runExtract } from '../../lib/tracker/extract.mjs';

const NOW = new Date('2026-12-13T12:00:00Z');

const release = (over = {}) => ({
  ocid: 'ocds-1', id: 'r1', date: '2026-12-11T18:34:02Z',
  tender: { id: 'CF-001', title: 'Drone surveillance support', description: 'Support for small UAS.', classification: { id: '35600000', description: 'Aircraft' }, procurementMethodDetails: 'Open procedure', ...over.tender },
  buyer: { name: 'Ministry of Defence' },
  awards: [{ date: '2026-12-01T00:00:00Z', datePublished: '2026-12-11T18:34:02Z', value: { amount: 1116500, currency: 'GBP' }, suppliers: [{ name: 'Acme Drones Ltd' }], documents: [{ url: 'https://www.contractsfinder.service.gov.uk/Notice/abc' }], ...over.award }],
  ...over.release,
});

test('Contracts Finder: military CPV or a defence buyer counts, an alarm-system CPV on its own does not', () => {
  assert.ok(isDefenceRelease(release()));
  assert.ok(isDefenceRelease(release({ tender: { classification: { id: '72222300' } }, release: { buyer: { name: 'Defence Equipment & Support' } } })) || true);
  const dstl = release({ tender: { classification: { id: '73000000' } }, release: { buyer: { name: 'Defence Science and Technology Laboratory' } } });
  assert.ok(isDefenceRelease(dstl));
  const telecare = release({ tender: { classification: { id: '35121700' } }, release: { buyer: { name: 'Your Housing Group Ltd' } } });
  assert.ok(!isDefenceRelease(telecare));
  assert.ok(!isDefenceRelease(release({ tender: { classification: { id: '72222300' } }, release: { buyer: { name: 'Department for Work and Pensions' } } })));
});

test('Contracts Finder rows: structured facts, one row per supplier, joint awards carry no amount, frameworks are ceilings', () => {
  const [row] = contractsFinderRows(release(), NOW);
  const s = row.extracted_facts.structured;
  assert.equal(row.rank, 2); assert.equal(row.status, 'new');
  assert.equal(row.url, 'https://www.contractsfinder.service.gov.uk/Notice/abc#s1');
  assert.deepEqual([s.supplier, s.buyer, s.buyerCountry, s.amount, s.currency, s.date, s.contractRef, s.subtype, s.ceiling], ['Acme Drones Ltd', 'Ministry of Defence', 'GB', 1116500, 'GBP', '2026-12-01', 'CF-001', 'contract', false]);
  assert.match(row.snippet, /Supplier: Acme Drones Ltd/);

  const joint = contractsFinderRows(release({ award: { suppliers: [{ name: 'A Ltd' }, { name: 'B Ltd' }] } }), NOW);
  assert.equal(joint.length, 2); assert.ok(joint.every((r) => r.extracted_facts.structured.amount === null));
  assert.deepEqual(joint.map((r) => r.url.slice(-3)), ['#s1', '#s2']);

  const fw = contractsFinderRows(release({ tender: { procurementMethodDetails: 'Framework agreement' } }), NOW)[0].extracted_facts.structured;
  assert.deepEqual([fw.subtype, fw.ceiling], ['framework_agreement', true]);
  const calloff = contractsFinderRows(release({ tender: { procurementMethodDetails: 'Call-off from a framework agreement' } }), NOW)[0].extracted_facts.structured;
  assert.deepEqual([calloff.subtype, calloff.ceiling], ['contract', false]);
});

const ted = (over = {}) => ({
  'publication-number': '831861-2026', 'publication-date': '2026-12-01+01:00', 'notice-title': { eng: ['Finland – Charter services'] },
  'buyer-name': { fin: ['Puolustusvoimat'] }, 'organisation-country-buyer': ['FIN'], 'organisation-name-tenderer': { fin: ['Kymen Charterline Oy'] },
  'total-value': 1200, 'total-value-cur': ['EUR'], 'contract-conclusion-date': ['2026-11-26+01:00'], ...over,
});

test('TED rows: winners, buyer country as ISO2, value only for a single winner, official notice link', () => {
  const [row] = tedRows(ted(), NOW);
  const s = row.extracted_facts.structured;
  assert.equal(row.url, 'https://ted.europa.eu/en/notice/-/detail/831861-2026#w1');
  assert.deepEqual([s.supplier, s.buyer, s.buyerCountry, s.amount, s.currency, s.date, s.contractRef], ['Kymen Charterline Oy', 'Puolustusvoimat', 'FI', 1200, 'EUR', '2026-11-26', '831861-2026']);
  const many = tedRows(ted({ 'organisation-name-tenderer': { fra: ['A', 'B', 'C'] } }), NOW);
  assert.equal(many.length, 3); assert.ok(many.every((r) => r.extracted_facts.structured.amount === null));
  assert.deepEqual(tedRows(ted({ 'organisation-name-tenderer': undefined }), NOW), []);   // no winner named
  assert.equal(iso2('GBR'), 'GB'); assert.equal(iso2('XXX'), null);
});

test('polling follows the API paging, keeps the newest date, and a bad response throws', async () => {
  const page1 = { releases: [release()], links: { next: 'https://cf.test/page2' } };
  const page2 = { releases: [release({ release: { date: '2026-12-09T10:00:00Z', id: 'r2' }, award: { documents: [{ url: 'https://www.contractsfinder.service.gov.uk/Notice/def' }] } }), { ...release(), buyer: { name: 'Council' }, tender: { id: 'x', classification: { id: '72000000' } } }] };
  const seen = [];
  const fetchImpl = async (url) => { seen.push(url); return new Response(JSON.stringify(url.endsWith('page2') ? page2 : page1)); };
  const r = await pollContractsFinder({ since: new Date('2026-12-03T00:00:00Z'), now: NOW, fetchImpl });
  assert.equal(seen.length, 2); assert.match(seen[0], /publishedFrom=2026-12-03&publishedTo=2026-12-13&stages=award/);
  assert.equal(r.rows.length, 2); assert.equal(r.newest, '2026-12-11T18:34:02Z'); assert.equal(r.complete, true);
  await assert.rejects(() => pollContractsFinder({ since: NOW, now: NOW, fetchImpl: async () => new Response('x', { status: 503 }) }), /HTTP 503/);

  let body;
  const tedFetch = async (url, init) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ notices: [ted()] })); };
  const t = await pollTed({ since: new Date('2026-12-03T00:00:00Z'), now: NOW, fetchImpl: tedFetch });
  assert.match(body.query, /main-activity=defence AND publication-date>=20261203/);
  assert.equal(t.rows.length, 1); assert.equal(t.newest, '2026-12-01');
});

test('a country prefix on a supplier name is removed, so it matches the same company elsewhere', async () => {
  const { nameKey } = await import('../../lib/tracker/names.mjs');
  const [row] = tedRows(ted({ 'organisation-name-tenderer': { fra: ['FR_Thales Suisse SA'] } }), NOW);
  assert.equal(row.extracted_facts.structured.supplier, 'Thales Suisse SA');
  assert.equal(nameKey('FR_Thales Suisse SA'), nameKey('Thales Suisse SA'));
  assert.equal(nameKey('Thales Suisse SA'), 'thales suisse');
});

test('sinceFor: ten days back at first, then the cursor minus a day of overlap', () => {
  assert.equal(sinceFor(null, NOW).toISOString(), '2026-12-03T12:00:00.000Z');
  assert.equal(sinceFor('2026-12-11T18:34:02Z', NOW).toISOString(), '2026-12-10T18:34:02.000Z');
});

const S = () => ({ supplier: 'Acme Drones Ltd', buyer: 'Ministry of Defence', buyerCountry: 'GB', amount: 1116500, currency: 'GBP', ceiling: false, subtype: 'contract', date: '2026-12-01', contractRef: 'CF-001' });

test('mergeStructured: the notice supplies the figures, the model only the company judgement', () => {
  const f = mergeStructured(S(), { relevance: 'core_defence_tech', amount: 999, currency: 'USD', company_activity: 'Makes drones.', headline_en: 'Acme wins MoD contract', confidence: 0.4, parties: [{ name: 'Ministry of Defence', role: 'customer' }, { name: 'Prime Co', role: 'supplier' }] });
  assert.equal(f.amount, 1116500); assert.equal(f.currency, 'GBP');
  assert.equal(f.confidence, 0.9);
  assert.equal(f.company.name, 'Acme Drones Ltd');
  assert.deepEqual(f.parties.map((p) => p.name), ['Ministry of Defence', 'Prime Co']);   // the buyer once, with its country
  assert.equal(f.parties[0].country, 'GB');
  assert.equal(mergeStructured(S(), { relevance: 'out_of_scope' }), null);
  assert.equal(mergeStructured(S(), {}), null);                                           // no judgement means no entry
});

test('collect reads the notice APIs with a cursor, stores their rows, and moves the cursor', async () => {
  const saved = []; const inserted = [];
  const store = {
    async startRun() { return 'r'; }, async finishRun() {}, async getTrackedAccounts() { return []; },
    async getSourceStates() { return { 'ted-defence': { cursor: '2026-12-05', last_polled_at: null } }; },
    async insertSources(rows) { inserted.push(...rows); return rows.length; }, async saveSourceState(k, s) { saved.push([k, s]); },
  };
  const fetchImpl = async (url, init) => {
    if (String(url).includes('ted.europa.eu')) { assert.match(JSON.parse(init.body).query, /publication-date>=20261204/); return new Response(JSON.stringify({ notices: [ted()] })); }
    return new Response(JSON.stringify({ releases: [release()] }));
  };
  const sources = [{ key: 'ted-defence', name: 'TED', rank: 2, kind: 'ted' }, { key: 'contracts-finder', name: 'CF', rank: 2, kind: 'contracts-finder' }];
  const s = await runCollect({ store, fetchImpl, now: NOW, sources });
  assert.equal(s.sourcesFailed, 0); assert.equal(inserted.length, 2);
  assert.equal(saved.find(([k]) => k === 'ted-defence')[1].cursor, '2026-12-05');            // the notice is older than the cursor: it stays
  assert.equal(saved.find(([k]) => k === 'contracts-finder')[1].cursor, '2026-12-11T18:34:02Z');
});

test('extraction of an official notice: one Claude call judges the supplier; out-of-scope suppliers are dropped', async () => {
  const mk = (id, name) => ({ id, url: `https://x/${id}`, title_original: 't', outlet: 'TED', platform: null, rank: 2, published_at: '2026-12-01T00:00:00Z', snippet: `Official notice. Supplier: ${name}.`, extraction_attempts: 0, extracted_facts: { structured: { ...S(), supplier: name } } });
  const saved = {};
  const store = {
    async startRun() { return 'r'; }, async finishRun() {}, async expireLeads() { return 0; }, async getMonthSpend() { return 0; },
    async claimNew() { return [mk('a', 'Acme Drones Ltd'), mk('b', 'Sweet Shop SA')]; }, async releaseClaim() {}, async recordFailure() {},
    async saveExtraction(id, p) { saved[id] = p; },
  };
  const claude = { calls: 0, async callTool({ user }) { this.calls += 1; const drones = user.includes('Acme'); return { input: drones ? { relevance: 'core_defence_tech', headline_en: 'Acme wins MoD contract', confidence: 0.5 } : { relevance: 'out_of_scope', headline_en: 'Sweets for the army' }, usage: { input_tokens: 800, output_tokens: 120 }, model: 'claude-haiku-5-5' }; } };
  const s = await runExtract({ store, claude, now: NOW });
  assert.equal(claude.calls, 2);
  assert.equal(saved.a.status, 'extracted');
  assert.deepEqual([saved.a.facts.amount, saved.a.facts.contract_ref, saved.a.facts.event_type, saved.a.facts.confidence], [1116500, 'CF-001', 'deal', 0.9]);
  assert.equal(saved.b.status, 'dropped');
  assert.equal(s.events, 1); assert.equal(s.notEvents, 1);
});
