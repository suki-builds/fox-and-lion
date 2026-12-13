import test from 'node:test';
import assert from 'node:assert/strict';
import { simpleParser } from 'mailparser';
import { toMessage } from '../../lib/tracker/imap.mjs';
import { senderAllowed, dkimPassesFor, extractLinks, bodyText, runInbox } from '../../lib/tracker/inbox.mjs';
import { runExtract } from '../../lib/tracker/extract.mjs';

const NOW = new Date('2026-12-13T12:00:00Z');

const RAW = [
  'Authentication-Results: mx.google.com; dkim=pass header.i=@e.linkedin.com header.s=s1 header.b=abc; spf=softfail smtp.mailfrom=me@gmail.com',
  'From: "Daily Defence" <newsletter@e.linkedin.com>',
  'To: tips@example.com',
  'Subject: Today in defence tech',
  'Message-ID: <abc123@linkedin.com>',
  'Date: Sat, 12 Dec 2026 06:30:00 +0000',
  'Content-Type: text/html; charset=utf-8',
  '',
  '<html><body><h1>Today</h1><p>Helsing raised <b>€600m</b> in a Series D round led by Lightspeed, the German defence AI company said on Friday. The round values the firm at a reported figure.</p><p>Also, Tekever signed a contract with Portugal.</p></body></html>',
].join('\r\n');

test('a raw email parses into the intake shape, including the DKIM result', async () => {
  const m = toMessage(await simpleParser(RAW), 7);
  assert.equal(m.uid, 7);
  assert.equal(m.from, 'newsletter@e.linkedin.com');
  assert.equal(m.messageId, '<abc123@linkedin.com>');
  assert.match(m.authResults, /dkim=pass/);
  assert.match(bodyText(m, 15000), /Helsing raised €600m in a Series D/);
  assert.ok(!bodyText(m, 15000).includes('<b>'));
});

test('sender rules: domains and addresses, and DKIM must come from the sender own domain', () => {
  assert.ok(senderAllowed('x@e.linkedin.com', ['linkedin.com']));
  assert.ok(!senderAllowed('x@notlinkedin.com', ['linkedin.com']));
  assert.ok(!senderAllowed('x@linkedin.com.evil.test', ['linkedin.com']));
  assert.ok(senderAllowed('me@gmail.com', ['me@gmail.com']));
  assert.ok(!senderAllowed('you@gmail.com', ['me@gmail.com']));
  assert.ok(dkimPassesFor('mx.google.com; dkim=pass header.i=@e.linkedin.com header.s=s1', 'newsletter@e.linkedin.com'));
  assert.ok(dkimPassesFor('mx; dkim=pass header.d=linkedin.com', 'a@e.linkedin.com'));
  assert.ok(!dkimPassesFor('mx; dkim=pass header.d=evil.test', 'a@linkedin.com'));      // forged From
  assert.ok(!dkimPassesFor('mx; dkim=fail header.d=linkedin.com', 'a@linkedin.com'));
  assert.ok(!dkimPassesFor('', 'a@linkedin.com'));
});

test('links: tracking stripped, social and Google News skipped, capped', () => {
  const links = extractLinks('See https://example.com/a?utm_source=x. Also https://x.com/p/1 and https://www.linkedin.com/posts/z, https://news.google.com/rss/articles/q, https://b.example.org/c, https://d.example.net/e https://f.example.net/g', 3);
  assert.deepEqual(links, ['https://example.com/a', 'https://b.example.org/c', 'https://d.example.net/e']);
});

function fakes({ messages, pages = {} }) {
  const stored = [];
  const mailbox = { seen: [], closed: false, async fetchUnseen() { return messages; }, async markSeen(u) { this.seen.push(...u); }, async close() { this.closed = true; } };
  const store = { stored, async startRun() { return 'r'; }, async finishRun() {}, async insertSources(rows) { stored.push(...rows); return rows.length; } };
  const fetchImpl = async (url) => (pages[url] ? new Response(pages[url], { headers: { 'content-type': 'text/html' } }) : new Response('no', { status: 404 }));
  return { mailbox, store, fetchImpl };
}
const msg = (over = {}) => ({ uid: 1, messageId: '<m1>', from: 'newsletter@e.linkedin.com', subject: 'Daily', date: '2026-12-12T06:30:00Z', text: 'Helsing raised €600m in a Series D round led by Lightspeed. '.repeat(3), html: '', authResults: 'mx; dkim=pass header.d=linkedin.com', ...over });

test('a newsletter issue becomes one lead row without its subject, and the mail is marked read', async () => {
  const f = fakes({ messages: [msg()] });
  const s = await runInbox({ ...f, now: NOW });
  assert.equal(s.newsletters, 1);
  const row = f.store.stored[0];
  assert.equal(row.platform, 'newsletter'); assert.equal(row.rank, 6); assert.equal(row.status, 'new');
  assert.ok(row.url.startsWith('mail:'));
  assert.ok(!JSON.stringify(row).includes('Daily'));          // the subject is not stored
  assert.match(row.snippet, /Helsing raised/);
  assert.deepEqual(f.mailbox.seen, [1]); assert.equal(f.mailbox.closed, true);
  const again = await runInbox({ ...fakes({ messages: [msg()] }), now: NOW });
  assert.equal(again.rowsStored, 1);                          // same id both times, so the database ignores the repeat
  assert.equal(f.store.stored[0].url, (await (async () => { const g = fakes({ messages: [msg()] }); await runInbox({ ...g, now: NOW }); return g.store.stored[0]; })()).url);
});

test('mail from strangers or with a forged sender is ignored, and still marked read', async () => {
  const f = fakes({ messages: [msg({ uid: 1, from: 'spam@random.test' }), msg({ uid: 2, authResults: 'mx; dkim=pass header.d=evil.test' }), msg({ uid: 3, authResults: '' })] });
  const s = await runInbox({ ...f, now: NOW });
  assert.equal(s.ignored, 3); assert.equal(f.store.stored.length, 0);
  assert.deepEqual(s.ignoredSenders.sort(), ['e.linkedin.com', 'random.test']);
  assert.deepEqual(f.mailbox.seen, [1, 2, 3]);
});

const PAGE = '<html><head><title>Tekever raises EUR 200m</title></head><body><p>' + 'Tekever, the Portuguese drone maker, has raised EUR 200 million in a Series B round led by Atomico. '.repeat(3) + '</p></body></html>';

test('a tip from an allowed sender: the body is a lead, a readable link is a source of its own, an X link is not fetched', async () => {
  const f = fakes({
    messages: [msg({ from: 'me@gmail.com', authResults: 'mx; dkim=pass header.d=gmail.com', text: 'Look at this https://ex.com/tekever and https://x.com/someone/status/1 Tekever funding round', subject: '' })],
    pages: { 'https://ex.com/tekever': PAGE },
  });
  const s = await runInbox({ ...f, now: NOW, options: { tipSenders: ['me@gmail.com'] } });
  assert.equal(s.tips, 1); assert.equal(s.linkedPages, 1);
  const lead = f.store.stored.find((r) => r.platform === 'tip');
  const page = f.store.stored.find((r) => r.url === 'https://ex.com/tekever');
  assert.equal(lead.rank, 6); assert.ok(lead.lead_expires_at);
  assert.equal(page.rank, 4); assert.equal(page.title_original, 'Tekever raises EUR 200m'); assert.equal(page.outlet, 'ex.com');
  assert.ok(!f.store.stored.some((r) => r.url.includes('//x.com')));
});

test('a tip sender who is not on the list is ignored', async () => {
  const f = fakes({ messages: [msg({ from: 'me@gmail.com', authResults: 'mx; dkim=pass header.d=gmail.com' })] });
  const s = await runInbox({ ...f, now: NOW });
  assert.equal(s.ignored, 1);
});

test('extraction splits a newsletter issue into leads and clears its text', async () => {
  const GOOD = (name) => ({ event_type: 'funding', subtype: 'series_a', relevance: 'core_defence_tech', company: { name, country: 'DE' }, amount: 5e6, currency: 'EUR', headline_en: `${name} raises EUR 5m`, confidence: 0.5 });
  const saved = {}; const inserted = [];
  const store = {
    async startRun() { return 'r'; }, async finishRun() {}, async expireLeads() { return 0; }, async getMonthSpend() { return 0; },
    async claimNew() { return [{ id: 'n1', url: 'mail:abc', title_original: 'Newsletter issue', outlet: 'newsletter', platform: 'newsletter', rank: 6, published_at: '2026-12-12T06:30:00Z', snippet: 'issue text', extraction_attempts: 0 }]; },
    async releaseClaim() {}, async recordFailure() {}, async saveExtraction(id, p) { saved[id] = p; }, async insertSources(rows) { inserted.push(...rows); return rows.length; },
  };
  const claude = { calls: [], async callTool(a) { this.calls.push(a); return { input: { items: [GOOD('Helsing'), GOOD('Tekever'), { ...GOOD('Big Prime'), relevance: 'out_of_scope' }, { nonsense: 1 }] }, usage: { input_tokens: 3000, output_tokens: 500 }, model: 'claude-haiku-5-5' }; } };
  const s = await runExtract({ store, claude, now: NOW });
  assert.equal(claude.calls.length, 1); assert.equal(claude.calls[0].tool.name, 'record_items');
  assert.equal(inserted.length, 2);                                  // out of scope and malformed entries dropped
  assert.deepEqual(inserted.map((r) => r.url), ['mail:abc#1', 'mail:abc#2']);
  assert.ok(inserted.every((r) => r.status === 'pending_confirmation' && r.rank === 6 && r.platform === 'newsletter' && r.lead_expires_at && r.snippet === null));
  assert.equal(saved.n1.status, 'dropped');                          // the issue itself is finished, its text cleared by saveExtraction
  assert.equal(s.leadsWaiting, 2);
});
