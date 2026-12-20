// Verbatim quotations. The model is asked to copy a short statement from the
// item it reads; this module then checks that the words really are in the
// text and applies the limits, so an invented or reworded "quote" never
// reaches an article. Quotes are never taken from leads (social posts,
// newsletters, tips).
//
// Limits (from the news-article-writer spec):
//   official sources (company or investor releases, government notices):
//     up to two quotes of 40 words or fewer
//   anything else (press reports): at most one phrase of under 15 words,
//     only where the exact wording matters

export const QUOTE_LIMITS = {
  primary: { max: 2, maxWords: 40 },
  relay: { max: 1, maxWords: 14 },
};
const MIN_WORDS = 4;

const COMPARABLE = { '\u2018': "'", '\u2019': "'", '\u201C': '"', '\u201D': '"', '\u00A0': ' ' };

// Same length as the input, so positions found here map back onto the original text.
const comparable = (s) => String(s).replace(/[\u2018\u2019\u201C\u201D\u00A0\s]/g, (c) => COMPARABLE[c] ?? ' ').toLowerCase();

const wordCount = (s) => s.split(/\s+/).filter(Boolean).length;
const trimQuoteMarks = (s) => s.replace(/^[\s"'\u201C\u2018]+|[\s"'\u201D\u2019]+$/g, '');

// A form to compare quotes by: marks and spacing aside, case-insensitive, without end punctuation.
export const quoteKey = (s) => comparable(trimQuoteMarks(String(s))).replace(/\s+/g, ' ').replace(/[.,;:!?]+$/, '').trim();

// quotes: [{ text, speaker }] as the model returned them. sourceText: the text the
// model read. rank: the source's rank (1 to 6). Returns the quotes that pass, with
// their wording taken from the source itself.
export function verifyQuotes(quotes, sourceText, rank) {
  if (!Array.isArray(quotes) || !sourceText || rank > 5) return [];
  const limit = rank <= 2 ? QUOTE_LIMITS.primary : QUOTE_LIMITS.relay;
  const haystack = comparable(sourceText);
  const sameLength = haystack.length === sourceText.length;
  const kept = [];
  const seen = new Set();
  for (const q of quotes) {
    const wanted = comparable(trimQuoteMarks(String(q?.text || ''))).replace(/\s+/g, ' ').replace(/[.,;:!?\s]+$/, '').trim();
    const words = wordCount(wanted);
    if (words < MIN_WORDS || words > limit.maxWords || seen.has(wanted)) continue;
    const at = haystack.indexOf(wanted);
    if (at === -1) continue; // not in the text: dropped, never "corrected"
    seen.add(wanted);
    kept.push({
      text: sameLength ? sourceText.slice(at, at + wanted.length) : trimQuoteMarks(String(q.text)).replace(/\s+/g, ' '),
      speaker: String(q?.speaker || '').slice(0, 120),
    });
    if (kept.length >= limit.max) break;
  }
  return kept;
}
