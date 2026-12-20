import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyQuotes, quoteKey } from '../../lib/tracker/quotes.mjs';
import { checkStory } from '../../lib/tracker/style-check.mjs';
import { buildBrief, allowedQuotes, SYSTEM_PROMPT } from '../../lib/tracker/write-prompt.mjs';
import { runExtract } from '../../lib/tracker/extract.mjs';
import { runWrite } from '../../lib/tracker/write.mjs';

const NOW = new Date('2026-12-13T12:00:00Z');
const TEXT = 'The Romanian Ministry of National Defence announced the plan on Tuesday. It said the capability answers the “urgent need to adapt to evolving security conditions in the Black Sea region”. A spokesperson added: We don’t expect delays to the first delivery in 2028.';

test('a quote is kept only if it is in the text, and its wording comes from the text', () => {
  const quotes = [
    { text: '"urgent need to adapt to evolving security conditions in the Black Sea region."', speaker: 'the ministry' },
    { text: 'We don\'t expect delays to the first delivery in 2028.', speaker: 'a spokesperson' },
    { text: 'The deal will transform European air defence for a generation.', speaker: 'invented' },
    { text: 'the plan on Tuesday', speaker: 'too short? no, four words, but not a statement' },
  ];
  const kept = verifyQuotes(quotes, TEXT, 2);
  assert.equal(kept.length, 2);                                       // the limit for an official source is two
  assert.equal(kept[0].text, 'urgent need to adapt to evolving security conditions in the Black Sea region');
  assert.equal(kept[1].text, 'We don’t expect delays to the first delivery in 2028');   // the source's own apostrophe, not the model's
  assert.ok(!kept.some((q) => /transform/.test(q.text)));              // an invented quote never survives
});

test('limits: a press report gets one phrase of under 15 words, leads and other ranks get none', () => {
  const quotes = [{ text: 'urgent need to adapt to evolving security conditions in the Black Sea region', speaker: 'the ministry' }, { text: 'We don’t expect delays to the first delivery in 2028', speaker: 'a spokesperson' }];
  assert.equal(verifyQuotes(quotes, TEXT, 3).length, 1);                // press: at most one
  const long = 'x'.repeat(0) + 'It said the capability answers the “urgent need to adapt to evolving security conditions in the Black Sea region and the wider southern flank of the alliance this year”';
  assert.equal(verifyQuotes([{ text: 'urgent need to adapt to evolving security conditions in the Black Sea region and the wider southern flank of the alliance this year', speaker: 's' }], long, 3).length, 0);   // over 14 words
  assert.equal(verifyQuotes([{ text: 'urgent need to adapt to evolving security conditions in the Black Sea region and the wider southern flank of the alliance this year', speaker: 's' }], long, 1).length, 1);  // official: up to 40
  assert.deepEqual(verifyQuotes(quotes, TEXT, 6), []);                  // a lead is never quoted
  assert.deepEqual(verifyQuotes(quotes, '', 2), []);
  assert.deepEqual(verifyQuotes(null, TEXT, 2), []);
  assert.equal(quoteKey('“Urgent need.”'), quoteKey('urgent need'));
});

const GOOD = {
  title: 'Romania to buy two air-defence systems', description: 'Romania plans to buy two command systems from Airbus. Germany leads the procurement.', bullets: ['Deliveries run from 2028 to 2030.'],
  body: ['Romania plans to buy two systems from Airbus.', 'The ministry said the capability answers the "urgent need to adapt to evolving security conditions in the Black Sea region". A spokesperson said "we don’t expect delays to the first delivery".'],
};

test('the style check exempts supplied quotes (even with contractions) and reports any other', () => {
  const allowed = ['urgent need to adapt to evolving security conditions in the Black Sea region', 'we don’t expect delays to the first delivery'];
  assert.deepEqual(checkStory(GOOD, [], { quotes: allowed }), []);
  const without = checkStory(GOOD, [], { quotes: [allowed[0]] });
  assert.ok(without.some((p) => /direct quote .*not one of the supplied quotes/.test(p)));
  assert.ok(checkStory(GOOD, []).length >= 1);                          // no quotes supplied: the quotation is reported
  const rule = checkStory({ ...GOOD, body: ['The firm didn’t comment.'] }, [], { quotes: allowed });
  assert.ok(rule.some((p) => /contraction/.test(p)));                   // outside a quote the rules still apply
});

const rec = (over = {}) => ({
  event: { id: 'e1', type: 'deal', subtype: 'contract', amount: 158_300_000, currency: 'EUR', amount_is_ceiling: false, event_date: '2026-12-08', held: false },
  company: { name: 'Airbus Defence and Space', hq_country: 'DE' },
  parties: [{ name: 'Romanian Ministry of National Defence', role: 'customer', hq_country: 'RO' }],
  sources: [{ rank: 3, title_en: 'Romania to buy SAMOC', extracted_facts: { quotes: [{ text: 'urgent need to adapt to evolving security conditions in the Black Sea region', speaker: 'the Romanian Ministry of National Defence' }], key_facts: [] } }],
  ...over,
});

test('a stretch of a supplied quote is allowed, a word changed inside it is not', () => {
  const full = 'we expect the first trials with a NATO army to begin in 2027 as planned';
  const story = (text) => ({ ...GOOD, body: ['Romania plans to buy two systems from Airbus.', text] });
  assert.deepEqual(checkStory(story('Ellison said that "first trials with a NATO army to begin in 2027" remained the plan.'), [], { quotes: [full] }), []);
  assert.ok(checkStory(story('Ellison said that "first trials with a NATO army to start in 2027" remained the plan.'), [], { quotes: [full] }).some((p) => /not one of the supplied quotes/.test(p)));
  assert.ok(checkStory(story('He said "as planned" twice, and then left the room.'), [], { quotes: [full] }).length === 0);   // a very short phrase is not treated as a quotation
});

test('the brief lists the quotes the writer may use, officials first, with a limit on press quotes', () => {
  const brief = buildBrief(rec(), NOW);
  assert.match(brief, /Quotes you may use \(word for word/);
  assert.match(brief, /- "urgent need to adapt[^"]*" \(the Romanian Ministry of National Defence\)/);
  const mixed = rec({ sources: [
    { rank: 3, extracted_facts: { quotes: [{ text: 'a press phrase of four words', speaker: 'press' }] } },
    { rank: 1, extracted_facts: { quotes: [{ text: 'official statement number one is here', speaker: 'company' }, { text: 'official statement number two is here', speaker: 'company' }, { text: 'official statement number three is here', speaker: 'company' }] } },
  ] });
  const q = allowedQuotes(mixed);
  assert.equal(q.length, 2); assert.ok(q.every((x) => /official/.test(x.text)));
  assert.equal(allowedQuotes({ sources: [{ rank: 6, extracted_facts: { quotes: [{ text: 'a lead quote that must not appear', speaker: 'x' }] } }] }).length, 0);
  assert.ok(!/Quotes you may use/.test(buildBrief(rec({ sources: [{ rank: 3, extracted_facts: { quotes: [] } }] }), NOW)));
});

test('the writer prompt allows listed quotes only, shows the example register, and no longer bans quotes outright', () => {
  assert.match(SYSTEM_PROMPT, /only the ones the record lists under "Quotes you may use"/);
  assert.match(SYSTEM_PROMPT, /<example_article>[\s\S]*Romania plans to buy two[\s\S]*<\/example_article>/);
  assert.match(SYSTEM_PROMPT, /Never invent or tidy a quote/);
  assert.ok(!/No direct quotes\.\s*$/m.test(SYSTEM_PROMPT.split('Always give your answer')[0].split('- body:')[1] || ''));
});

test('extraction keeps only quotes found in the text it read', async () => {
  const item = { id: 'a', url: 'https://x/a', title_original: 't', outlet: 'Press', platform: null, rank: 3, published_at: '2026-12-08T00:00:00Z', snippet: TEXT, extraction_attempts: 0 };
  const saved = {};
  const store = { async startRun() { return 'r'; }, async finishRun() {}, async expireLeads() { return 0; }, async getMonthSpend() { return 0; }, async claimNew() { return [item]; }, async releaseClaim() {}, async recordFailure() {}, async saveExtraction(id, p) { saved[id] = p; } };
  const claude = { async callTool() { return { input: { is_event: true, event_type: 'deal', subtype: 'contract', relevance: 'prime_or_contractor', company: { name: 'Airbus Defence and Space', country: 'DE' }, headline_en: 'Romania to buy SAMOC', confidence: 0.9, quotes: [{ text: 'urgent need to adapt to evolving security conditions in the Black Sea region', speaker: 'the ministry' }, { text: 'This will be the biggest purchase in our history.', speaker: 'invented' }] }, usage: { input_tokens: 800, output_tokens: 200 }, model: 'claude-haiku-5-5' }; } };
  await runExtract({ store, claude, now: NOW });
  assert.deepEqual(saved.a.facts.quotes.map((q) => q.text), ['urgent need to adapt to evolving security conditions in the Black Sea region']);
});

function memory(events) {
  const log = { inserted: [] };
  return { log, async startRun() { return 'r'; }, async finishRun() {}, async getMonthSpend() { return 0; }, async getArticlesToSync() { return []; }, async getEventsNeedingArticles() { return [{ event_id: 'e1' }]; }, async getArticlesToUpdate() { return []; }, async loadEventForWriting() { return events; }, async slugExists() { return false; }, async insertArticle(r) { log.inserted.push(r); } };
}
const says = (story) => ({ calls: [], async callTool(a) { this.calls.push(a); return { input: story, usage: { input_tokens: 2000, output_tokens: 500 }, model: 'claude-sonnet-5-5' }; } });

test('the writer may use a supplied quote, and an invented one sends the draft back for repair', async () => {
  const OK = { ...GOOD, body: ['Romania plans to buy two systems from Airbus.', 'The ministry said the capability answers the "urgent need to adapt to evolving security conditions in the Black Sea region".'] };
  const INVENTED = { ...GOOD, body: ['Romania plans to buy two systems from Airbus.', 'The ministry said it "will transform air defence across the whole of eastern Europe".'] };
  const store1 = memory(rec());
  const c1 = says(OK);
  const r1 = await runWrite({ store: store1, claude: c1, now: NOW });
  assert.equal(r1.published.length, 1); assert.equal(c1.calls.length, 1);
  assert.match(c1.calls[0].user, /Quotes you may use/);

  const store2 = memory(rec());
  const replies = [INVENTED, OK];
  const c2 = { calls: [], async callTool(a) { this.calls.push(a); return { input: replies[Math.min(this.calls.length - 1, 1)], usage: { input_tokens: 1000, output_tokens: 300 }, model: 'claude-sonnet-5-5' }; } };
  const r2 = await runWrite({ store: store2, claude: c2, now: NOW });
  assert.equal(c2.calls.length, 2); assert.match(c2.calls[1].user, /not one of the supplied quotes/);
  assert.equal(r2.published.length, 1);
});
