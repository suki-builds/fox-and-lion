// Mechanical checks for the Fox and Lion news rules. A port of
// Defence-Tech-Digest/style_check.py: keep the two in step. Pure functions, no
// API calls. Each check returns human-readable violations, which are fed
// back to the model on the repair call, so they say what is wrong and quote
// the offending text.

export const TITLE_MAX_CHARS = 59;          // "under 60 characters"
export const DESCRIPTION_MAX_CHARS = 149;   // "under 150 characters"
const DESCRIPTION_SENTENCES = 2;
const MAX_BULLETS = 3;
const BULLET_MAX_WORDS = 25;
const BODY_MAX_WORDS = 300;
const OVERLAP_WORDS = 8;      // this many consecutive words shared with a source = copied
const MIN_ORDINARY_WORDS = 3; // names and titles in a shared run do not count as copying

const STOPWORDS = new Set('a an the of and or to in on for at by with from as into its their his her is was are were be been has have had will would that this which who'.split(' '));
const TITLE_WORDS = new Set('chief scientific adviser advisor secretary minister deputy general director head officer executive chair chairman president vice state commander staff'.split(' '));

const CONTRACTION = /\b\w+n[’']t\b|\b\w+[’'](?:re|ve|ll|d|m)\b|\b(?:it|that|there|here|what|who|where|let|he|she)[’']s\b/gi;
const BARE_US = /\bUS\b(?!\.)/;
const THINK_TANK = /\bthink[- ]?tanks?\b/i;
const NOT_A_BUT_B = /\b(?:is|was|are|were)\s+not\b[^.;!?]*?,\s*(?:it|this|that|they)\s+(?:is|was|are|were)\b/i;
const AMERICAN_SPELLINGS = new RegExp(
  '\\b(?:' +
  '(?:organi|recogni|priori|moderni|militari|authori|characteri|emphasi|reali|standardi|maximi|minimi|optimi|mobili|stabili|digiti|subsidi|petroli)z\\w*' +
  '|\\w+yz(?:e|es|ed|ing)' +
  '|defense|offense|centers?|centered|colors?|colored|favors?|favored|favorable' +
  '|honors?|honored|labor|armor|armored|harbors?|maneuvers?|fueled|fueling' +
  '|traveled|traveling|catalog|programs?' +
  ')\\b', 'g');
const PROGRAM_OK_BEFORE = /(?:computer|software)\s+$/i;
const META_REFERENCE = /\breportedly\b|\baccording to (?:the )?(?:reports?|reporting|media|coverage)\b|\bit (?:was|has been|is) reported\b|\bno further details?\b/gi;
const QUOTED_SPAN = /[“"][^”"]+[”"]|‘[^’]+’/g;
const MIN_FOREIGN_QUOTE = 15; // a shorter quoted phrase is treated as scare quotes, not a quotation
const ABBREVIATIONS = /\b(?:U\.S|U\.K|Mr|Mrs|Ms|Dr|No|St|Gen|Lt|Col|Adm|Capt|approx|vs|e\.g|i\.e)\./g;
const SENTENCE_END = /[.!?](?=["'’”)]*(?:\s|$))/g;

const words = (text) => text.toLowerCase().match(/[a-z0-9]+(?:['’][a-z]+)?/g) || [];

export function countSentences(text) {
  const masked = text.trim().replace(ABBREVIATIONS, (m) => `${m.slice(0, -1)}_`);
  return (masked.match(SENTENCE_END) || []).length;
}

function americanSpellings(text) {
  const found = [];
  for (const m of text.matchAll(AMERICAN_SPELLINGS)) {
    if (m[0].startsWith('program') && PROGRAM_OK_BEFORE.test(text.slice(0, m.index))) continue;
    found.push(m[0]);
  }
  return found;
}

export function checkText(label, text) {
  const problems = [];
  for (const m of text.matchAll(CONTRACTION)) problems.push(`${label}: contraction "${m[0]}" - write it out in full.`);
  if (text.includes('—')) problems.push(`${label}: contains an em dash (—). Em dashes are not allowed.`);
  if (text.includes('–')) problems.push(`${label}: contains an en dash (–). In news, avoid en dashes; rephrase.`);
  if (BARE_US.test(text)) problems.push(`${label}: write "U.S." not "US".`);
  if (THINK_TANK.test(text)) problems.push(`${label}: never use "think tank".`);
  const nab = text.match(NOT_A_BUT_B);
  if (nab) problems.push(`${label}: avoid the "it is not A, it is B" construction ("${nab[0]}").`);
  for (const w of americanSpellings(text)) problems.push(`${label}: American spelling "${w}" - use the British form.`);
  for (const m of text.matchAll(META_REFERENCE)) problems.push(`${label}: "${m[0]}" refers to sources or missing detail - state facts directly or leave it out.`);
  return problems;
}

const isOrdinary = (word) => /^[a-z]/.test(word) && !STOPWORDS.has(word.toLowerCase()) && !TITLE_WORDS.has(word.toLowerCase());

// Runs of `n`+ consecutive words in `text` that also appear in a source,
// ignoring runs that are mostly names and titles.
export function findCopiedPhrases(text, sourceTexts, n = OVERLAP_WORDS) {
  const grams = new Set();
  for (const src of sourceTexts) {
    const w = words(src);
    for (let i = 0; i + n <= w.length; i++) grams.add(w.slice(i, i + n).join(' '));
  }
  const original = text.match(/[A-Za-z0-9]+(?:['’][A-Za-z]+)?/g) || [];
  const w = original.map((o) => o.toLowerCase());
  const has = (from, to) => grams.has(w.slice(from, to).join(' '));
  const copied = [];
  let i = 0;
  while (i <= w.length - n) {
    if (has(i, i + n)) {
      let j = i + n;
      while (j < w.length && has(j - n + 1, j + 1)) j += 1;
      if (original.slice(i, j).filter(isOrdinary).length >= MIN_ORDINARY_WORDS) copied.push(w.slice(i, j).join(' '));
      i = j;
    } else i += 1;
  }
  return copied;
}

// Quoted passages that are on the allowed list are taken out before the style rules run (the house style
// applies outside verbatim quotes); any other quotation of real length is reported.
const quoteForm = (s) => String(s).replace(/[\u2018\u2019\u201C\u201D]/g, (c) => ({ '\u2018': "'", '\u2019': "'", '\u201C': '"', '\u201D': '"' }[c])).replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').replace(/[.,;:!?]+$/, '').trim().toLowerCase();
function maskQuotes(text, allowed) {
  const foreign = [];
  const masked = text.replace(QUOTED_SPAN, (span) => {
    const inner = span.slice(1, -1);
    const form = quoteForm(inner);
    // The whole quote, or a stretch of it (the writer may start or stop part-way through a statement).
    if (allowed.has(form) || (form.split(' ').length >= 3 && [...allowed].some((a) => ` ${a} `.includes(` ${form} `)))) return ' ';
    if (inner.length >= MIN_FOREIGN_QUOTE) foreign.push(span);
    return span;
  });
  return { masked, foreign };
}

// All news rules for one story. Returns a list of violations (empty = clean).
// options.quotes: the verbatim quotes the writer was given and may use.
export function checkStory({ title, description, bullets, body = [] }, sourceTexts = [], { quotes = [] } = {}) {
  const allowed = new Set(quotes.map(quoteForm));
  const problems = [];
  if (title.length > TITLE_MAX_CHARS) problems.push(`Title is ${title.length} characters; it must be under 60.`);
  if (description.length > DESCRIPTION_MAX_CHARS) problems.push(`Description is ${description.length} characters; it must be under 150.`);
  const n = countSentences(description);
  if (n !== DESCRIPTION_SENTENCES) problems.push(`Description has ${n} sentence(s); it must have exactly two.`);
  if (bullets.length < 1 || bullets.length > MAX_BULLETS) problems.push(`There are ${bullets.length} bullets; there must be one to three.`);
  bullets.forEach((b, i) => {
    const count = b.split(/\s+/).filter(Boolean).length;
    if (count > BULLET_MAX_WORDS) problems.push(`Bullet ${i + 1} is ${count} words; the maximum is 25.`);
  });
  const bodyWords = body.reduce((sum, p) => sum + p.split(/\s+/).filter(Boolean).length, 0);
  if (bodyWords > BODY_MAX_WORDS) problems.push(`The body is ${bodyWords} words; the maximum is 300.`);
  if (body.length === 0) problems.push('The body is empty.');

  const parts = [['Title', title], ['Description', description], ...bullets.map((b, i) => [`Bullet ${i + 1}`, b]), ...body.map((p, i) => [`Body paragraph ${i + 1}`, p])];
  const maskedParts = [];
  for (const [label, text] of parts) {
    const { masked, foreign } = maskQuotes(text, allowed);
    maskedParts.push(masked);
    problems.push(...checkText(label, masked));
    for (const f of foreign) problems.push(`${label}: direct quote ${f} is not one of the supplied quotes - paraphrase it and credit the speaker.`);
  }
  for (const part of maskedParts) {
    for (const phrase of findCopiedPhrases(part, sourceTexts)) problems.push(`Copied wording from a source: "${phrase}". Rewrite it in our own words.`);
  }
  return problems;
}
