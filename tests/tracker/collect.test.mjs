import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseUrl } from '../../lib/tracker/url.mjs';
import { parseFeed } from '../../lib/tracker/feed.mjs';
import { classifyItem } from '../../lib/tracker/filter.mjs';
import { runCollect } from '../../lib/tracker/collect.mjs';
import { socialSource } from '../../lib/tracker/sources.mjs';

const NOW = new Date('2026-12-13T12:00:00Z');

test('normaliseUrl strips tracking, fragments, www and trailing slash', () => {
  assert.equal(normaliseUrl('http://www.Example.com/a/b/?utm_source=x&id=7#top'), 'https://example.com/a/b?id=7');
  assert.equal(normaliseUrl('https://example.com/'), 'https://example.com/');
  assert.equal(normaliseUrl('javascript:alert(1)'), null);
  assert.equal(normaliseUrl('not a url'), null);
});

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel>
<item><title>Helsing raises &#8364;600m in Series D</title><link>https://ex.com/1?utm_medium=a</link>
<description>&lt;p&gt;The Munich &lt;b&gt;defence&lt;/b&gt; AI firm&lt;/p&gt;</description><pubDate>Fri, 12 Dec 2026 09:00:00 GMT</pubDate></item>
<item><title>Weather update</title><link>https://ex.com/2</link><description>Rain</description><pubDate>Fri, 12 Dec 2026 10:00:00 GMT</pubDate></item>
<item><title>Old contract news</title><link>https://ex.com/old</link><description>defence contract</description><pubDate>Mon, 01 Jan 2024 10:00:00 GMT</pubDate></item>
</channel></rss>`;
const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html">MoD awards drone contract</title>
<link rel="alternate" href="https://ex.com/atom1"/><link rel="self" href="https://ex.com/self"/><summary>defence order</summary><updated>2026-12-12T08:00:00Z</updated></entry></feed>`;

test('parseFeed reads RSS and Atom, strips HTML, decodes entities', () => {
  const rss = parseFeed(RSS);
  assert.equal(rss.length, 3);
  assert.equal(rss[0].title, 'Helsing raises €600m in Series D');
  assert.equal(rss[0].snippet, 'The Munich defence AI firm');
  const atom = parseFeed(ATOM);
  assert.equal(atom[0].url, 'https://ex.com/atom1');
  assert.equal(atom[0].publishedAt, '2026-12-12T08:00:00.000Z');
  assert.deepEqual(parseFeed('<html>not a feed</html>'), []);
});

test('feed items keep the fullest text the feed offers (up to 6000 characters), while the filter judges only the opening', () => {
  const long = 'x'.repeat(5000);
  const xml = `<rss><channel><item><title>Defence startup raises seed round</title><link>https://ex.com/f</link><description>Short teaser</description><content:encoded><![CDATA[<p>${long}</p>]]></content:encoded></item></channel></rss>`;
  const [item] = parseFeed(xml);
  assert.equal(item.snippet.length, 5000);
  const capped = parseFeed(xml.replace(long, 'y'.repeat(9000)))[0];
  assert.equal(capped.snippet.length, 6000);
});

test('free filter: English, Korean, Japanese, Chinese, German', () => {
  const pass = (title, opts) => classifyItem({ title, snippet: '' }, opts).pass;
  assert.ok(pass('Defence startup raises $20m seed round'));
  assert.ok(pass('Drone maker wins MoD contract'));
  assert.ok(pass('방산 스타트업 100억 투자 유치'));
  assert.ok(pass('防衛スタートアップが資金調達'));
  assert.ok(pass('国防无人机企业完成融资'));
  assert.ok(pass('Rüstungsfirma erhält Auftrag der Bundeswehr'));
  assert.ok(!pass('Fintech raises $50m Series B'), 'funding but no defence term');
  assert.ok(pass('Fintech raises $50m Series B', { defenceOnly: true }), 'defence-only source skips the defence term');
  assert.ok(!pass('Army general gives speech'), 'defence but no funding or deal term');
  assert.ok(!pass('Modern art exhibition awardsish'), 'no substring matches');
});

test('socialSource builds feed URLs and rejects odd handles', () => {
  assert.equal(socialSource({ platform: 'bluesky', handle: 'a.bsky.social' }).url, 'https://bsky.app/profile/a.bsky.social/rss');
  assert.equal(socialSource({ platform: 'mastodon', handle: 'user@mas.to' }).url, 'https://mas.to/@user.rss');
  assert.equal(socialSource({ platform: 'bluesky', handle: 'x/../y' }), null);
  assert.equal(socialSource({ platform: 'x', handle: 'seb' }), null);
});

function fakeStore({ states = {}, accounts = [] } = {}) {
  const rows = new Map();
  const saved = {};
  const runs = [];
  return {
    rows, saved, runs,
    async startRun() { runs.push({}); return runs.length - 1; },
    async finishRun(id, patch) { runs[id] = patch; },
    async getTrackedAccounts() { return accounts; },
    async getSourceStates() { return states; },
    async insertSources(list) { let n = 0; for (const r of list) if (!rows.has(r.url)) { rows.set(r.url, r); n += 1; } return n; },
    async saveSourceState(key, patch) { saved[key] = patch; },
  };
}

const feedFetch = (map) => async (url) => {
  const body = map[url];
  if (body === undefined) throw new Error('network down');
  if (typeof body === 'number') return { ok: false, status: body, text: async () => '' };
  return { ok: true, status: 200, text: async () => body };
};

test('runCollect stores passing items, drops the rest without a snippet, survives a failing source', async () => {
  const store = fakeStore();
  const sources = [
    { key: 'a', name: 'A', url: 'https://a/feed', rank: 3, defenceOnly: true },
    { key: 'b', name: 'B', url: 'https://b/feed', rank: 6, platform: 'bluesky', defenceOnly: false },
    { key: 'c', name: 'C', url: 'https://c/feed', rank: 3, defenceOnly: true },
  ];
  const summary = await runCollect({
    store, sources, now: NOW,
    fetchImpl: feedFetch({ 'https://a/feed': RSS, 'https://b/feed': ATOM, 'https://c/feed': 503 }),
  });
  assert.equal(summary.sourcesPolled, 3);
  assert.equal(summary.sourcesFailed, 1);
  const helsing = store.rows.get('https://ex.com/1');
  assert.equal(helsing.status, 'new');
  assert.equal(helsing.snippet, 'The Munich defence AI firm');
  assert.equal(helsing.lead_expires_at, null);
  const weather = store.rows.get('https://ex.com/2');
  assert.equal(weather.status, 'dropped');
  assert.equal(weather.snippet, null);
  assert.ok(!store.rows.has('https://ex.com/old'), 'items older than 10 days are ignored');
  const lead = store.rows.get('https://ex.com/atom1');
  assert.equal(lead.rank, 6);
  assert.equal(lead.platform, 'bluesky');
  assert.equal(lead.lead_expires_at, '2026-12-16T12:00:00.000Z');
  assert.equal(store.saved.c.ok, false);
  assert.match(store.saved.c.error, /HTTP 503/);
  assert.equal(store.runs[0].status, 'ok');

  // A second run over the same feeds stores nothing new.
  const again = await runCollect({ store, sources, now: NOW, fetchImpl: feedFetch({ 'https://a/feed': RSS, 'https://b/feed': ATOM, 'https://c/feed': 503 }) });
  assert.equal(again.itemsStored, 0);
});

test('runCollect polls the stalest sources first and respects maxSources', async () => {
  const store = fakeStore({
    states: { a: { last_polled_at: '2026-12-13T11:00:00Z' }, b: { last_polled_at: '2026-12-12T00:00:00Z' } },
  });
  const sources = ['a', 'b', 'c'].map((key) => ({ key, name: key, url: `https://${key}/feed`, rank: 3, defenceOnly: true }));
  const polled = [];
  await runCollect({
    store, sources, now: NOW, options: { maxSources: 2, concurrency: 1 },
    fetchImpl: async (url) => { polled.push(url); return { ok: true, status: 200, text: async () => RSS }; },
  });
  assert.deepEqual(polled, ['https://c/feed', 'https://b/feed'], 'never-polled first, then oldest');
});

test('runCollect marks the run failed when every source fails', async () => {
  const store = fakeStore();
  await runCollect({ store, now: NOW, sources: [{ key: 'x', name: 'X', url: 'https://x/feed', rank: 3, defenceOnly: true }], fetchImpl: feedFetch({}) });
  assert.equal(store.runs[0].status, 'failed');
});
