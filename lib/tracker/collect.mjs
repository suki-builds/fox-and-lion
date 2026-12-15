import { parseFeed } from './feed.mjs';
import { classifyItem } from './filter.mjs';
import { SOURCES, socialSource } from './sources.mjs';
import { normaliseUrl } from './url.mjs';
import { pollContractsFinder, pollTed, sinceFor } from './gov.mjs';

// Stage 1 of the tracker pipeline: read the sources, drop duplicates and
// anything the free filter rejects, and store the rest for extraction.
// No API tokens are used anywhere in this file.
//
// One call handles only the stalest few sources, so it fits a serverless
// time limit; the scheduler simply calls it every few hours and every
// source comes round in turn.

export const DEFAULTS = {
  maxSources: 8,          // sources polled per call
  concurrency: 4,
  budgetMs: 40_000,       // stop starting new sources after this
  fetchTimeoutMs: 8_000,
  maxBytes: 2_000_000,    // ignore anything past this much of a feed
  maxAgeDays: 10,         // older items are ignored, not stored
  leadWaitDays: 3,        // how long a lead waits for a ranked source to confirm it
};

const USER_AGENT = 'Mozilla/5.0 (compatible; FoxAndLionTracker/0.1; +https://foxandlion.pub/methodology)';

async function fetchFeed(source, { fetchImpl, fetchTimeoutMs, maxBytes }) {
  const response = await fetchImpl(source.url, {
    headers: { 'user-agent': USER_AGENT, accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(fetchTimeoutMs),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.text();
  return body.length > maxBytes ? body.slice(0, maxBytes) : body;
}

// Turns one source's feed into rows for tracker_sources. Items that fail the
// free filter are kept as 'dropped' (URL and headline only, no snippet) so
// they are never looked at twice.
export function buildRows(source, items, { now, maxAgeDays, leadWaitDays }) {
  const cutoff = now.getTime() - maxAgeDays * 86_400_000;
  const seen = new Set();
  const rows = [];
  let tooOld = 0;
  for (const item of items) {
    const url = normaliseUrl(item.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    if (item.publishedAt && new Date(item.publishedAt).getTime() < cutoff) {
      tooOld += 1;
      continue;
    }
    const verdict = classifyItem({ ...item, snippet: (item.snippet || '').slice(0, 600) }, { defenceOnly: source.defenceOnly });
    const isLead = source.rank === 6;
    rows.push({
      url,
      title_original: item.title,
      title_en: null,
      outlet: item.outlet || source.name,
      platform: source.platform || null,
      rank: source.rank,
      published_at: item.publishedAt,
      fetched_at: now.toISOString(),
      status: verdict.pass ? 'new' : 'dropped',
      snippet: verdict.pass ? item.snippet || null : null,
      lead_expires_at: verdict.pass && isLead ? new Date(now.getTime() + leadWaitDays * 86_400_000).toISOString() : null,
    });
  }
  return { rows, tooOld };
}

// Government notice APIs: structured rows, no feed to parse and no keyword filter.
async function pollGovSource(source, ctx) {
  try {
    const previous = ctx.states[source.key]?.cursor || null;
    const poll = source.kind === 'ted' ? pollTed : pollContractsFinder;
    const { rows, newest } = await poll({ since: sinceFor(previous, ctx.now), now: ctx.now, fetchImpl: ctx.fetchImpl });
    const inserted = await ctx.store.insertSources(rows);
    // Both APIs give the newest first, so the cursor moves to the newest item seen.
    const cursor = newest && (!previous || newest > previous) ? newest : previous;
    await ctx.store.saveSourceState(source.key, { ok: true, items: rows.length, cursor, now: ctx.now });
    return { key: source.key, ok: true, seen: rows.length, tooOld: 0, passed: rows.length, inserted };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 300);
    await ctx.store.saveSourceState(source.key, { ok: false, error: message, now: ctx.now }).catch(() => {});
    return { key: source.key, ok: false, error: message };
  }
}

async function pollSource(source, ctx) {
  if (source.kind) return pollGovSource(source, ctx);
  try {
    const xml = await fetchFeed(source, ctx);
    const items = parseFeed(xml);
    if (items.length === 0) throw new Error('no items found in feed');
    const { rows, tooOld } = buildRows(source, items, ctx);
    const inserted = await ctx.store.insertSources(rows);
    const passed = rows.filter((r) => r.status === 'new').length;
    await ctx.store.saveSourceState(source.key, { ok: true, items: items.length, now: ctx.now });
    return { key: source.key, ok: true, seen: items.length, tooOld, passed, inserted };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 300);
    await ctx.store.saveSourceState(source.key, { ok: false, error: message, now: ctx.now }).catch(() => {});
    return { key: source.key, ok: false, error: message };
  }
}

// store: see lib/tracker/store.mjs (a fake one is used in the tests).
export async function runCollect({ store, fetchImpl = fetch, now = new Date(), sources = SOURCES, options = {} } = {}) {
  const config = { ...DEFAULTS, ...options };
  const started = Date.now();
  const runId = await store.startRun(now);

  const accounts = await store.getTrackedAccounts().catch(() => []);
  const all = [...sources, ...accounts.map(socialSource).filter(Boolean)];

  // Stalest first; a source never polled counts as the stalest of all.
  const states = await store.getSourceStates();
  const polledAt = (key) => (states[key]?.last_polled_at ? new Date(states[key].last_polled_at).getTime() : 0);
  const due = [...all].sort((a, b) => polledAt(a.key) - polledAt(b.key)).slice(0, config.maxSources);

  const ctx = { ...config, store, fetchImpl, now, states };
  const results = [];
  for (let i = 0; i < due.length; i += config.concurrency) {
    if (Date.now() - started > config.budgetMs) break;
    const batch = due.slice(i, i + config.concurrency);
    results.push(...(await Promise.all(batch.map((source) => pollSource(source, ctx)))));
  }

  const failed = results.filter((r) => !r.ok);
  const summary = {
    sourcesPolled: results.length,
    sourcesFailed: failed.length,
    itemsSeen: results.reduce((n, r) => n + (r.seen || 0), 0),
    itemsStored: results.reduce((n, r) => n + (r.inserted || 0), 0),
    itemsPassedFilter: results.reduce((n, r) => n + (r.passed || 0), 0),
    failures: failed.map((r) => ({ source: r.key, error: r.error })),
  };
  await store.finishRun(runId, {
    status: failed.length === results.length && results.length > 0 ? 'failed' : 'ok',
    items_seen: summary.itemsSeen,
    items_extracted: 0,
    error: failed.length ? failed.map((f) => `${f.key}: ${f.error}`).join('; ').slice(0, 1000) : null,
  });
  return summary;
}
