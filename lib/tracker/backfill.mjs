import { parseFeed } from './feed.mjs';
import { buildRows } from './collect.mjs';
import { SOURCES } from './sources.mjs';
import { GOV_DEFAULTS, pollContractsFinder, pollTed } from './gov.mjs';

// The one-off backfill: reads history from the sources that offer it, from a
// start date up to now. Work is split into small units (a window of days, or a
// page of a feed) and each call does as many as fit in its time budget, so the
// scheduler simply calls it every couple of minutes until nothing is left.
// Progress is kept per job in tracker_source_state ("backfill:<key>").
//
//   Contracts Finder and TED   windows of 3 days (their APIs take date ranges)
//   Google News searches       windows of 2 days (the after:/before: operators)
//   other RSS feeds            ?paged=N, until older than the start, or until the
//                              site shows it ignores paging (then it is finished)
//
// Backfilled rows go through the same free filter, extraction and matching as
// live ones, flagged backfill = true. Nothing here uses API tokens.

const DAY = 86_400_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; FoxAndLionTracker/0.1; +https://foxandlion.pub/methodology)';

export const BACKFILL_DEFAULTS = {
  start: '2026-10-01',
  budgetMs: 40_000,
  fetchTimeoutMs: 8_000,
  govWindowDays: 3,
  newsWindowDays: 2,
  maxPages: 60,          // a feed is never read deeper than this
  maxFailures: 3,        // a job that fails this many times in a row is given up on
};

const isoDay = (d) => d.toISOString().slice(0, 10);
const addDays = (iso, n) => isoDay(new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * DAY));
const isGoogleNews = (s) => /news\.google\.com/.test(s.url || '');

export function planJobs(sources = SOURCES) {
  const jobs = [
    { key: 'backfill:contracts-finder', kind: 'cf', source: { key: 'contracts-finder', name: 'UK Contracts Finder', rank: 2 } },
    { key: 'backfill:ted-defence', kind: 'ted', source: { key: 'ted-defence', name: 'EU TED (defence buyers)', rank: 2 } },
  ];
  for (const source of sources) {
    if (source.kind) continue;
    jobs.push({ key: `backfill:${source.key}`, kind: isGoogleNews(source) ? 'news' : 'paged', source });
  }
  return jobs;
}

// ---- one unit of work per job kind. Each returns { rows, next } where next is the new cursor ('done' when finished).

async function fetchText(url, config, fetchImpl) {
  const response = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/rss+xml, application/xml, text/xml, */*' }, redirect: 'follow', signal: AbortSignal.timeout(config.fetchTimeoutMs), cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

function toRows(source, items, now, config) {
  const { rows } = buildRows(source, items, { now, maxAgeDays: 4000, leadWaitDays: 3 });
  const start = new Date(`${config.start}T00:00:00Z`).getTime();
  return rows.filter((r) => !r.published_at || new Date(r.published_at).getTime() >= start).map((r) => ({ ...r, backfill: true }));
}

async function govUnit(job, cursor, ctx) {
  const { config, now, fetchImpl } = ctx;
  const from = cursor || config.start;
  const to = addDays(from, config.govWindowDays);
  const poll = job.kind === 'ted' ? pollTed : pollContractsFinder;
  const result = await poll({
    since: new Date(`${from}T00:00:00Z`), until: new Date(`${to}T00:00:00Z`), now, fetchImpl,
    config: { ...GOV_DEFAULTS, maxPages: 15, fetchTimeoutMs: config.fetchTimeoutMs },
  });
  const rows = result.rows.map((r) => ({ ...r, backfill: true }));
  return { rows, next: to > isoDay(now) ? 'done' : to };
}

async function newsUnit(job, cursor, ctx) {
  const { config, now, fetchImpl } = ctx;
  const from = cursor || config.start;
  const to = addDays(from, config.newsWindowDays);
  const url = new URL(job.source.url);
  url.searchParams.set('q', `${url.searchParams.get('q')} after:${from} before:${to}`);
  const items = parseFeed(await fetchText(url.toString(), config, fetchImpl));
  return { rows: toRows(job.source, items, now, config), next: to > isoDay(now) ? 'done' : to };
}

// Page cursor format: "<next page>|<first url of the previous page>"
async function pagedUnit(job, cursor, ctx) {
  const { config, now, fetchImpl } = ctx;
  const [pageText, previousFirst] = (cursor || '1|').split('|');
  const page = Number(pageText) || 1;
  const url = new URL(job.source.url);
  if (page > 1) url.searchParams.set('paged', String(page));
  const items = parseFeed(await fetchText(url.toString(), config, fetchImpl));
  if (items.length === 0) return { rows: [], next: 'done' };
  // The same first item as the page before: the site ignores paging.
  if (page > 1 && items[0].url === previousFirst) return { rows: [], next: 'done' };
  const rows = toRows(job.source, items, now, config);
  const start = new Date(`${config.start}T00:00:00Z`).getTime();
  const dates = items.map((i) => (i.publishedAt ? new Date(i.publishedAt).getTime() : null)).filter(Boolean);
  const reachedStart = dates.length > 0 && Math.min(...dates) < start;
  // Page 1 is the same as the live feed; a feed with no dates stops after a few pages.
  const finished = reachedStart || page >= config.maxPages || (dates.length === 0 && page >= 3);
  return { rows, next: finished ? 'done' : `${page + 1}|${items[0].url}` };
}

const UNITS = { cf: govUnit, ted: govUnit, news: newsUnit, paged: pagedUnit };

// store: lib/tracker/store.mjs (a fake one is used in the tests).
export async function runBackfill({ store, fetchImpl = fetch, now = new Date(), sources = SOURCES, options = {} }) {
  const config = { ...BACKFILL_DEFAULTS, ...options };
  const started = Date.now();
  const jobs = planJobs(sources);
  const states = await store.getSourceStates();
  const state = (job) => states[job.key] || {};
  const finished = (job) => state(job).cursor === 'done' || (state(job).consecutive_failures || 0) >= config.maxFailures;

  const summary = { unitsDone: 0, rowsStored: 0, failed: 0, rateLimited: 0, jobsDone: 0, jobsTotal: jobs.length, allDone: false, failures: [] };
  const paused = new Set(); // jobs told to slow down (HTTP 429): left alone for the rest of this call
  const ctx = { config, now, fetchImpl };

  // Round robin: one unit per unfinished job per pass, until the time budget is used.
  let progressed = true;
  while (progressed && Date.now() - started < config.budgetMs) {
    progressed = false;
    for (const job of jobs) {
      if (finished(job) || paused.has(job.key)) continue;
      if (Date.now() - started >= config.budgetMs) break;
      try {
        const { rows, next } = await UNITS[job.kind](job, state(job).cursor || null, ctx);
        if (rows.length) summary.rowsStored += await store.insertSources(rows);
        await store.saveSourceState(job.key, { ok: true, items: rows.length, cursor: next, now });
        states[job.key] = { ...state(job), cursor: next, consecutive_failures: 0 };
        summary.unitsDone += 1;
        progressed = true;
      } catch (error) {
        const message = String(error?.message || error).slice(0, 200);
        // Too many requests is not a failure of the source: wait for the next call, nothing is counted against it.
        if (/HTTP 429/.test(message)) { paused.add(job.key); summary.rateLimited += 1; progressed = true; continue; }
        await store.saveSourceState(job.key, { ok: false, error: message, now }).catch(() => {});
        states[job.key] = { ...state(job), consecutive_failures: (state(job).consecutive_failures || 0) + 1 };
        summary.failed += 1;
        summary.failures.push(`${job.key}: ${message}`);
        progressed = true;
      }
    }
  }
  summary.jobsDone = jobs.filter(finished).length;
  summary.allDone = summary.jobsDone === jobs.length;
  summary.failures = summary.failures.slice(0, 8);
  return summary;
}
