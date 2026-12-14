import test from 'node:test';
import assert from 'node:assert/strict';
import { planJobs, runBackfill } from '../../lib/tracker/backfill.mjs';

const NOW = new Date('2026-10-12T12:00:00Z');   // a short backfill window for the tests: 1 Oct to 12 Oct

const SOURCES = [
  { key: 'gnews-funding', name: 'Google News', rank: 5, defenceOnly: false, url: 'https://news.google.com/rss/search?q=defence+startup+raises&hl=en-GB&gl=GB&ceid=GB:en' },
  { key: 'trade', name: 'Trade', rank: 3, defenceOnly: true, url: 'https://trade.test/feed/' },
  { key: 'static', name: 'Static', rank: 3, defenceOnly: true, url: 'https://static.test/feed/' },
  { key: 'contracts-finder', name: 'CF', rank: 2, kind: 'contracts-finder' },
];

const item = (n, date, title = `Helsing raises funding round ${n}`) => `<item><title>${title}</title><link>https://ex.test/${n}</link><description>defence startup</description><pubDate>${new Date(date).toUTCString()}</pubDate></item>`;
const feed = (...items) => `<?xml version="1.0"?><rss version="2.0"><channel>${items.join('')}</channel></rss>`;

function memory() {
  const state = {}, rows = [];
  return {
    rows, state,
    async getSourceStates() { return JSON.parse(JSON.stringify(state)); },
    async saveSourceState(key, s) { const prev = state[key] || { consecutive_failures: 0 }; state[key] = { ...prev, ...(s.cursor !== undefined ? { cursor: s.cursor } : {}), consecutive_failures: s.ok ? 0 : (prev.consecutive_failures || 0) + 1 }; },
    async insertSources(r) { const fresh = r.filter((x) => !rows.some((y) => y.url === x.url)); rows.push(...fresh); return fresh.length; },
  };
}

test('jobs: two government APIs, one per other feed, Google News told apart from paged feeds', () => {
  const jobs = planJobs(SOURCES);
  assert.deepEqual(jobs.map((j) => `${j.key}:${j.kind}`), ['backfill:contracts-finder:cf', 'backfill:ted-defence:ted', 'backfill:gnews-funding:news', 'backfill:trade:paged', 'backfill:static:paged']);
});

test('backfill reads windows and pages, flags rows as backfill, ignores items before the start, and finishes', async () => {
  const requested = [];
  const fetchImpl = async (url) => {
    const u = String(url);
    requested.push(u);
    if (u.includes('contractsfinder')) return new Response(JSON.stringify({ releases: [] }));
    if (u.includes('ted.europa.eu')) return new Response(JSON.stringify({ notices: [] }));
    if (u.includes('news.google.com')) return new Response(feed(item(`g${requested.length}`, '2026-10-05T10:00:00Z')));
    if (u.startsWith('https://trade.test')) {
      const page = Number(new URL(u).searchParams.get('paged') || 1);
      if (page === 1) return new Response(feed(item('t1', '2026-10-11T10:00:00Z'), item('t2', '2026-10-09T10:00:00Z')));
      if (page === 2) return new Response(feed(item('t3', '2026-10-03T10:00:00Z'), item('t4', '2026-09-20T10:00:00Z')));   // reaches before the start: stop
      return new Response('unexpected', { status: 500 });
    }
    return new Response(feed(item('s1', '2026-10-11T10:00:00Z')));    // a feed that ignores paging: every page is the same
  };
  const store = memory();
  const out = await runBackfill({ store, fetchImpl, now: NOW, sources: SOURCES, options: { start: '2026-10-01', budgetMs: 30_000 } });
  assert.equal(out.allDone, true);
  assert.ok(store.rows.length > 0 && store.rows.every((r) => r.backfill === true));
  assert.ok(!store.rows.some((r) => r.url === 'https://ex.test/t4'));            // older than the start
  assert.ok(store.rows.some((r) => r.url === 'https://ex.test/t3'));
  assert.equal(store.rows.filter((r) => r.url === 'https://ex.test/s1').length, 1); // the page that repeats is not stored twice
  const gn = requested.filter((u) => u.includes('news.google.com'));
  assert.equal(gn.length, 6);                                                    // 1 Oct to 12 Oct in 2-day windows
  assert.match(decodeURIComponent(gn[0].replace(/\+/g, ' ')), /defence startup raises after:2026-10-01 before:2026-10-03/);
  assert.match(decodeURIComponent(gn[5].replace(/\+/g, ' ')), /after:2026-10-11 before:2026-10-13/);
  assert.equal(store.state['backfill:trade'].cursor, 'done');
  assert.equal(store.state['backfill:static'].cursor, 'done');
  const cfWindows = requested.filter((u) => u.includes('contractsfinder'));
  assert.match(cfWindows[0], /publishedFrom=2026-10-01&publishedTo=2026-10-04/);  // 3-day windows
  // a second call has nothing left to do
  const again = await runBackfill({ store, fetchImpl: async () => { throw new Error('should not fetch'); }, now: NOW, sources: SOURCES, options: { start: '2026-10-01' } });
  assert.equal(again.allDone, true); assert.equal(again.unitsDone, 0);
});

test('a time budget stops a call part-way, and the next call carries on from the cursors', async () => {
  const fetchImpl = async (url) => (String(url).includes('news.google.com') ? new Response(feed(item('x', '2026-10-05T10:00:00Z'))) : new Response(JSON.stringify({ releases: [], notices: [] })));
  const store = memory();
  const only = [SOURCES[0]];
  const first = await runBackfill({ store, fetchImpl, now: NOW, sources: only, options: { start: '2026-10-01', budgetMs: 0 } });
  assert.equal(first.unitsDone, 0); assert.equal(first.allDone, false);
  const full = await runBackfill({ store, fetchImpl, now: NOW, sources: only, options: { start: '2026-10-01', budgetMs: 30_000 } });
  assert.equal(full.allDone, true);
});

test('a source that keeps failing is given up on after three tries and does not block completion', async () => {
  const store = memory();
  const fetchImpl = async (url) => {
    if (String(url).includes('trade.test')) return new Response('blocked', { status: 403 });
    if (String(url).includes('contractsfinder')) return new Response(JSON.stringify({ releases: [] }));
    if (String(url).includes('ted.europa.eu')) return new Response(JSON.stringify({ notices: [] }));
    return new Response(feed(item('s1', '2026-10-11T10:00:00Z')));
  };
  const out = await runBackfill({ store, fetchImpl, now: NOW, sources: [SOURCES[1], SOURCES[2]], options: { start: '2026-10-01', budgetMs: 30_000 } });
  assert.equal(out.allDone, true);
  assert.ok(out.failed >= 3); assert.match(out.failures[0], /backfill:trade: HTTP 403/);
});

test('HTTP 429 pauses a job for the rest of the call and is never counted as a failure', async () => {
  const store = memory();
  let limited = true;
  const fetchImpl = async (url) => {
    if (String(url).includes('contractsfinder')) return limited ? new Response('slow down', { status: 429 }) : new Response(JSON.stringify({ releases: [] }));
    return new Response(JSON.stringify({ notices: [] }));
  };
  const cf = [SOURCES[3]];
  const first = await runBackfill({ store, fetchImpl, now: NOW, sources: cf, options: { start: '2026-10-01', budgetMs: 30_000 } });
  assert.ok(first.rateLimited >= 1); assert.equal(first.failed, 0);
  assert.equal(store.state['backfill:contracts-finder']?.consecutive_failures || 0, 0);
  limited = false;
  const second = await runBackfill({ store, fetchImpl, now: NOW, sources: cf, options: { start: '2026-10-01', budgetMs: 30_000 } });
  assert.equal(second.allDone, true);
});
