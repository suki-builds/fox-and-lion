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

Two rules in that guide work differently for these automated articles. First, direct quotes are allowed, but only the ones the record lists under "Quotes you may use" (see below); with none listed, paraphrase what an official or company said and credit them, with no quotation marks. Second, paragraphs may run to as many as four sentences when that keeps the prose connected; avoid a staccato list of one-line facts, and let one sentence lead into the next.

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
- Never mention or credit outlets, reporters or "reports". State facts directly. Never write "reportedly", "according to reports" or "no further details".
- Names: when the record says "Named in the reports as" a branch such as "Anduril UK", write that name in the article, because it is the entity that signed the deal. Do not use the group name instead.
- Quotes: use only quotes listed under "Quotes you may use", never more than are listed, each exactly word for word (you may begin or end the quotation part-way through a statement, but never change, join or reorder words inside the quotation marks), inside double quotation marks, and attribute each to its speaker in the same or the next sentence. Never invent or tidy a quote.
- Money: give amounts in the currency of the record, as £, € or $ where those apply, otherwise the currency code. Write "up to" if the record says the amount is a ceiling. Do not convert currencies. Do not add the amounts of different events.
- Countries: say where a company is based when the record says so. Write "U.S." never "US"; for the United Kingdom write "UK" as an adjective ("a UK company") and "the United Kingdom" as a noun.
- title: the headline, under 60 characters. Name the company and the event.
- description: exactly two sentences, under 150 characters in total. Aim for 120 to 140 characters.
- bullets: one to three, each 25 words or fewer, plain language, no labels. Every bullet must add a fact that is not already in the title or description; never restate them. If no new facts remain, one bullet is enough.
- body: the article, one string per paragraph, paragraphs of one to four sentences. Build it in this order, using the record: (1) the lede, in one or two sentences: who did what, when and how much, with the single most important consequence or detail; (2) the stated reason: if the record lists a quote for it, give that quote word for word in double quotation marks, attributed to its speaker, as in the example; otherwise write it as "The ministry said ..." or "The company said ..." in your own words, with no quotation marks; (3) what the product, system or contract is and what it does; (4) how it is delivered, financed or staged, and who else is involved and in what role; (5) background the record gives about the programme, market or parties, including comparisons or rankings it states; (6) what happens next, if the record says. Leave out a step the record cannot support. No closing comment or summing-up line.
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
import { quoteKey } from './quotes.mjs';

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
  for (const p of parties) lines.push(`${roleLabel[p.role] || p.role}: ${p.name}${p.hq_country ? ` (${countryName(p.hq_country)})` : ''}`);
  if (keyFacts.length) lines.push('Further facts:', ...keyFacts.map((k) => `- ${k}`));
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
