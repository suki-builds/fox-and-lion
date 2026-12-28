import { Tally } from './costs.mjs';
import { mergeStructured } from './gov.mjs';
import { verifyQuotes } from './quotes.mjs';
import { stripHtml } from './feed.mjs';
import {
  SYSTEM_PROMPT, EXTRACT_TOOL, MULTI_SYSTEM_PROMPT, MULTI_TOOL, buildUserMessage,
  FUNDING_SUBTYPES, DEAL_SUBTYPES, PARTY_ROLES, RELEVANCE,
} from './extract-prompt.mjs';

// Stage 2 of the tracker pipeline: Claude Haiku reads each stored item that
// passed the free filter and records its facts. Only the facts are kept; the
// snippet is cleared as soon as the item has been read.

export const DEFAULTS = {
  model: 'claude-haiku-5-5',
  maxItems: 25,            // items read per call
  concurrency: 4,
  budgetMs: 45_000,        // stop starting new items after this
  maxAttempts: 3,
  leadWaitDays: 3,         // how long a lead waits for a ranked source to confirm it          // bad answers tolerated per item
  monthlyCapUsd: 10,       // all tracker spending together; see TRACKER_MONTHLY_CAP_USD
  fullTextMaxChars: 6000,
  fullTextTimeoutMs: 8_000,
  fullTextMaxBytes: 400_000,
  minConfidenceToKeep: 0,  // low-confidence items are kept and held later, not dropped here
  claimStaleMinutes: 10,
};

const ISO2 = /^[A-Z]{2}$/;
const ISO4217 = /^[A-Z]{3}$/;
const ALL_SUBTYPES = new Set([...FUNDING_SUBTYPES, ...DEAL_SUBTYPES]);

const clean = (value, max = 200) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const country = (value) => {
  const code = clean(value, 4).toUpperCase();
  return ISO2.test(code) ? code : null;
};

// Checks and tidies the model's answer. Returns { ok: true, facts } or
// { ok: false, error }. Anything it cannot trust is left out, not guessed.
export function validateFacts(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'answer is not an object' };
  const headline = clean(raw.headline_en, 200);
  const confidence = Number(raw.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) return { ok: false, error: 'confidence missing or out of range' };

  if (raw.is_event !== true) {
    return { ok: true, facts: { is_event: false, reason: clean(raw.reason, 200) || null, headline_en: headline || null, confidence } };
  }

  const name = clean(raw.company?.name, 120);
  if (!name) return { ok: false, error: 'event without a company name' };
  if (raw.event_type !== 'funding' && raw.event_type !== 'deal') return { ok: false, error: 'event_type missing' };
  if (!RELEVANCE.includes(raw.relevance)) return { ok: false, error: 'relevance missing' };
  if (!headline) return { ok: false, error: 'headline_en missing' };

  // A subtype of the wrong kind (a "seed" deal) is dropped rather than trusted.
  const subtype = ALL_SUBTYPES.has(raw.subtype) &&
    (raw.event_type === 'funding' ? FUNDING_SUBTYPES : DEAL_SUBTYPES).includes(raw.subtype) ? raw.subtype : null;

  let amount = Number(raw.amount);
  let currency = clean(raw.currency, 4).toUpperCase();
  if (!Number.isFinite(amount) || amount <= 0 || !ISO4217.test(currency)) {
    amount = null;
    currency = null;
  }

  let eventDate = clean(raw.event_date, 12);
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(eventDate) ? new Date(`${eventDate}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== eventDate) eventDate = null;

  const parties = (Array.isArray(raw.parties) ? raw.parties : [])
    .map((p) => ({ name: clean(p?.name, 120), role: p?.role, country: country(p?.country), description: clean(p?.description, 100) || null, participation: p?.participation === 'new' || p?.participation === 'existing' ? p.participation : null }))
    .filter((p) => p.name && PARTY_ROLES.includes(p.role))
    .slice(0, 12);

  return {
    ok: true,
    facts: {
      is_event: true,
      event_type: raw.event_type,
      subtype,
      company: { name, country: country(raw.company?.country) },
      relevance: raw.relevance,
      amount,
      currency,
      amount_is_ceiling: amount !== null && raw.amount_is_ceiling === true,
      event_date: eventDate || null,
      contract_ref: clean(raw.contract_ref, 80) || null,
      parties,
      company_activity: clean(raw.company_activity, 200) || null,
      not_disclosed: (Array.isArray(raw.not_disclosed) ? raw.not_disclosed : []).map((x) => clean(x, 80)).filter(Boolean).slice(0, 4),
      key_facts: (Array.isArray(raw.key_facts) ? raw.key_facts : []).map((f) => clean(f, 320)).filter(Boolean).slice(0, 10),
      quotes: (Array.isArray(raw.quotes) ? raw.quotes : [])
        .map((q) => ({ text: clean(q?.text, 500), speaker: clean(q?.speaker, 120) }))
        .filter((q) => q.text)
        .slice(0, 3),
      headline_en: headline,
      short_headline: clean(raw.short_headline, 80) || null,
      confidence,
      needs_full_text: raw.needs_full_text === true,
    },
  };
}

// Plain-HTTP fetch of an article's start, for the rare item whose snippet is
// not enough. Refuses anything but public https hosts. Returns '' on any
// problem; the caller then goes on with what it already has. Never stored.
export async function fetchFullText(url, { fetchImpl = fetch, maxChars, timeoutMs, maxBytes } = {}) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const isIp = /^[\d.]+$/.test(host) || host.includes(':');
    if (u.protocol !== 'https:' || isIp || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return '';
    if (host === 'news.google.com') return ''; // Google News links do not resolve to the article without a browser
    const response = await fetchImpl(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; FoxAndLionTracker/0.1; +https://foxandlion.pub/methodology)', accept: 'text/html' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    });
    if (!response.ok || !/html|text/i.test(response.headers.get('content-type') || '')) return '';
    const html = (await response.text()).slice(0, maxBytes);
    const body = html
      .replace(/<(script|style|nav|header|footer|aside|form|noscript)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ');
    return stripHtml(body).replace(/\s+/g, ' ').trim().slice(0, maxChars);
  } catch {
    return '';
  }
}

// Reads one item. Returns { facts } or { error, transient?, fatal? }.
async function readItem(item, ctx) {
  const ask = async (text) => {
    const reply = await ctx.claude.callTool({
      model: ctx.model, system: SYSTEM_PROMPT, user: buildUserMessage(item, text), tool: EXTRACT_TOOL, maxTokens: 2000,
    });
    ctx.tally.record(reply.usage, reply.model);
    return validateFacts(reply.input);
  };

  // An official notice: the facts are already structured, the model only judges the supplier.
  if (item.extracted_facts?.structured) {
    const reply = await ctx.claude.callTool({
      model: ctx.model, system: SYSTEM_PROMPT, user: buildUserMessage(item, item.snippet), tool: EXTRACT_TOOL,
    });
    ctx.tally.record(reply.usage, reply.model);
    const merged = mergeStructured(item.extracted_facts.structured, reply.input);
    if (!merged) return { facts: { is_event: false, reason: 'supplier is not a defence technology company', headline_en: String(reply.input?.headline_en || '').slice(0, 200) || null, confidence: 0.9 } };
    const checked = validateFacts(merged);
    return checked.ok ? { facts: checked.facts } : { error: checked.error };
  }

  if (item.platform === 'newsletter') {
    const reply = await ctx.claude.callTool({
      model: ctx.model, system: MULTI_SYSTEM_PROMPT, user: buildUserMessage(item, item.snippet), tool: MULTI_TOOL, maxTokens: 3500,
    });
    ctx.tally.record(reply.usage, reply.model);
    const raw = Array.isArray(reply.input?.items) ? reply.input.items : null;
    if (!raw) return { error: 'newsletter answer had no item list' };
    const many = raw.slice(0, 12)
      .map((r) => validateFacts({ ...r, is_event: true }))
      .filter((v) => v.ok && v.facts.relevance !== 'out_of_scope')
      .map((v) => v.facts);
    return { many };
  }

  let verdict = await ask(item.snippet);
  let readText = item.snippet;
  if (verdict.ok && verdict.facts.is_event && verdict.facts.needs_full_text && !item.platform) {
    const full = await ctx.fetchText(item.url, ctx);
    if (full.length > (item.snippet || '').length + 200) {
      const second = await ask(full);
      if (second.ok) { verdict = second; readText = full; }
    }
  }
  // Only quotes that really are in the text that was read survive, within the limits for the source.
  if (verdict.ok && verdict.facts.is_event) verdict.facts.quotes = verifyQuotes(verdict.facts.quotes, readText, item.rank);
  return verdict.ok ? { facts: verdict.facts } : { error: verdict.error };
}

// store: see lib/tracker/store.mjs (a fake one is used in the tests).
// claude: see lib/tracker/claude.mjs.
export async function runExtract({ store, claude, fetchImpl = fetch, fetchText = fetchFullText, now = new Date(), options = {} } = {}) {
  const config = { ...DEFAULTS, ...options };
  const started = Date.now();
  const tally = new Tally();
  const runId = await store.startRun(now, 'extract');
  const summary = { claimed: 0, events: 0, notEvents: 0, outOfScope: 0, leadsWaiting: 0, failed: 0, retried: 0, expiredLeads: 0, stoppedBecause: null };

  const finish = async (status, error = null) => {
    summary.tokensIn = tally.inputTokens;
    summary.tokensOut = tally.outputTokens;
    summary.dollars = Number(tally.dollars.toFixed(4));
    await store.finishRun(runId, {
      status,
      items_extracted: summary.events + summary.notEvents + summary.outOfScope + summary.leadsWaiting,
      input_tokens: tally.inputTokens,
      output_tokens: tally.outputTokens,
      dollars: summary.dollars,
      error,
    });
    return summary;
  };

  try {
    summary.expiredLeads = await store.expireLeads(now);

    const spent = await store.getMonthSpend(now);
    if (spent >= config.monthlyCapUsd) {
      summary.stoppedBecause = 'monthly cap reached';
      summary.spentThisMonth = Number(spent.toFixed(4));
      return await finish('capped', `monthly cap of $${config.monthlyCapUsd} reached ($${spent.toFixed(2)} spent)`);
    }

    const items = await store.claimNew(config.maxItems, now, config.claimStaleMinutes, config.maxAttempts);
    summary.claimed = items.length;
    const ctx = { ...config, claude, fetchImpl, fetchText: (url) => fetchText(url, { fetchImpl, maxChars: config.fullTextMaxChars, timeoutMs: config.fullTextTimeoutMs, maxBytes: config.fullTextMaxBytes }), tally };

    let consecutiveApiFailures = 0;
    let fatal = null;
    let next = 0;

    // Each worker takes the next unread item until none are left or a stop condition is hit.
    const worker = async () => {
      while (next < items.length && !fatal && consecutiveApiFailures < 3) {
        if (Date.now() - started > config.budgetMs) { summary.stoppedBecause = summary.stoppedBecause || 'time budget'; return; }
        if (spent + tally.dollars >= config.monthlyCapUsd) { summary.stoppedBecause = 'monthly cap reached'; return; }
        const item = items[next++];
        try {
          const result = await readItem(item, ctx);
          consecutiveApiFailures = 0;
          if (result.error) {
            const final = item.extraction_attempts + 1 >= config.maxAttempts;
            await store.recordFailure(item.id, result.error, final);
            if (final) summary.failed += 1; else summary.retried += 1;
            continue;
          }
          if (result.many) {
            // One issue, several leads: each becomes its own waiting item; the issue itself keeps no text.
            const expires = new Date(now.getTime() + config.leadWaitDays * 86_400_000).toISOString();
            const stem = item.url.replace(/#.*$/, '');
            const rows = result.many.map((facts, i) => ({
              url: `${stem}#${i + 1}`, title_original: facts.headline_en, title_en: facts.headline_en, outlet: item.outlet, platform: 'newsletter', rank: 6,
              published_at: item.published_at, fetched_at: now.toISOString(), status: 'pending_confirmation', extracted_facts: facts,
              lead_expires_at: expires, extracted_at: now.toISOString(), snippet: null,
            }));
            if (rows.length) await store.insertSources(rows);
            await store.saveExtraction(item.id, { status: 'dropped', facts: { newsletter_items: rows.length }, titleEn: null, now });
            summary.leadsWaiting += rows.length;
            continue;
          }
          const { facts } = result;
          let status = 'extracted';
          if (!facts.is_event) { status = 'dropped'; summary.notEvents += 1; }
          else if (facts.relevance === 'out_of_scope') { status = 'dropped'; summary.outOfScope += 1; }
          else if (item.rank === 6) { status = 'pending_confirmation'; summary.leadsWaiting += 1; }
          else summary.events += 1;
          await store.saveExtraction(item.id, { status, facts, titleEn: facts.headline_en, now });
        } catch (error) {
          // The item stays unread and is released for the next call.
          await store.releaseClaim(item.id).catch(() => {});
          if (error?.fatal) fatal = error;
          else if (error?.transient) consecutiveApiFailures += 1;
          else {
            const final = item.extraction_attempts + 1 >= config.maxAttempts;
            await store.recordFailure(item.id, String(error?.message || error).slice(0, 300), final).catch(() => {});
            if (final) summary.failed += 1; else summary.retried += 1;
          }
          summary.lastError = String(error?.message || error).slice(0, 300);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(config.concurrency, items.length) }, worker));

    // Items claimed but never reached (a stop condition hit first) go back in the queue.
    await Promise.all(items.slice(next).map((i) => store.releaseClaim(i.id).catch(() => {})));

    if (fatal) {
      summary.stoppedBecause = 'API refused the request';
      return await finish('failed', `Claude API: ${fatal.message}`);
    }
    if (consecutiveApiFailures >= 3) {
      summary.stoppedBecause = 'API unavailable';
      return await finish('failed', `Claude API unavailable: ${summary.lastError}`);
    }
    return await finish('ok');
  } catch (error) {
    await finish('failed', String(error?.message || error).slice(0, 500)).catch(() => {});
    throw error;
  }
}
