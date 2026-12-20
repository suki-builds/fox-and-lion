import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFacts, runExtract, fetchFullText } from '../../lib/tracker/extract.mjs';
import { Tally, priceFor } from '../../lib/tracker/costs.mjs';
import { ClaudeError } from '../../lib/tracker/claude.mjs';

const NOW = new Date('2026-12-13T12:00:00Z');

const GOOD = {
  is_event: true, event_type: 'funding', subtype: 'series_d_plus', relevance: 'core_defence_tech',
  company: { name: 'Helsing', country: 'de' }, amount: 600000000, currency: 'eur', event_date: '2026-12-12',
  parties: [{ name: 'Lightspeed', role: 'lead_investor', country: 'US' }, { name: 'Bad', role: 'wizard' }],
  headline_en: 'Helsing raises EUR 600m', confidence: 0.9,
};

test('validateFacts tidies a good answer and drops what it cannot trust', () => {
  const { ok, facts } = validateFacts(GOOD);
  assert.ok(ok);
  assert.equal(facts.company.country, 'DE');
  assert.equal(facts.currency, 'EUR');
  assert.equal(facts.parties.length, 1); // invalid role removed
  const rich = validateFacts({ ...GOOD, company_activity: ' Builds   drones ', key_facts: ['One', '', 'Two', 'Three', 'Four', 'Five', 7] }).facts;
  assert.equal(rich.company_activity, 'Builds drones');
  assert.deepEqual(rich.key_facts, ['One', 'Two', 'Three', 'Four', 'Five']);   // 7 is not text; empty ones are skipped
  const described = validateFacts({ ...GOOD, parties: [{ name: 'Atomico', role: 'investor', country: 'gb', description: ' London-based growth investor ', participation: 'existing' }, { name: 'Fund', role: 'investor', participation: 'maybe' }], not_disclosed: ['valuation', '', 'amounts', 'a', 'b', 'c'] }).facts;
  assert.deepEqual([described.parties[0].description, described.parties[0].participation, described.parties[1].participation], ['London-based growth investor', 'existing', null]);
  assert.deepEqual(described.not_disclosed, ['valuation', 'amounts', 'a', 'b']);
  const many = validateFacts({ ...GOOD, key_facts: Array.from({ length: 14 }, (_, i) => `Fact ${i + 1}`) }).facts;
  assert.equal(many.key_facts.length, 10);
  const bad = validateFacts({ ...GOOD, subtype: 'contract', amount: -5, event_date: '2026-02-31', currency: 'euros' }).facts;
  assert.equal(bad.subtype, null);      // a deal subtype on a funding event
  assert.equal(bad.amount, null);
  assert.equal(bad.currency, null);
  assert.equal(bad.event_date, null);   // impossible date
});

test('validateFacts rejects unusable answers and accepts a clear non-event', () => {
  assert.equal(validateFacts(null).ok, false);
  assert.equal(validateFacts({ ...GOOD, company: {} }).ok, false);
  assert.equal(validateFacts({ ...GOOD, confidence: 3 }).ok, false);
  const no = validateFacts({ is_event: false, reason: 'opinion piece', headline_en: 'x', confidence: 0.95 });
  assert.ok(no.ok);
  assert.equal(no.facts.is_event, false);
});

test('cost tally prices Haiku and Sonnet, and flags unknown models', () => {
  assert.deepEqual(priceFor('claude-sonnet-5-5'), [2, 10]);
  const t = new Tally();
  t.record({ input_tokens: 1_000_000, output_tokens: 1_000_000 }, 'claude-haiku-5-5');
  assert.ok(Math.abs(t.dollars - 0.6) < 1e-9);
  t.record({ input_tokens: 5 }, 'mystery-model');
  assert.deepEqual([...t.unpriced], ['mystery-model']);
});

// A fake store holding items in memory.
function fakeStore({ items, spent = 0, leadsExpired = 0 }) {
  const rows = new Map(items.map((i) => [i.id, { extraction_attempts: 0, ...i }]));
  const log = { runs: [], saved: {}, failures: {}, released: [] };
  return {
    log, rows,
    async startRun(now, stage) { log.stage = stage; return 'run1'; },
    async finishRun(id, patch) { log.runs.push(patch); },
    async expireLeads() { return leadsExpired; },
    async getMonthSpend() { return spent; },
    async claimNew(limit) { return [...rows.values()].slice(0, limit); },
    async releaseClaim(id) { log.released.push(id); },
    async saveExtraction(id, p) { log.saved[id] = p; },
    async recordFailure(id, error, final) { log.failures[id] = { error, final }; },
  };
}
const item = (id, extra = {}) => ({ id, url: `https://ex.com/${id}`, title_original: `Title ${id}`, outlet: 'X', platform: null, rank: 3, published_at: '2026-12-12T00:00:00Z', snippet: 'text', ...extra });
const claudeReturning = (fn) => ({
  calls: [],
  async callTool(args) { this.calls.push(args); const input = fn(args, this.calls.length); if (input instanceof Error) throw input; return { input, usage: { input_tokens: 1000, output_tokens: 200 }, model: 'claude-haiku-5-5' }; },
});
const noText = async () => '';

test('runExtract stores facts, clears nothing it should keep, and routes by outcome', async () => {
  const store = fakeStore({ items: [item('a'), item('b'), item('c', { rank: 6, platform: 'bluesky' }), item('d'), item('e')] });
  const claude = claudeReturning(({ user }) => {
    if (user.includes('Title a')) return GOOD;
    if (user.includes('Title b')) return { is_event: false, reason: 'opinion', headline_en: 'b', confidence: 0.9 };
    if (user.includes('Title c')) return GOOD;
    if (user.includes('Title d')) return { ...GOOD, relevance: 'out_of_scope' };
    return { nonsense: true };
  });
  const s = await runExtract({ store, claude, fetchText: noText, now: NOW });
  assert.equal(store.log.stage, 'extract');
  assert.equal(store.log.saved.a.status, 'extracted');
  assert.equal(store.log.saved.b.status, 'dropped');
  assert.equal(store.log.saved.c.status, 'pending_confirmation'); // a lead waits
  assert.equal(store.log.saved.d.status, 'dropped');              // out of scope
  assert.equal(store.log.saved.a.titleEn, 'Helsing raises EUR 600m');
  assert.deepEqual(store.log.failures.e, { error: 'confidence missing or out of range', final: false });
  assert.equal(s.events, 1);
  assert.equal(s.leadsWaiting, 1);
  assert.equal(s.retried, 1);
  assert.equal(store.log.runs[0].status, 'ok');
  assert.ok(store.log.runs[0].dollars > 0);
});

test('an item failing its last attempt is marked final', async () => {
  const store = fakeStore({ items: [item('a', { extraction_attempts: 2 })] });
  await runExtract({ store, claude: claudeReturning(() => ({})), fetchText: noText, now: NOW });
  assert.equal(store.log.failures.a.final, true);
});

test('monthly cap stops the run before any call is made', async () => {
  const store = fakeStore({ items: [item('a')], spent: 10.5 });
  const claude = claudeReturning(() => GOOD);
  const s = await runExtract({ store, claude, fetchText: noText, now: NOW, options: { monthlyCapUsd: 10 } });
  assert.equal(claude.calls.length, 0);
  assert.equal(store.log.runs[0].status, 'capped');
  assert.equal(s.stoppedBecause, 'monthly cap reached');
});

test('the cap also stops a run part-way and returns unread items to the queue', async () => {
  const items = ['a', 'b', 'c', 'd'].map((i) => item(i));
  const store = fakeStore({ items, spent: 9.999999 });
  const claude = claudeReturning(() => GOOD);
  const s = await runExtract({ store, claude, fetchText: noText, now: NOW, options: { monthlyCapUsd: 10, concurrency: 1 } });
  assert.ok(claude.calls.length < 4);
  assert.equal(s.stoppedBecause, 'monthly cap reached');
  assert.ok(store.log.released.length >= 4 - claude.calls.length);
});

test('a fatal API error (bad key) fails the run and keeps items for later', async () => {
  const store = fakeStore({ items: [item('a'), item('b')] });
  const claude = claudeReturning(() => new ClaudeError('HTTP 401', { status: 401, fatal: true }));
  const s = await runExtract({ store, claude, fetchText: noText, now: NOW, options: { concurrency: 1 } });
  assert.equal(store.log.runs[0].status, 'failed');
  assert.match(store.log.runs[0].error, /401/);
  assert.equal(Object.keys(store.log.failures).length, 0); // no attempts burned
  assert.ok(store.log.released.includes('a') && store.log.released.includes('b'));
  assert.equal(s.stoppedBecause, 'API refused the request');
});

test('three transient failures in a row stop the run without burning attempts', async () => {
  const store = fakeStore({ items: ['a', 'b', 'c', 'd', 'e'].map((i) => item(i)) });
  const claude = claudeReturning(() => new ClaudeError('HTTP 529', { status: 529, transient: true }));
  await runExtract({ store, claude, fetchText: noText, now: NOW, options: { concurrency: 1 } });
  assert.equal(claude.calls.length, 3);
  assert.equal(store.log.runs[0].status, 'failed');
  assert.equal(Object.keys(store.log.failures).length, 0);
});

test('full text is fetched once when the model asks, and not for social posts', async () => {
  const long = 'x'.repeat(900);
  const store = fakeStore({ items: [item('a'), item('b', { platform: 'bluesky', rank: 6 })] });
  let fetched = [];
  const claude = claudeReturning((args) => (args.user.includes(long) ? GOOD : { ...GOOD, needs_full_text: true, confidence: 0.4 }));
  await runExtract({ store, claude, fetchText: async (url) => { fetched.push(url); return long; }, now: NOW, options: { concurrency: 1 } });
  assert.deepEqual(fetched, ['https://ex.com/a']);
  assert.equal(store.log.saved.a.facts.confidence, 0.9);   // second pass used
  assert.equal(store.log.saved.b.facts.confidence, 0.4);   // lead: no fetch
  assert.equal(claude.calls.length, 3);
});

test('fetchFullText refuses non-https, private hosts and Google News', async () => {
  const never = async () => { throw new Error('should not fetch'); };
  for (const url of ['http://ex.com/a', 'https://127.0.0.1/a', 'https://localhost/a', 'https://db.internal/a', 'https://news.google.com/rss/articles/x']) {
    assert.equal(await fetchFullText(url, { fetchImpl: never, maxChars: 100, timeoutMs: 1000, maxBytes: 1000 }), '');
  }
  const html = '<html><nav>menu</nav><script>bad()</script><p>The company raised money.</p></html>';
  const ok = await fetchFullText('https://ex.com/a', {
    fetchImpl: async () => new Response(html, { headers: { 'content-type': 'text/html' } }), maxChars: 100, timeoutMs: 1000, maxBytes: 5000,
  });
  assert.equal(ok, 'The company raised money.');
});
