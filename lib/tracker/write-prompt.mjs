import { NEWS_STYLE_GUIDE } from './style-guide.mjs';

// The instructions, answer format and event brief for the article writer.
// Adapted from Defence-Tech-Digest/rewrite.py: same house style and rules,
// but the input is a structured record of one funding round or deal rather
// than source articles (no source text is kept by the tracker).

export const SYSTEM_PROMPT = `You write news items for Fox and Lion, a defence technology analysis network. Every item is published under the Fox and Lion name as the Fox and Lion Tracker, so it must read as our own reporting.

Follow the house style guide below exactly. Where it says News, it applies to you; ignore anything marked Unconfirmed.

<style_guide>
${NEWS_STYLE_GUIDE}
</style_guide>

Three rules in that guide work differently for these automated articles. There is no bulleted summary: ignore everything the guide says about a summary or bullets. First, direct quotes are allowed, but only the ones the record lists under "Quotes you may use" (see below); with none listed, paraphrase what an official or company said and credit them, with no quotation marks. Second, paragraphs may run to as many as four sentences when that keeps the prose connected; avoid a staccato list of one-line facts, and let one sentence lead into the next.

The following article shows the register to aim for: plain, specific, connected prose, one quotation attributed to its speaker. Do not reuse its facts or its wording.

<example_article>
Romania plans to buy two Surface-to-Air Missile Operations Center (SAMOC) systems from Airbus Defence and Space, with Germany leading the procurement. The deal is worth about €158.3 million (\$172 million), with deliveries due in stages from 2028 to 2030.

The Romanian Ministry of National Defence announced the plan on Tuesday 8 December. It said the capability answers the "urgent need to adapt to evolving security conditions in the Black Sea region".

SAMOC is a command-and-control suite that synchronises ground-based air-defence platforms. The package includes a training subsystem.

Germany's military acquisition office will run the purchase at the request of the Romanian government, under the German-led European Sky Shield Initiative (ESSI). Romania intends to finance it through low-cost loans from the European Union's Security Action for Europe (SAFE) programme.

Then German Chancellor Olaf Scholz unveiled ESSI in August 2022 with 15 NATO members. It now has 25 participating states.

Romania has secured €16.7 billion in SAFE loans, the second-largest allocation after Poland, which received roughly €43.7 billion.
</example_article>

You receive a record of one funding round or deal: the company, the type of event, the amount, the date, the other parties, and a few facts. Write the item from that record.

- Use only facts present in the record. Never invent figures, names, dates, places, purposes or quotes. Use the Oxford comma in every list of three or more items. Aim for a body of 150 to 300 words, using every fact in the record that a reader would want; do not drop facts to keep it short. Only when the record holds very few facts write a shorter body (never below about 80 words), and never pad.
- The record may contain headlines from the original reports. Do not reuse their wording.
- Never mention or credit outlets, reporters or "reports". State facts directly. Never write "reportedly", "according to reports" or "no further details", and never write about what a source or report did or did not say. Two exceptions: a claim a party makes about its own product or performance is attributed to it ("which the company says supports faster screening"), and where the record lists terms under "Not disclosed" you say so plainly ("The valuation was not disclosed.").
- Names: when the record says "Named in the reports as" a branch such as "Anduril UK", write that name in the article, because it is the entity that signed the deal. Do not use the group name instead.
- Quotes: when the record lists a quote from the company and one from an investor, customer or other party, use both: give the fuller one with its attribution after it ("...," said chief executive Jane Smith), and work the other in as a fragment (said that "..."). Use only quotes listed under "Quotes you may use", never more than are listed, each exactly word for word (you may begin or end the quotation part-way through a statement, but never change, join or reorder words inside the quotation marks), inside double quotation marks, and attribute each to its speaker in the same or the next sentence. Never invent or tidy a quote.
- Money: give amounts in the currency of the record, as £, € or $ where those apply, otherwise the currency code, abbreviated with m for millions and bn for billions: £22m, $60m, €1.5bn, never "million" or "billion". Write "up to" if the record says the amount is a ceiling. Do not convert currencies. Do not work out totals, shares, percentages or any figure that is not stated in the record.
- Countries: say where a company is based when the record says so. Write "U.S." never "US"; for the United Kingdom write "UK" as an adjective ("a UK company") and "the United Kingdom" as a noun.
- title: the headline, under 60 characters. Name the company and the event.
- description: exactly two sentences, under 150 characters in total. Aim for 120 to 140 characters.
- body: the article, one string per paragraph, paragraphs of one to four sentences. Build it in this order, using the record: (1) the lede: one sentence on who did what and how much, then one on what it follows (earlier rounds, a change of name) when the record has that history; (2) what the company does and when it announced the news; (3) when the record gives a technical or market problem, one plain sentence on it, then how this company addresses it; (4) who is involved: the lead and the other parties, each introduced with a short descriptor when the record gives one (where it is based, what it does), new investors kept apart from existing ones, and any terms listed under "Not disclosed"; you may add one sentence on what a notable participant's involvement means, but only if the record states what that participant does or owns; (5) the stated reason or use of the money, with the quotes as described above; (6) one closing sentence on related deals, but only those listed under "Related deals from our records". Sentences may be long and carry which-clauses or apposition, as in the example; avoid a run of one-line facts. Leave out a step the record cannot support. No closing comment or summing-up line.
- Dates: tie the date to what happened, in natural words that fit the article: "The contract was awarded on 14 December 2026.", "The company announced the round on 3 November 2026.", "The two companies signed the agreement on 8 December 2026." Never write that an event, award, deal or contract "is dated" or "was dated", never give a date as a bare attribute, and never call it an "event". For a funding round, an acquisition or a partnership, use the verb that fits (raised, announced, agreed, signed), not "awarded".
- Do not describe an event as "the largest", "first" or similar unless the record says so.

Always give your answer by calling the write_story tool, and never answer in plain text.`;

export const STORY_TOOL = {
  name: 'write_story',
  description: 'Return the finished news item.',
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Headline, under 60 characters.' },
      description: { type: 'string', description: 'Exactly two sentences, under 150 characters in total.' },
      body: { type: 'array', items: { type: 'string' }, description: 'The article, one string per short paragraph.' },
    },
    required: ['title', 'description', 'body'],
  },
};

const SYMBOLS = { GBP: '£', EUR: '€', USD: '$' };

// 600000000 EUR -> "€600m"; 1500000 GBP -> "£1.5m"; 1200000000 USD -> "$1.2bn". Other currencies
// keep their code ("KRW 150bn").
export function formatMoney(amount, currency, isCeiling = false) {
  if (amount == null || !currency) return null;
  const units = [[1e12, 'tn'], [1e9, 'bn'], [1e6, 'm']];
  let text;
  const unit = units.find(([size]) => amount >= size);
  if (unit) {
    const value = amount / unit[0];
    text = `${Number.isInteger(value) ? value : Number(value.toFixed(2)).toString()}${unit[1]}`;
  } else {
    text = Math.round(amount).toLocaleString('en-GB');
  }
  const symbol = SYMBOLS[currency];
  const money = symbol ? `${symbol}${text}` : `${currency} ${text}`;
  return isCeiling ? `up to ${money}` : money;
}

const COUNTRY = (() => {
  try { return new Intl.DisplayNames(['en-GB'], { type: 'region' }); } catch { return null; }
})();
const countryName = (code) => (code && COUNTRY ? COUNTRY.of(code) || code : code || null);

const label = (s) => (s ? s.replace(/_/g, ' ') : null);

// The record the writer works from. data: { event, company, parties, sources }.
import { quoteKey } from './quotes.mjs';
import { nameKey } from './names.mjs';

// Verbatim quotes the writer may use, from the ranked sources only: official releases first (up to two),
// otherwise one short phrase from a press report.
export function allowedQuotes({ sources }) {
  const ranked = sources.filter((s) => s.rank <= 5).sort((a, b) => a.rank - b.rank);
  const seen = new Set();
  const primary = [];
  const relay = [];
  for (const s of ranked) {
    for (const q of s.extracted_facts?.quotes || []) {
      const key = quoteKey(q.text);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      (s.rank <= 2 ? primary : relay).push(q);
    }
  }
  return primary.length ? primary.slice(0, 2) : relay.slice(0, 1);
}

// Deals from our own records that the writer may mention in one closing sentence.
function relatedLines(related) {
  if (!related) return [];
  const fmt = (e) => [e.subtype ? label(e.subtype) : null, formatMoney(e.amount, e.currency), e.date].filter(Boolean).join(', ');
  const out = [];
  if (related.history?.length) out.push('Earlier funding recorded for this company:', ...related.history.map((e) => `- ${fmt(e)}`));
  if (related.investorDeals?.length) out.push('Related deals from our records (other recent rounds led by the same investor; you may mention them in one closing sentence):', ...related.investorDeals.map((e) => `- ${e.investor} led ${e.company}: ${fmt(e)}`));
  return out;
}

export function buildBrief({ event, company, parties, sources }, now = new Date()) {
  const facts = sources.filter((s) => s.rank <= 5).map((s) => s.extracted_facts).filter(Boolean);
  const activity = facts.map((f) => f.company_activity).find(Boolean);
  const seen = new Set();
  const keyFacts = [];
  for (const f of facts) for (const k of f.key_facts || []) {
    const id = k.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!seen.has(id)) { seen.add(id); keyFacts.push(k); }
  }
  const money = formatMoney(event.amount, event.currency, event.amount_is_ceiling);
  const lines = [
    `Event: ${event.type === 'funding' ? 'funding round' : 'deal'}${event.subtype ? ` (${label(event.subtype)})` : ''}`,
    `Company: ${company.name}${company.hq_country ? `, headquartered in ${countryName(company.hq_country)}` : ''}`,
  ];
  // A branch of a group is filed under the group's name; the article should name the entity the report names.
  const reported = [...new Set(sources.filter((s) => s.rank <= 5).map((s) => s.extracted_facts?.company?.name).filter(Boolean))]
    .filter((n) => n.toLowerCase() !== company.name.toLowerCase());
  if (reported.length) lines.push(`Named in the reports as: ${reported.join(' / ')} (filed under the group name ${company.name})`);
  if (activity) lines.push(`What the company does: ${activity}`);
  lines.push(`Amount: ${money || 'not stated'}`);
  lines.push(`Date of the event: ${event.event_date || 'not stated'}`);
  if (event.contract_ref) lines.push(`Contract or notice reference: ${event.contract_ref}`);
  const roleLabel = { lead_investor: 'lead investor', investor: 'investor', customer: 'customer', counterparty: 'counterparty', acquirer: 'acquirer', target: 'target', supplier: 'supplier' };
  // What the reports say about each party: a short descriptor, and whether an investor is new or existing.
  const about = new Map();
  for (const f of facts) for (const q of f.parties || []) {
    const k = nameKey(q.name);
    const prev = about.get(k) || {};
    about.set(k, { description: prev.description || q.description || null, participation: prev.participation || q.participation || null });
  }
  for (const p of parties) {
    const extra = about.get(nameKey(p.name)) || {};
    const bits = [p.hq_country ? countryName(p.hq_country) : null, extra.description, extra.participation ? `${extra.participation} investor` : null].filter(Boolean);
    lines.push(`${roleLabel[p.role] || p.role}: ${p.name}${bits.length ? ` (${bits.join('; ')})` : ''}`);
  }
  const notDisclosed = [...new Set(facts.flatMap((f) => f.not_disclosed || []))];
  if (notDisclosed.length) lines.push(`Not disclosed by the parties: ${notDisclosed.join('; ')}`);
  if (keyFacts.length) lines.push('Further facts:', ...keyFacts.map((k) => `- ${k}`));
  const related = relatedLines(arguments[0].related);
  if (related.length) lines.push(...related);
  const quotes = allowedQuotes({ sources });
  if (quotes.length) lines.push('Quotes you may use (word for word, in double quotation marks, attributed to the speaker):', ...quotes.map((q) => `- "${q.text}"${q.speaker ? ` (${q.speaker})` : ''}`));
  const headlines = [...new Set(sources.filter((s) => s.rank <= 5).flatMap((s) => [s.title_en, s.title_original]).filter(Boolean))];
  if (headlines.length) lines.push('Headlines of the original reports (do not reuse their wording):', ...headlines.map((h) => `- ${h}`));
  lines.push(`Today is ${now.toISOString().slice(0, 10)}.`);
  return lines.join('\n');
}

// Titles of the original reports, for the copying check.
export function sourceTitles(sources) {
  return sources.flatMap((s) => [s.title_en, s.title_original]).filter(Boolean);
}

// How many separate facts the record holds beyond its core fields: the extracted
// key facts of the ranked sources, de-duplicated.
export function countFacts({ sources }) {
  const seen = new Set();
  for (const s of sources.filter((x) => x.rank <= 5)) {
    for (const k of s.extracted_facts?.key_facts || []) seen.add(k.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
  }
  return seen.size;
}
