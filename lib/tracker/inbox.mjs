import { createHash } from 'crypto';
import { stripHtml } from './feed.mjs';
import { normaliseUrl } from './url.mjs';

// The mailbox intake: reads a dedicated mailbox for newsletters and tips and
// turns them into leads for the extraction stage. Leads are never published
// or cited on their own; they wait up to three days for a ranked source to
// confirm them (see matching).
//
//  - Newsletter issues from an allowed sender become one row; extraction later
//    splits the issue into separate leads and clears the text.
//  - Tips from an allowed sender: the body becomes a lead, and any link to a
//    readable page becomes a source of its own (rank 4, an ordinary report).
//    Links to X, LinkedIn and similar are not fetched (login walls and terms
//    of service), so paste the post text into the tip instead.
//  - Mail from anyone else is ignored, and a sender is only believed if the
//    message carries a passing DKIM signature from that sender's domain.
// Nothing is deleted from the mailbox; processed mail is marked as read.

export const DEFAULTS = {
  maxMessages: 20,
  newsletterSenders: ['linkedin.com'],   // sender domains or addresses (TRACKER_INBOX_NEWSLETTER_SENDERS)
  tipSenders: [],                        // your own addresses (TRACKER_INBOX_TIP_SENDERS)
  maxTextChars: 15_000,
  maxLinksPerTip: 3,
  pageTimeoutMs: 8_000,
  pageMaxBytes: 400_000,
  leadWaitDays: 3,
};

const NO_FETCH_HOSTS = /(^|\.)(x\.com|twitter\.com|t\.co|linkedin\.com|lnkd\.in|facebook\.com|fb\.com|instagram\.com|threads\.net|bsky\.app|news\.google\.com|youtube\.com|youtu\.be)$/i;

const domainOf = (address) => String(address || '').toLowerCase().split('@').pop();

// Does `from` match an allow-list entry (a full address or a domain)?
export function senderAllowed(from, allowed) {
  const address = String(from || '').toLowerCase();
  const domain = domainOf(address);
  return allowed.some((entry) => {
    const e = entry.trim().toLowerCase();
    return e && (e.includes('@') ? address === e : domain === e || domain.endsWith(`.${e}`));
  });
}

// True when an Authentication-Results header shows a passing DKIM signature
// made by the sender's own domain, so a forged From line is not believed.
export function dkimPassesFor(authResults, from) {
  const domain = domainOf(from);
  const headers = Array.isArray(authResults) ? authResults : [authResults];
  for (const header of headers) {
    for (const m of String(header || '').matchAll(/dkim=pass[^;]*?header\.(?:d|i)=@?([^\s;]+)/gi)) {
      const signer = m[1].toLowerCase().replace(/^.*@/, '');
      if (signer === domain || signer.endsWith(`.${domain}`) || domain.endsWith(`.${signer}`)) return true;
    }
  }
  return false;
}

const idFor = (messageId, fallback) => createHash('sha1').update(String(messageId || fallback)).digest('hex').slice(0, 24);

export function extractLinks(text, max) {
  const found = [];
  for (const m of String(text || '').matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) {
    const url = normaliseUrl(m[0].replace(/[.,;:!?]+$/, ''));
    if (!url) continue;
    let host = '';
    try { host = new URL(url).hostname; } catch { continue; }
    if (NO_FETCH_HOSTS.test(host) || found.includes(url)) continue;
    found.push(url);
    if (found.length >= max) break;
  }
  return found;
}

// A message body as plain text, whichever form the mail came in.
export function bodyText(message, max) {
  const text = (message.text || '').trim();
  const plain = text.length >= 80 ? text : stripHtml(message.html || '') || text;
  return plain.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

// Fetches a linked page: its title and the start of its text. null on any problem.
export async function fetchPage(url, { fetchImpl = fetch, timeoutMs, maxBytes } = {}) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || /^[\d.]+$/.test(host) || host.includes(':') || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
    const response = await fetchImpl(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; FoxAndLionTracker/0.1; +https://foxandlion.pub/methodology)', accept: 'text/html' },
      redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), cache: 'no-store',
    });
    if (!response.ok || !/html|text/i.test(response.headers.get('content-type') || '')) return null;
    const html = (await response.text()).slice(0, maxBytes);
    const title = stripHtml((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim();
    const body = html.replace(/<(script|style|nav|header|footer|aside|form|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
    const text = stripHtml(body).replace(/\s+/g, ' ').trim().slice(0, 3000);
    return { title: title.slice(0, 200), text, host };
  } catch {
    return null;
  }
}

// mailbox: lib/tracker/imap.mjs (a fake one is used in the tests).
// store: lib/tracker/store.mjs.
export async function runInbox({ store, mailbox, fetchImpl = fetch, now = new Date(), options = {} }) {
  const config = { ...DEFAULTS, ...options };
  const runId = await store.startRun(now, 'inbox');
  const summary = { messages: 0, newsletters: 0, tips: 0, linkedPages: 0, ignored: 0, ignoredSenders: [], rowsStored: 0, failed: 0 };
  try {
    const messages = await mailbox.fetchUnseen(config.maxMessages);
    summary.messages = messages.length;
    const rows = [];
    const seenUids = [];

    for (const m of messages) {
      seenUids.push(m.uid);
      const newsletter = senderAllowed(m.from, config.newsletterSenders);
      const tip = !newsletter && senderAllowed(m.from, config.tipSenders);
      if ((!newsletter && !tip) || !dkimPassesFor(m.authResults, m.from)) {
        summary.ignored += 1;
        const d = domainOf(m.from);
        if (d && !summary.ignoredSenders.includes(d) && summary.ignoredSenders.length < 10) summary.ignoredSenders.push(d);
        continue;
      }
      const id = idFor(m.messageId, `${m.from}|${m.date}|${m.subject}`);
      const text = bodyText(m, config.maxTextChars);
      const published = (m.date ? new Date(m.date) : now).toISOString();

      if (newsletter) {
        summary.newsletters += 1;
        // The subject is not kept: it would name the newsletter. The text is cleared after extraction.
        rows.push({ url: `mail:${id}`, title_original: 'Newsletter issue', title_en: null, outlet: 'newsletter', platform: 'newsletter', rank: 6, published_at: published, fetched_at: now.toISOString(), status: 'new', snippet: text, lead_expires_at: null });
        continue;
      }

      summary.tips += 1;
      if (text) {
        rows.push({ url: `mail:${id}`, title_original: 'Tip', title_en: null, outlet: 'tip', platform: 'tip', rank: 6, published_at: published, fetched_at: now.toISOString(), status: 'new', snippet: text.slice(0, 3000), lead_expires_at: new Date(now.getTime() + config.leadWaitDays * 86_400_000).toISOString() });
      }
      for (const link of extractLinks(`${m.subject || ''}\n${text}`, config.maxLinksPerTip)) {
        const page = await fetchPage(link, { fetchImpl, timeoutMs: config.pageTimeoutMs, maxBytes: config.pageMaxBytes });
        if (!page || page.text.length < 100) continue;
        summary.linkedPages += 1;
        rows.push({ url: link, title_original: page.title || page.host, title_en: null, outlet: page.host.replace(/^www\./, ''), platform: null, rank: 4, published_at: published, fetched_at: now.toISOString(), status: 'new', snippet: page.text, lead_expires_at: null });
      }
    }

    if (rows.length) summary.rowsStored = await store.insertSources(rows);
    // Only after the rows are stored: mail that failed above is read again next time.
    if (seenUids.length) await mailbox.markSeen(seenUids);
    await store.finishRun(runId, { status: 'ok', items_seen: summary.messages, items_extracted: 0, error: null });
    return summary;
  } catch (error) {
    await store.finishRun(runId, { status: 'failed', error: String(error?.message || error).slice(0, 500) }).catch(() => {});
    throw error;
  } finally {
    try { await mailbox.close?.(); } catch {}
  }
}
