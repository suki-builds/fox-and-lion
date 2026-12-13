import { issueApprovals } from './approvals.mjs';
import { escapeHtml as h, safeUrl } from './mail.mjs';
import { formatMoney } from './write-prompt.mjs';

// The daily email: what needs a decision (with Approve and Reject links),
// what shadow mode drafted, and how the pipeline is doing. Nothing is sent on
// a day with nothing to decide, draft or report beyond routine health.

export const DEFAULTS = {
  maxItems: 25,          // decisions per email; the rest follow once these are dealt with
  maxDrafts: 15,
  lookbackHours: 26,     // a little over a day, so a late run does not drop items
  shadowMode: true,
};

// Held only because of shadow mode or the unloaded lists: not a decision for a person.
const ROUTINE_HOLD = /^(shadow mode|sanctions lists not loaded)(; (shadow mode|sanctions lists not loaded))*$/;
export const needsDecision = (heldReason) => !ROUTINE_HOLD.test(heldReason || '');

const eventLine = (e) => {
  const money = formatMoney(e.amount, e.currency, e.amount_is_ceiling);
  return [e.type === 'funding' ? 'Funding' : 'Deal', e.subtype && e.subtype.replace(/_/g, ' '), money, e.event_date].filter(Boolean).join(' · ');
};

function buttons(base, links, key) {
  const pair = links.get(key);
  if (!pair) return { html: '', text: '' };
  const a = `${base}/tracker/approve?t=${pair.approve}`;
  const r = `${base}/tracker/approve?t=${pair.reject}`;
  return {
    html: `<p style="margin:8px 0 0"><a href="${a}" style="background:#1a6b3c;color:#fff;padding:6px 14px;border-radius:4px;text-decoration:none;margin-right:8px">Approve</a><a href="${r}" style="background:#9b2c2c;color:#fff;padding:6px 14px;border-radius:4px;text-decoration:none">Reject</a></p>`,
    text: `  Approve: ${a}\n  Reject:  ${r}`,
  };
}

function section(title, blocks) {
  if (!blocks.length) return { html: '', text: '' };
  return {
    html: `<h2 style="font-size:16px;margin:24px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px">${h(title)}</h2>${blocks.map((b) => `<div style="margin:0 0 16px">${b.html}</div>`).join('')}`,
    text: `\n== ${title} ==\n\n${blocks.map((b) => b.text).join('\n\n')}`,
  };
}

// Renders the email. data: { companies, events, articles, drafts, health, shadowMode, more }.
export function renderDigest(data, links, base) {
  const companyBlocks = data.companies.map((c) => {
    const b = buttons(base, links, `company:${c.id}`);
    const recent = c.events.slice(0, 2).map(eventLine).join('; ');
    return {
      html: `<strong>${h(c.name)}</strong> ${h([c.hq_country, c.sector].filter(Boolean).join(' · '))}${recent ? `<br><span style="color:#555">${h(recent)}</span>` : ''}${b.html}`,
      text: `${c.name} (${[c.hq_country, c.sector].filter(Boolean).join(', ')})${recent ? `\n  ${recent}` : ''}\n${b.text}`,
    };
  });

  const eventBlocks = data.events.map((e) => {
    const b = buttons(base, links, `event:${e.id}`);
    const url = safeUrl(e.source_url);
    const parties = (e.parties || []).map((p) => p.name).join(', ');
    return {
      html: `<strong>${h(e.company_name)}</strong>: ${h(eventLine(e))}${parties ? `<br>${h(parties)}` : ''}<br><span style="color:#9b2c2c">Held: ${h(e.held_reason)}</span>${url ? `<br><a href="${h(url)}">${h(e.source_title || url)}</a>` : ''}${b.html}`,
      text: `${e.company_name}: ${eventLine(e)}${parties ? `\n  ${parties}` : ''}\n  Held: ${e.held_reason}${url ? `\n  ${url}` : ''}\n${b.text}`,
    };
  });

  const articleBlocks = data.articles.map((a) => {
    const b = buttons(base, links, `article:${a.id}`);
    return {
      html: `<strong>${h(a.title)}</strong><br><span style="color:#9b2c2c">${h(a.hold_reason)}</span><br>${(a.body || '').split(/\n{2,}/).map((p) => `<p style="margin:6px 0">${h(p)}</p>`).join('')}${b.html}`,
      text: `${a.title}\n  ${a.hold_reason}\n\n${a.body}\n${b.text}`,
    };
  });

  const draftBlocks = data.drafts.map((d) => ({
    html: `<strong>${h(d.title)}</strong><br><span style="color:#555">${h(d.company_name)} · ${h(d.event_type === 'funding' ? 'Funding and Finance' : 'Deals')}${d.held_reason ? ` · held: ${h(d.held_reason)}` : ''}</span><p style="margin:6px 0">${h(d.seo_description)}</p><ul style="margin:6px 0">${(d.bullets || []).map((x) => `<li>${h(x)}</li>`).join('')}</ul>${(d.body || '').split(/\n{2,}/).map((p) => `<p style="margin:6px 0;color:#333">${h(p)}</p>`).join('')}`,
    text: `${d.title}\n  ${d.company_name}${d.held_reason ? ` (held: ${d.held_reason})` : ''}\n  ${d.seo_description}\n${(d.bullets || []).map((x) => `  - ${x}`).join('\n')}\n\n${d.body}`,
  }));

  const hl = data.health;
  const healthLines = [
    ...Object.entries(hl.stages).map(([stage, s]) => `${stage}: ${s.ok} ok${s.failed ? `, ${s.failed} failed` : ''}${s.capped ? `, ${s.capped} capped` : ''}`),
    `Spend this month: $${hl.monthSpend.toFixed(2)} of $${hl.monthlyCapUsd}`,
    hl.failingSources.length ? `Sources failing: ${hl.failingSources.join(', ')}` : 'All sources reachable',
  ];
  const health = { html: `<p style="color:#555;font-size:13px">${healthLines.map(h).join('<br>')}</p>`, text: healthLines.join('\n') };

  const parts = [
    section(`Needs your decision: companies awaiting a page (${data.companies.length})`, companyBlocks),
    section(`Needs your decision: held events (${data.events.length})`, eventBlocks),
    section(`Needs your decision: articles held for review (${data.articles.length})`, articleBlocks),
    data.shadowMode ? section(`Shadow mode: drafted, not published (${data.drafts.length})`, draftBlocks) : { html: '', text: '' },
  ];
  const more = data.more ? `<p>${h(data.more)} more item(s) are waiting and will follow once these are dealt with.</p>` : '';
  const intro = data.shadowMode
    ? 'Shadow mode is on: nothing is published. To go live, set TRACKER_SHADOW_MODE=false in Vercel and release the events you are happy with (see supabase/TRACKER_LAUNCH_CHECKLIST.md).'
    : '';
  const count = data.companies.length + data.events.length + data.articles.length;
  const subject = `Tracker: ${count ? `${count} to decide` : 'nothing to decide'}${data.shadowMode ? `, ${data.drafts.length} draft${data.drafts.length === 1 ? '' : 's'}` : ''}`;

  return {
    subject,
    html: `<div style="font-family:Arial,sans-serif;max-width:680px;font-size:14px;line-height:1.45">${intro ? `<p style="color:#555">${h(intro)}</p>` : ''}${parts.map((p) => p.html).join('')}${more}<h2 style="font-size:16px;margin:24px 0 8px;border-bottom:1px solid #ddd">Health</h2>${health.html}<p style="color:#888;font-size:12px">Each link opens a confirmation page and works once, for seven days.</p></div>`,
    text: `${intro ? `${intro}\n` : ''}${parts.map((p) => p.text).join('\n')}${data.more ? `\n\n${data.more} more item(s) are waiting.` : ''}\n\n== Health ==\n${health.text}\n\nEach link opens a confirmation page and works once, for seven days.`,
  };
}

// store: see lib/tracker/store.mjs. mailer: see lib/tracker/mail.mjs.
export async function runDigest({ store, mailer, baseUrl, now = new Date(), options = {} }) {
  const config = { ...DEFAULTS, ...options, monthlyCapUsd: options.monthlyCapUsd ?? 10 };
  const since = new Date(now.getTime() - config.lookbackHours * 3_600_000);

  const [companies, heldEvents, heldArticles, drafts, health, live] = await Promise.all([
    store.getPendingCompanies(100),
    store.getHeldEvents(100),
    store.getHeldArticles(100),
    config.shadowMode ? store.getShadowDrafts(since, config.maxDrafts) : [],
    store.getHealth(now, since, config.monthlyCapUsd),
    store.getLiveApprovalTargets(now),
  ]);

  // Items that already have a live link are not sent again until it expires.
  const fresh = (type, rows) => rows.filter((r) => !live.has(`${type}:${r.id}`));
  const candidates = [
    ...fresh('company', companies).map((r) => ({ type: 'company', row: r })),
    ...fresh('event', heldEvents.filter((e) => needsDecision(e.held_reason))).map((r) => ({ type: 'event', row: r })),
    ...fresh('article', heldArticles).map((r) => ({ type: 'article', row: r })),
  ];
  const chosen = candidates.slice(0, config.maxItems);
  const more = candidates.length - chosen.length;

  if (!chosen.length && !drafts.length && !health.anyProblem) return { sent: false, reason: 'nothing to report' };

  const { rows, links } = issueApprovals(chosen.map((c) => ({ type: c.type, id: c.row.id })), now);
  if (rows.length) await store.createApprovals(rows);

  const pick = (type) => chosen.filter((c) => c.type === type).map((c) => c.row);
  const email = renderDigest({
    companies: pick('company'), events: pick('event'), articles: pick('article'),
    drafts, health, shadowMode: config.shadowMode, more,
  }, links, baseUrl);

  try {
    await mailer.send(email);
  } catch (error) {
    // The links were never delivered, so they must not block the items from the next email.
    if (rows.length) await store.deleteApprovals(rows.map((r) => r.token_hash)).catch(() => {});
    throw error;
  }
  return { sent: true, to: mailer.to, subject: email.subject, decisions: chosen.length, drafts: drafts.length, more };
}
