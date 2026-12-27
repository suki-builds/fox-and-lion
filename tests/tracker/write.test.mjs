import test from 'node:test';
import assert from 'node:assert/strict';
import { checkStory, countSentences, findCopiedPhrases } from '../../lib/tracker/style-check.mjs';
import { formatMoney, buildBrief, SYSTEM_PROMPT, STORY_TOOL } from '../../lib/tracker/write-prompt.mjs';
import { runWrite, factsHash } from '../../lib/tracker/write.mjs';

const NOW = new Date('2026-12-13T12:00:00Z');

const GOOD = {
  title: 'Helsing raises €600 million in Series D',
  description: 'Helsing, a German defence AI company, has raised €600 million. Lightspeed led the round.',
  bullets: ['Lightspeed Venture Partners led the Series D round.', 'The company is based in Munich.'],
  body: ['Helsing, a German defence AI company, has raised €600 million in a Series D funding round.', 'Lightspeed led the investment.'],
};

test('style check passes clean copy', () => {
  assert.deepEqual(checkStory(GOOD, []), []);
});

test('style check catches each house rule', () => {
  const bad = (patch, re) => assert.ok(checkStory({ ...GOOD, ...patch }, []).some((p) => re.test(p)), `expected ${re} for ${JSON.stringify(patch).slice(0, 60)}`);
  bad({ title: 'A'.repeat(70) }, /Title is 70 characters/);
  bad({ description: 'One sentence only.' }, /exactly two/);
  bad({ description: 'x'.repeat(160) + '. And more.' }, /under 150/);
  bad({ body: ["The firm didn't comment."] }, /contraction/);
  bad({ body: ['The firm — based in Munich — grew.'] }, /em dash/);
  bad({ body: ['US firms were involved.'] }, /"U\.S\."/);
  bad({ body: ['It is a think tank.'] }, /think tank/);
  bad({ body: ['The deal was not small, it was huge.'] }, /it is not A/);
  bad({ body: ['The company will modernize its defense line.'] }, /American spelling/);
  bad({ body: ['The deal was reportedly signed.'] }, /reportedly/);
  bad({ body: ['The minister said "we will build this together with industry".'] }, /direct quote/);
  bad({ body: [] }, /body is empty/);
  bad({ title: 'Helsing raises €600m' , body: ['word '.repeat(310)] }, /maximum is 300/);
});

test('copy check flags reused headline wording but not names', () => {
  const src = ['Germany defence start-up Helsing raises funding from existing investors this week'];
  assert.ok(findCopiedPhrases('Germany defence start-up Helsing raises funding from existing investors', src).length > 0);
  assert.deepEqual(findCopiedPhrases('Helsing raised money from backers in Munich', src), []);
  assert.equal(countSentences('Lt. Gen. Smith spoke. The U.S. Army replied.'), 2);
});

test('money is written the house way', () => {
  assert.equal(formatMoney(600_000_000, 'EUR'), '€600m');
  assert.equal(formatMoney(1_500_000, 'GBP'), '£1.5m');
  assert.equal(formatMoney(12_000_000_000, 'USD', true), 'up to $12bn');
  assert.equal(formatMoney(60_000_000, 'USD'), '$60m');
  assert.equal(formatMoney(150_000_000_000, 'KRW'), 'KRW 150bn');
  assert.equal(formatMoney(250_000, 'EUR'), '€250,000');
  assert.equal(formatMoney(null, 'EUR'), null);
});

const data = (over = {}) => ({
  event: { id: 'e1', type: 'funding', subtype: 'series_d_plus', amount: 600_000_000, currency: 'EUR', amount_is_ceiling: false, event_date: '2026-12-12', contract_ref: null, held: false, ...over.event },
  company: { name: 'Helsing', hq_country: 'DE' },
  parties: [{ name: 'Lightspeed', role: 'lead_investor', hq_country: 'US' }],
  sources: [
    { rank: 3, title_en: 'Helsing raises EUR 600m', title_original: 'Helsing raises EUR 600m', extracted_facts: { company_activity: 'Builds defence AI.', key_facts: ['The money will fund production.', 'The money will fund production!'] } },
    { rank: 6, title_en: 'lead post', extracted_facts: { key_facts: ['A leaked claim.'] } },
  ],
  ...over.data,
});

test('the brief carries the facts, drops lead claims and duplicates', () => {
  const brief = buildBrief(data(), NOW);
  assert.match(brief, /Company: Helsing, headquartered in Germany/);
  assert.match(brief, /Amount: €600m/);
  assert.match(brief, /lead investor: Lightspeed \(United States\)/);
  assert.match(brief, /What the company does: Builds defence AI\./);
  assert.equal((brief.match(/will fund production/g) || []).length, 1);
  assert.ok(!brief.includes('leaked claim'));
});

// ---- the stage, against an in-memory store ----
function memory({ spent = 0, newJobs = [], updateJobs = [], sync = [], events = {} } = {}) {
  const log = { inserted: [], updated: [], statuses: [], touched: [], runs: [], tags: [] };
  return {
    log,
    async startRun() { return 'r'; }, async finishRun(_, p) { log.runs.push(p); },
    async getMonthSpend() { return spent; },
    async getArticlesToSync() { return sync; },
    async getEventsNeedingArticles() { return newJobs; },
    async getArticlesToUpdate() { return updateJobs; },
    async loadEventForWriting(id) { return events[id] || data(); },
    async slugExists(slug) { return log.inserted.some((a) => a.slug === slug); },
    async insertArticle(row, tag) { log.inserted.push(row); log.tags.push(tag); },
    async updateArticle(id, p) { log.updated.push([id, p]); },
    async setArticleStatus(id, p) { log.statuses.push([id, p]); },
    async touchArticle(id) { log.touched.push(id); },
  };
}
const claudeSays = (...stories) => { let i = 0; return { calls: [], async callTool(args) { this.calls.push(args); const input = stories[Math.min(i++, stories.length - 1)]; return { input, usage: { input_tokens: 2000, output_tokens: 400 }, model: 'claude-sonnet-5-5' }; } }; };

test('a clear event is written and published with its tag and update window', async () => {
  const store = memory({ newJobs: [{ event_id: 'e1' }] });
  const claude = claudeSays(GOOD);
  const s = await runWrite({ store, claude, now: NOW });
  assert.deepEqual(s.published, ['helsing-raises-600-million-in-series-d']);
  const row = store.log.inserted[0];
  assert.equal(row.status, 'published');
  assert.equal(row.published_at, NOW.toISOString());
  assert.equal(row.update_until, new Date(NOW.getTime() + 3 * 86_400_000).toISOString());
  assert.equal(store.log.tags[0], 'funding-and-finance');
  assert.equal(row.body, GOOD.body.join('\n\n'));
  assert.equal(claude.calls.length, 1);
  assert.ok(store.log.runs[0].dollars > 0);
});

test('an event still held in shadow mode gets a draft, not a publication', async () => {
  const store = memory({ newJobs: [{ event_id: 'e1' }], events: { e1: data({ event: { held: true } }) } });
  const s = await runWrite({ store, claude: claudeSays(GOOD), now: NOW });
  assert.deepEqual(s.drafted, ['helsing-raises-600-million-in-series-d']);
  assert.equal(store.log.inserted[0].status, 'draft');
  assert.equal(store.log.inserted[0].published_at, null);
});

test('a draft that breaks the rules is repaired once, and held if it still fails', async () => {
  const dirty = { ...GOOD, body: ["The firm didn't say."] };
  const fixed = await runWrite({ store: memory({ newJobs: [{ event_id: 'e1' }] }), claude: claudeSays(dirty, GOOD), now: NOW });
  assert.equal(fixed.published.length, 1);
  const store = memory({ newJobs: [{ event_id: 'e1' }] });
  const claude = claudeSays(dirty);
  const s = await runWrite({ store, claude, now: NOW });
  assert.equal(claude.calls.length, 3);                         // first draft plus two repairs
  assert.equal(s.held.length, 1);
  assert.equal(store.log.inserted[0].status, 'held');
  assert.match(store.log.inserted[0].hold_reason, /style check failed.*contraction/);
  assert.match(claude.calls[1].user, /It breaks these rules/);
});

test('a slug used by a human-written post is never taken', async () => {
  const store = memory({ newJobs: [{ event_id: 'e1' }] });
  const taken = new Set(['helsing-raises-600-million-in-series-d']);
  const s = await runWrite({ store, claude: claudeSays(GOOD), isSlugTaken: async (slug) => taken.has(slug), now: NOW });
  assert.deepEqual(s.published, ['helsing-raises-600-million-in-series-d-2026']);
});

test('drafts are released and ineligible articles withdrawn without any Claude call', async () => {
  const store = memory({ sync: [{ article_id: 'a1', slug: 'one', article_status: 'draft', eligible: true, held: false }, { article_id: 'a2', slug: 'two', article_status: 'published', eligible: false, held: false }, { article_id: 'a3', slug: 'three', article_status: 'published', eligible: true, held: true }] });
  const claude = claudeSays(GOOD);
  const s = await runWrite({ store, claude, now: NOW });
  assert.deepEqual(s.released, ['one']); assert.deepEqual(s.withdrawn, ['two', 'three']);
  assert.equal(store.log.statuses[0][1].status, 'published');
  assert.equal(store.log.statuses[1][1].hold_reason, 'event no longer eligible');
  assert.equal(store.log.statuses[2][1].hold_reason, 'event held for review');
  assert.equal(claude.calls.length, 0);
});

test('updates: unchanged facts cost nothing; a change inside the window is a quiet update, after it a correction', async () => {
  const d = data();
  const same = memory({ updateJobs: [{ article_id: 'a1', event_id: 'e1', slug: 's', facts_hash: factsHash(d), update_until: '2026-12-15T00:00:00Z' }] });
  const c0 = claudeSays(GOOD);
  const r0 = await runWrite({ store: same, claude: c0, now: NOW });
  assert.equal(r0.unchanged, 1); assert.equal(c0.calls.length, 0); assert.deepEqual(same.log.touched, ['a1']);

  const inside = memory({ updateJobs: [{ article_id: 'a1', event_id: 'e1', slug: 's', facts_hash: 'old', update_until: '2026-12-15T00:00:00Z' }] });
  await runWrite({ store: inside, claude: claudeSays(GOOD), now: NOW });
  assert.match(inside.log.updated[0][1].update_note, /with further details/);
  assert.equal(inside.log.updated[0][1].is_updated, true);
  assert.equal('published_at' in inside.log.updated[0][1], false);   // an update never moves it up the list
  assert.equal('slug' in inside.log.updated[0][1], false);

  const after = memory({ updateJobs: [{ article_id: 'a1', event_id: 'e1', slug: 's', facts_hash: 'old', update_until: '2026-12-10T00:00:00Z' }] });
  await runWrite({ store: after, claude: claudeSays(GOOD), now: NOW });
  assert.match(after.log.updated[0][1].update_note, /to reflect a correction/);
});

test('a failed rewrite leaves the published text alone and is not retried in a loop', async () => {
  const store = memory({ updateJobs: [{ article_id: 'a1', event_id: 'e1', slug: 's', facts_hash: 'old', update_until: '2026-12-15T00:00:00Z' }] });
  const s = await runWrite({ store, claude: claudeSays({ ...GOOD, body: ["It didn't."] }), now: NOW });
  assert.equal(store.log.updated.length, 0); assert.equal(s.failed, 1); assert.deepEqual(store.log.touched, ['a1']);
});

test('the monthly cap stops writing', async () => {
  const store = memory({ spent: 11, newJobs: [{ event_id: 'e1' }] });
  const claude = claudeSays(GOOD);
  const s = await runWrite({ store, claude, now: NOW, options: { monthlyCapUsd: 10 } });
  assert.equal(claude.calls.length, 0); assert.equal(store.log.runs[0].status, 'capped'); assert.equal(s.stoppedBecause, 'monthly cap reached');
});

test('the facts hash ignores party order and changes when a figure changes', () => {
  const a = data(); const b = data();
  b.parties = [{ name: 'Atomico', role: 'investor' }, ...a.parties]; const c = { ...a, parties: [...b.parties].reverse() };
  assert.equal(factsHash(b), factsHash(c));
  assert.notEqual(factsHash(a), factsHash(b));
  assert.notEqual(factsHash(a), factsHash(data({ event: { amount: 650_000_000 } })));
});

const longBody = Array.from({ length: 6 }, (_, i) => 'Helsing said the funding will expand production, extend its software team, and open a second site in Germany, according to the plan set out for the coming year number ' + i + '.');

test('a record with many facts is held to a full-length body, a thin record is not', async () => {
  const rich = data();
  rich.sources[0].extracted_facts.key_facts = ['Fact one about production.', 'Fact two about the team.', 'Fact three about the site.', 'Fact four about the timeline.', 'Fact five about the lead investor.', 'Fact six about the market.'];
  const stubBody = { ...GOOD, body: ['Helsing has raised €600 million.', 'Lightspeed led the investment.'] };
  const longStory = { ...GOOD, body: longBody };
  const store = memory({ newJobs: [{ event_id: 'e1' }], events: { e1: rich } });
  const claude = claudeSays(stubBody, longStory);
  const s = await runWrite({ store, claude, now: NOW });
  assert.equal(claude.calls.length, 2);                              // the stub was sent back for repair
  assert.match(claude.calls[1].user, /body is \d+ words, but the record holds 6 further facts/);
  assert.equal(s.published.length, 1);
  assert.equal(store.log.inserted[0].body, longBody.join('\n\n'));

  const thin = memory({ newJobs: [{ event_id: 'e1' }] });             // the default record has two facts
  const c2 = claudeSays(stubBody);
  await runWrite({ store: thin, claude: c2, now: NOW });
  assert.equal(c2.calls.length, 1);                                   // a short article is accepted
});

test('the writer is told to use the Oxford comma and aim for 150 to 300 words', async () => {
  const claude = claudeSays(GOOD);
  await runWrite({ store: memory({ newJobs: [{ event_id: 'e1' }] }), claude, now: NOW });
  assert.match(claude.calls[0].system, /Oxford comma/);
  assert.match(claude.calls[0].system, /150 to 300 words/);
  assert.ok(!/60 to 120 words/.test(claude.calls[0].system));
});

test('the brief names the entity as reported when the record is filed under a group name', () => {
  const d = data();
  d.sources[0].extracted_facts.company = { name: 'Helsing UK', country: 'GB' };
  const brief = buildBrief(d, NOW);
  assert.match(brief, /Named in the reports as: Helsing UK \(filed under the group name Helsing\)/);
  assert.ok(!/Named in the reports as/.test(buildBrief(data(), NOW)));      // no line when the names agree
});

const rich = () => {
  const d = data();
  d.parties = [{ name: 'Lightspeed', role: 'lead_investor', hq_country: 'US' }, { name: 'Atomico', role: 'investor', hq_country: 'GB' }];
  d.sources[0].extracted_facts.parties = [
    { name: 'Lightspeed Venture Partners', role: 'lead_investor', description: 'California venture investor', participation: 'new' },
    { name: 'Atomico', role: 'investor', description: 'London-based growth investor', participation: 'existing' },
  ];
  d.sources[0].extracted_facts.not_disclosed = ['valuation', 'individual investment amounts'];
  d.related = {
    history: [{ subtype: 'series_c', amount: 100_000_000, currency: 'EUR', date: '2025-09-01' }],
    investorDeals: [{ investor: 'Lightspeed', company: 'Tekever', subtype: 'series_b', amount: 40_000_000, currency: 'EUR', date: '2026-10-12' }],
  };
  return d;
};

test('the brief describes each party, separates new from existing investors, and lists non-disclosure and related deals', () => {
  const brief = buildBrief(rich(), NOW);
  assert.match(brief, /investor: Atomico \(United Kingdom; London-based growth investor; existing investor\)/);
  assert.match(brief, /Not disclosed by the parties: valuation; individual investment amounts/);
  assert.match(brief, /Earlier funding recorded for this company:\n- series c, €100m, 2025-09-01/);
  assert.match(brief, /Related deals from our records[^\n]*:\n- Lightspeed led Tekever: series b, €40m, 2026-10-12/);
  assert.ok(!/Related deals/.test(buildBrief(data(), NOW)));            // nothing related, no section
});

test('the writer prompt carries the new rules: m and bn, no sums, attribution of claims, non-disclosure, descriptors, the order', () => {
  assert.match(SYSTEM_PROMPT, /£22m, \$60m, €1\.5bn, never "million" or "billion"/);
  assert.match(SYSTEM_PROMPT, /Do not work out totals, shares, percentages/);
  assert.match(SYSTEM_PROMPT, /which the company says/);
  assert.match(SYSTEM_PROMPT, /The valuation was not disclosed/);
  assert.match(SYSTEM_PROMPT, /short descriptor when the record gives one/);
  assert.match(SYSTEM_PROMPT, /under "Related deals from our records"/);
  assert.match(SYSTEM_PROMPT, /Oxford comma/);
});

test('articles have no summary bullets: none asked for, none required, none stored', async () => {
  assert.ok(!('bullets' in STORY_TOOL.input_schema.properties));
  assert.ok(!STORY_TOOL.input_schema.required.includes('bullets'));
  assert.ok(!/^- bullets:/m.test(SYSTEM_PROMPT));
  assert.match(SYSTEM_PROMPT, /There is no bulleted summary/);
  const { bullets, ...withoutBullets } = GOOD;
  assert.deepEqual(checkStory(withoutBullets, []), []);
  const store = memory({ newJobs: [{ event_id: 'e1' }] });
  await runWrite({ store, claude: claudeSays(withoutBullets), now: NOW });
  assert.equal(store.log.inserted.length, 1);
  assert.ok(!('bullets' in store.log.inserted[0]));
});
