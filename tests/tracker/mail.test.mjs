import test from 'node:test';
import assert from 'node:assert/strict';
import { hashToken, issueApprovals, applyApproval, TOKEN_LIFETIME_DAYS } from '../../lib/tracker/approvals.mjs';
import { runDigest, needsDecision, renderDigest } from '../../lib/tracker/digest.mjs';
import { findProblems, runAlerts } from '../../lib/tracker/alerts.mjs';
import { createMailer, escapeHtml, safeUrl } from '../../lib/tracker/mail.mjs';

const NOW = new Date('2026-12-13T12:00:00Z');

test('tokens: random, stored only as a hash, in pairs, expiring in seven days', () => {
  const { rows, links } = issueApprovals([{ type: 'company', id: 'c1' }, { type: 'event', id: 'e1' }], NOW);
  assert.equal(rows.length, 4);
  const pair = links.get('company:c1');
  assert.notEqual(pair.approve, pair.reject);
  assert.ok(pair.approve.length >= 40);
  assert.ok(rows.some((r) => r.token_hash === hashToken(pair.approve) && r.action === 'approve' && r.target_id === 'c1'));
  assert.ok(!JSON.stringify(rows).includes(pair.approve));            // the plain token is never stored
  assert.equal(new Date(rows[0].expires_at).getTime() - NOW.getTime(), TOKEN_LIFETIME_DAYS * 86_400_000);
  assert.notEqual(issueApprovals([{ type: 'company', id: 'c1' }], NOW).links.get('company:c1').approve, pair.approve);
});

test('applyApproval routes each decision to the right change', async () => {
  const calls = [];
  const store = new Proxy({}, { get: (_, name) => async (...args) => { calls.push([name, ...args.filter((a) => typeof a === 'string')]); } });
  const run = (target_type, action) => applyApproval(store, { target_type, action, target_id: 'x' }, NOW);
  await run('company', 'approve'); await run('company', 'reject');
  await run('event', 'approve'); await run('event', 'reject');
  await run('article', 'approve'); await run('article', 'reject');
  assert.deepEqual(calls.map((c) => c[0]), ['setCompanyStatus', 'setCompanyStatus', 'releaseEvent', 'hideEvent', 'publishArticleNow', 'rejectArticle']);
  assert.deepEqual(calls.slice(0, 2).map((c) => c[2]), ['approved', 'rejected']);
  await assert.rejects(() => run('claim', 'approve'), /unsupported/);
});

test('escaping and link safety', () => {
  assert.equal(escapeHtml('<script>alert("x")</script> & \'y\''), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;');
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('https://example.com/a'), 'https://example.com/a');
  assert.throws(() => createMailer({}), /must be set/);
});

const health = (over = {}) => ({ stages: { collect: { ok: 8, failed: 0, capped: 0 } }, monthSpend: 1.5, monthlyCapUsd: 10, failingSources: [], anyProblem: false, ...over });
function digestStore(over = {}) {
  const log = { created: [], deleted: [] };
  return {
    log,
    async getPendingCompanies() { return over.companies || []; },
    async getHeldEvents() { return over.events || []; },
    async getHeldArticles() { return over.articles || []; },
    async getShadowDrafts() { return over.drafts || []; },
    async getHealth() { return over.health || health(); },
    async getLiveApprovalTargets() { return over.live || new Set(); },
    async createApprovals(rows) { log.created.push(...rows); },
    async deleteApprovals(h) { log.deleted.push(...h); },
  };
}
const company = (id, name = 'Helsing') => ({ id, name, hq_country: 'DE', sector: 'Defence AI', events: [{ type: 'funding', subtype: 'series_d_plus', amount: 600e6, currency: 'EUR', event_date: '2026-12-12' }] });
const mailbox = () => ({ to: 'me@example.com', sent: [], async send(m) { this.sent.push(m); } });

test('digest: nothing to say means no email', async () => {
  const mailer = mailbox();
  assert.deepEqual(await runDigest({ store: digestStore(), mailer, baseUrl: 'https://x.test', now: NOW }), { sent: false, reason: 'nothing to report' });
  assert.equal(mailer.sent.length, 0);
});

test('digest: decisions get approve and reject links, shadow drafts are listed, content is escaped', async () => {
  const store = digestStore({
    companies: [company('c1', 'Evil <img src=x> Ltd')],
    events: [
      { id: 'e1', company_name: 'Tekever', type: 'funding', subtype: 'series_b', amount: 200e6, currency: 'EUR', event_date: '2026-12-10', held_reason: 'amount above EUR 100m', parties: [{ name: 'Fund' }], source_url: 'https://ex.com/a', source_title: 'Tekever raises' },
      { id: 'e2', company_name: 'Routine', type: 'deal', held_reason: 'shadow mode; sanctions lists not loaded', parties: [] }, // not a decision
    ],
    articles: [{ id: 'a1', title: 'Held article', body: 'Para one.\n\nPara two.', hold_reason: 'style check failed: contraction' }],
    drafts: [{ title: 'Draft story', seo_description: 'Two. Sentences.', bullets: ['One'], body: 'Body.', company_name: 'Helsing', event_type: 'funding', held_reason: 'shadow mode' }],
  });
  const mailer = mailbox();
  const r = await runDigest({ store, mailer, baseUrl: 'https://x.test', now: NOW });
  assert.equal(r.decisions, 3); assert.equal(r.drafts, 1);
  assert.equal(store.log.created.length, 6);                          // company, event, article: two links each
  const mail = mailer.sent[0];
  assert.match(mail.subject, /3 to decide, 1 draft/);
  assert.ok(!mail.html.includes('<img src=x>'));                      // escaped
  assert.ok(mail.html.includes('&lt;img src=x&gt;'));
  assert.ok(!mail.html.includes('Routine'));                          // a shadow-only hold is not a decision
  assert.ok(mail.html.includes('Draft story'));
  const links = [...mail.text.matchAll(/https:\/\/x\.test\/tracker\/approve\?t=([\w-]+)/g)].map((m) => m[1]);
  assert.equal(links.length, 6);
  for (const t of links) assert.ok(store.log.created.some((row) => row.token_hash === hashToken(t)));
});

test('digest: items with a live link are not sent again; a failed send releases its links', async () => {
  const store = digestStore({ companies: [company('c1'), company('c2', 'Quantum')], live: new Set(['company:c1']) });
  const mailer = mailbox();
  const r = await runDigest({ store, mailer, baseUrl: 'https://x.test', now: NOW });
  assert.equal(r.decisions, 1);
  assert.ok(!mailer.sent[0].text.includes('Helsing'));

  const failing = digestStore({ companies: [company('c1')] });
  await assert.rejects(() => runDigest({ store: failing, mailer: { to: 'x', async send() { throw new Error('smtp down'); } }, baseUrl: 'https://x.test', now: NOW }), /smtp down/);
  assert.equal(failing.log.deleted.length, 2);                        // so the item comes back in the next email
});

test('digest: caps decisions per email and says how many remain; outside shadow mode no drafts section', async () => {
  const store = digestStore({ companies: Array.from({ length: 30 }, (_, i) => company(`c${i}`, `Co ${i}`)), drafts: [{ title: 'D', seo_description: 'x', bullets: [], body: '', company_name: 'C', event_type: 'deal' }] });
  const mailer = mailbox();
  const r = await runDigest({ store, mailer, baseUrl: 'https://x.test', now: NOW, options: { shadowMode: false } });
  assert.equal(r.decisions, 25); assert.equal(r.more, 5);
  assert.ok(!mailer.sent[0].html.includes('Shadow mode'));
  assert.match(mailer.sent[0].html, /5 more item/);
  assert.equal(needsDecision('shadow mode'), false); assert.equal(needsDecision('low extraction confidence; shadow mode'), true);
});

const facts = (over = {}) => ({
  anyRunEver: true, cappedThisMonth: false, collectedRecently: 50, eventsEver: 10, eventsRecently: 3, failingSources: [], sanctions: { uk: { last_refreshed_at: NOW.toISOString(), last_status: 'ok' } },
  stages: Object.fromEntries(['collect', 'extract', 'match', 'write'].map((s) => [s, { latestStatus: 'ok', lastOkAt: new Date(NOW.getTime() - 3_600_000).toISOString() }])), ...over,
});

test('alerts: a healthy pipeline raises nothing, and a fresh install raises nothing', () => {
  assert.deepEqual(findProblems(facts(), NOW), []);
  const fresh = facts({ anyRunEver: false, stages: { collect: {}, extract: {}, match: {}, write: {} }, sanctions: {}, eventsEver: 0, eventsRecently: 0 });
  assert.deepEqual(findProblems(fresh, NOW), []);
});

test('alerts: failed, stalled, capped, quiet and stale conditions are each reported once under their own key', () => {
  const old = new Date(NOW.getTime() - 14 * 3_600_000).toISOString();
  const keys = (f) => findProblems(f, NOW).map((p) => p.key).sort();
  const base = facts();
  assert.deepEqual(keys({ ...base, stages: { ...base.stages, extract: { latestStatus: 'failed', latestError: 'Claude API: HTTP 401', lastOkAt: old } } }), ['run-failed:extract']); // not also "stalled"
  assert.deepEqual(keys({ ...base, stages: { ...base.stages, match: { latestStatus: 'ok', lastOkAt: old } } }), ['stalled:match']);
  assert.deepEqual(keys({ ...base, stages: { ...base.stages, write: { latestStatus: null, lastOkAt: null } } }), ['stalled:write']);
  assert.deepEqual(keys({ ...base, cappedThisMonth: true }), ['capped:2026-12']);
  assert.deepEqual(keys({ ...base, collectedRecently: 0 }), ['nothing-collected']);
  assert.deepEqual(keys({ ...base, eventsRecently: 0 }), ['no-events']);
  assert.deepEqual(keys({ ...base, sanctions: { uk: { last_refreshed_at: '2026-12-01T00:00:00Z', last_status: 'ok' } } }), ['sanctions-stale']);
  assert.deepEqual(keys({ ...base, sanctions: { eu: { last_refreshed_at: NOW.toISOString(), last_status: 'failed', last_error: 'HTTP 503' } } }), ['sanctions-failed']);
  assert.deepEqual(keys({ ...base, failingSources: [{ source_key: 'defense-one', last_error: 'HTTP 403' }] }), ['sources-failing']);
});

test('alerts: emails once, then stays quiet until the repeat interval', async () => {
  const sent = {};
  const store = { async getAlertFacts() { return facts({ cappedThisMonth: true }); }, async getAlertLastSent(k) { return sent[k] || null; }, async saveAlertSent(k, now) { sent[k] = now.toISOString(); } };
  const mailer = mailbox();
  const first = await runAlerts({ store, mailer, now: NOW });
  assert.equal(first.sent, true); assert.match(mailer.sent[0].subject, /1 problem/);
  assert.match(mailer.sent[0].text, /monthly cost cap/);
  const soon = await runAlerts({ store, mailer, now: new Date(NOW.getTime() + 3 * 3_600_000) });
  assert.equal(soon.sent, false); assert.equal(mailer.sent.length, 1);
  const later = await runAlerts({ store, mailer, now: new Date(NOW.getTime() + 13 * 3_600_000) });
  assert.equal(later.sent, true);
  // if the email cannot be sent, the problem is not marked as reported
  const unsent = {};
  const s2 = { async getAlertFacts() { return facts({ cappedThisMonth: true }); }, async getAlertLastSent() { return null; }, async saveAlertSent(k) { unsent[k] = 1; } };
  await assert.rejects(() => runAlerts({ store: s2, mailer: { async send() { throw new Error('smtp down'); } }, now: NOW }));
  assert.deepEqual(unsent, {});
});
