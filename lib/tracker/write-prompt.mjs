import { NEWS_STYLE_GUIDE } from './style-guide.mjs';

// The instructions, answer format and event brief for the article writer.
// Adapted from Defence-Tech-Digest/rewrite.py: same house style and rules,
// but the input is a structured record of one funding round or deal rather
// than source articles (no source text is kept by the tracker).

export const SYSTEM_PROMPT = `You write news items for Fox and Lion, a defence technology analysis network. Every item is published under the Fox and Lion name as the Fox and Lion Funding Desk, so it must read as our own reporting.

Follow the house style guide below exactly. Where it says News, it applies to you; ignore anything marked Unconfirmed.

<style_guide>
${NEWS_STYLE_GUIDE}
</style_guide>

You receive a record of one funding round or deal: the company, the type of event, the amount, the date, the other parties, and a few facts. Write the item from that record.

- Use only facts present in the record. Never invent figures, names, dates, places, purposes or quotes. If the record is thin, write a short article and fewer bullets rather than pad. A body of 60 to 120 words is fine when that is all the facts support.
- The record may contain headlines from the original reports. Do not reuse their wording.
- Never mention or credit outlets, reporters or "reports". State facts directly. Never write "reportedly", "according to reports" or "no further details".
- Money: give amounts in the currency of the record, as £, € or $ where those apply, otherwise the currency code. Write "up to" if the record says the amount is a ceiling. Do not convert currencies. Do not add the amounts of different events.
- Countries: say where a company is based when the record says so. Write "U.S." never "US"; for the United Kingdom write "UK" as an adjective ("a UK company") and "the United Kingdom" as a noun.
- title: the headline, under 60 characters. Name the company and the event.
- description: exactly two sentences, under 150 characters in total. Aim for 120 to 140 characters.
- bullets: one to three, each 25 words or fewer, plain language, no labels. Every bullet must add a fact that is not already in the title or description; never restate them. If no new facts remain, one bullet is enough.
- body: the article, one string per paragraph, short paragraphs of one to three sentences. Lead with the most important fact: who did what, when and how much. Then context from the record, then what happens next if the record says. No closing comment or summing-up line. No direct quotes.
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
      bullets: { type: 'array', items: { type: 'string' }, description: 'One to three bullets, each 25 words or fewer, no labels.' },
      body: { type: 'array', items: { type: 'string' }, description: 'The article, one string per short paragraph.' },
    },
    required: ['title', 'description', 'bullets', 'body'],
  },
};

const SYMBOLS = { GBP: '£', EUR: '€', USD: '$' };

// 600000000 EUR -> "€600 million"; 1500000 GBP -> "£1.5 million". Other
// currencies keep their code ("KRW 150 billion").
export function formatMoney(amount, currency, isCeiling = false) {
  if (amount == null || !currency) return null;
  const units = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million']];
  let text;
  const unit = units.find(([size]) => amount >= size);
  if (unit) {
    const value = amount / unit[0];
    text = `${Number.isInteger(value) ? value : Number(value.toFixed(2)).toString()} ${unit[1]}`;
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
  if (activity) lines.push(`What the company does: ${activity}`);
  lines.push(`Amount: ${money || 'not stated'}`);
  lines.push(`Date of the event: ${event.event_date || 'not stated'}`);
  if (event.contract_ref) lines.push(`Contract or notice reference: ${event.contract_ref}`);
  const roleLabel = { lead_investor: 'lead investor', investor: 'investor', customer: 'customer', counterparty: 'counterparty', acquirer: 'acquirer', target: 'target', supplier: 'supplier' };
  for (const p of parties) lines.push(`${roleLabel[p.role] || p.role}: ${p.name}${p.hq_country ? ` (${countryName(p.hq_country)})` : ''}`);
  if (keyFacts.length) lines.push('Further facts:', ...keyFacts.map((k) => `- ${k}`));
  const headlines = [...new Set(sources.filter((s) => s.rank <= 5).flatMap((s) => [s.title_en, s.title_original]).filter(Boolean))];
  if (headlines.length) lines.push('Headlines of the original reports (do not reuse their wording):', ...headlines.map((h) => `- ${h}`));
  lines.push(`Today is ${now.toISOString().slice(0, 10)}.`);
  return lines.join('\n');
}

// Titles of the original reports, for the copying check.
export function sourceTitles(sources) {
  return sources.flatMap((s) => [s.title_en, s.title_original]).filter(Boolean);
}
