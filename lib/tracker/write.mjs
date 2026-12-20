import { createHash } from 'crypto';
import { Tally } from './costs.mjs';
import { slugify, nameKey } from './names.mjs';
import { checkStory } from './style-check.mjs';
import { SYSTEM_PROMPT, STORY_TOOL, buildBrief, sourceTitles, countFacts, allowedQuotes } from './write-prompt.mjs';

// Stage 4 of the tracker pipeline: write and publish the articles.
//   1. Release drafts whose event has been cleared, and withdraw published
//      articles whose event is no longer eligible or has been held again.
//   2. Write articles for eligible events that have none (UK deals first).
//   3. Update published articles when their event changed: quietly within the
//      three-day window; after it, only as a visible correction.
// Which events are eligible is decided in the database view
// tracker_article_queue (migration 0032); see the rules there.

export const DEFAULTS = {
  model: 'claude-sonnet-5-5',
  maxArticles: 4,            // written or rewritten per call
  budgetMs: 40_000,
  maxRepairs: 2,
  updateWindowDays: 3,
  monthlyCapUsd: 10,
  shadowMode: true,
};

const MIN_FACTS_FOR_LONG = 5;   // a record with at least this many extra facts is expected to give a full-length body
const MIN_LONG_WORDS = 130;
const DAY = 86_400_000;
const TAG_FOR = { funding: 'funding-and-finance', deal: 'deals' };

// A fingerprint of the facts an article depends on. A change means the
// article may need rewriting.
export function factsHash({ event, company, parties }) {
  const material = {
    company: company.name,
    type: event.type,
    subtype: event.subtype || null,
    amount: event.amount ?? null,
    currency: event.currency || null,
    ceiling: !!event.amount_is_ceiling,
    date: event.event_date || null,
    ref: event.contract_ref || null,
    parties: parties.map((p) => `${nameKey(p.name)}|${p.role}`).sort(),
  };
  return createHash('sha1').update(JSON.stringify(material)).digest('hex');
}

const longDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// One writing job: the story, checked and repaired. Returns { story, problems }.
async function writeStory(data, ctx) {
  const brief = buildBrief(data, ctx.now);
  const titles = sourceTitles(data.sources);
  const facts = countFacts(data);
  const quotes = allowedQuotes(data).map((q) => q.text);
  let story = null;
  let problems = [];
  for (let attempt = 0; attempt <= ctx.config.maxRepairs; attempt++) {
    const user = story
      ? `${brief}\n\nA draft of this item was written already:\n${JSON.stringify(story, null, 1)}\n\nIt breaks these rules:\n- ${problems.join('\n- ')}\n\nReturn a corrected version that fixes every one and changes nothing else.`
      : brief;
    // Sonnet 5.5 does not accept a forced tool choice, and its thinking tokens count towards max_tokens.
    const reply = await ctx.claude.callTool({ model: ctx.config.model, system: SYSTEM_PROMPT, user, tool: STORY_TOOL, maxTokens: 8000, toolChoice: 'auto', effort: 'low' });
    ctx.tally.record(reply.usage, reply.model);
    const raw = reply.input || {};
    story = {
      title: String(raw.title || '').trim(),
      description: String(raw.description || '').trim(),
      bullets: (Array.isArray(raw.bullets) ? raw.bullets : []).map((b) => String(b).trim()).filter(Boolean),
      body: (Array.isArray(raw.body) ? raw.body : []).map((b) => String(b).trim()).filter(Boolean),
    };
    problems = story.title ? checkStory(story, titles, { quotes }) : ['The title is empty.'];
    // A record with plenty of facts should not produce a stub: ask for the remaining facts to be used.
    const bodyWords = story.body.reduce((n, p) => n + p.split(/\s+/).filter(Boolean).length, 0);
    if (story.title && facts >= MIN_FACTS_FOR_LONG && bodyWords < MIN_LONG_WORDS) {
      problems.push(`The body is ${bodyWords} words, but the record holds ${facts} further facts: use them so the body reaches 150 to 300 words.`);
    }
    if (problems.length === 0) break;
  }
  return { story, problems };
}

async function freeSlug(title, ctx) {
  const base = slugify(title).slice(0, 70).replace(/-+$/, '') || 'tracker-article';
  const year = ctx.now.getUTCFullYear();
  const options = [base, `${base}-${year}`];
  for (let n = 2; n < 20; n++) options.push(`${base}-${year}-${n}`);
  for (const slug of options) {
    if (!(await ctx.store.slugExists(slug)) && !(await ctx.isSlugTaken(slug))) return slug;
  }
  throw new Error(`no free slug for "${title}"`);
}

// store: see lib/tracker/store.mjs. isSlugTaken: async (slug) => boolean, true if a
// human-written Prismic news post already uses it (so comments never collide).
export async function runWrite({ store, claude, isSlugTaken = async () => false, now = new Date(), options = {} }) {
  const config = { ...DEFAULTS, ...options };
  const started = Date.now();
  const tally = new Tally();
  const ctx = { store, claude, isSlugTaken, now, config, tally };
  const runId = await store.startRun(now, 'write');
  const summary = { released: [], withdrawn: [], published: [], drafted: [], held: [], updated: [], unchanged: 0, failed: 0, stoppedBecause: null };

  const finish = async (status, error = null) => {
    summary.tokensIn = tally.inputTokens;
    summary.tokensOut = tally.outputTokens;
    summary.dollars = Number(tally.dollars.toFixed(4));
    await store.finishRun(runId, {
      status, articles_published: summary.published.length + summary.released.length,
      input_tokens: tally.inputTokens, output_tokens: tally.outputTokens, dollars: summary.dollars, error,
    });
    return summary;
  };

  try {
    // 1. Release and withdraw (no tokens).
    for (const row of await store.getArticlesToSync()) {
      if (row.article_status === 'draft') {
        await store.setArticleStatus(row.article_id, { status: 'published', published_at: now.toISOString(), update_until: new Date(now.getTime() + config.updateWindowDays * DAY).toISOString(), hold_reason: null });
        summary.released.push(row.slug);
      } else {
        await store.setArticleStatus(row.article_id, { status: 'held', hold_reason: row.eligible ? 'event held for review' : 'event no longer eligible' });
        summary.withdrawn.push(row.slug);
      }
    }

    const spent = await store.getMonthSpend(now);
    const capped = () => spent + tally.dollars >= config.monthlyCapUsd;
    if (capped()) {
      summary.stoppedBecause = 'monthly cap reached';
      return await finish('capped', `monthly cap of $${config.monthlyCapUsd} reached`);
    }

    // Work list: new articles first (UK first), then updates.
    const newOnes = (await store.getEventsNeedingArticles(config.maxArticles)).map((r) => ({ kind: 'new', ...r }));
    const updates = newOnes.length < config.maxArticles ? (await store.getArticlesToUpdate(config.maxArticles - newOnes.length)).map((r) => ({ kind: 'update', ...r })) : [];

    let fatal = null;
    for (const job of [...newOnes, ...updates]) {
      if (Date.now() - started > config.budgetMs) { summary.stoppedBecause = 'time budget'; break; }
      if (capped()) { summary.stoppedBecause = 'monthly cap reached'; break; }
      try {
        const data = await store.loadEventForWriting(job.event_id);
        if (!data) continue;
        const hash = factsHash(data);

        if (job.kind === 'update') {
          if (hash === job.facts_hash) { await store.touchArticle(job.article_id, now); summary.unchanged += 1; continue; }
          const { story, problems } = await writeStory(data, ctx);
          await store.touchArticle(job.article_id, now); // never retried in a loop, whatever happens
          if (problems.length) { summary.failed += 1; summary.lastError = `rewrite of ${job.slug} failed checks: ${problems.slice(0, 2).join(' | ')}`; continue; }
          const inWindow = job.update_until && now.getTime() <= new Date(job.update_until).getTime();
          await store.updateArticle(job.article_id, {
            title: story.title, seo_title: story.title, seo_description: story.description, bullets: story.bullets, body: story.body.join('\n\n'),
            is_updated: true, facts_hash: hash, model: config.model,
            update_note: inWindow ? `Updated on ${longDate(now)} with further details.` : `Updated on ${longDate(now)} to reflect a correction.`,
          });
          summary.updated.push(job.slug);
          continue;
        }

        const { story, problems } = await writeStory(data, ctx);
        const slug = await freeSlug(story.title, ctx);
        const failed = problems.length > 0;
        const eventClear = !data.event.held;
        const status = failed ? 'held' : eventClear ? 'published' : 'draft';
        await store.insertArticle({
          event_id: job.event_id, slug, title: story.title, seo_title: story.title, seo_description: story.description,
          bullets: story.bullets, body: story.body.join('\n\n'), status, facts_hash: hash, written_at: now.toISOString(), model: config.model,
          hold_reason: failed ? `style check failed: ${problems.slice(0, 3).join(' | ')}`.slice(0, 500) : null,
          published_at: status === 'published' ? now.toISOString() : null,
          update_until: status === 'published' ? new Date(now.getTime() + config.updateWindowDays * DAY).toISOString() : null,
        }, TAG_FOR[data.event.type]);
        (status === 'published' ? summary.published : status === 'draft' ? summary.drafted : summary.held).push(slug);
      } catch (error) {
        summary.failed += 1;
        summary.lastError = String(error?.message || error).slice(0, 300);
        if (error?.fatal) { fatal = error; break; }
      }
    }
    if (fatal) { summary.stoppedBecause = 'API refused the request'; return await finish('failed', `Claude API: ${fatal.message}`); }
    return await finish(summary.failed && !summary.published.length && !summary.drafted.length && !summary.updated.length ? 'failed' : 'ok', summary.lastError || null);
  } catch (error) {
    await finish('failed', String(error?.message || error).slice(0, 500)).catch(() => {});
    throw error;
  }
}
