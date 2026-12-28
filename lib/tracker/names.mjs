// Name handling for company matching, plus the region lists.

const LEGAL_SUFFIXES = new Set([
  'gmbh', 'ag', 'kg', 'ug', 'ltd', 'limited', 'plc', 'inc', 'incorporated', 'corp', 'corporation', 'co', 'company',
  'llc', 'llp', 'lp', 'sa', 'sas', 'sarl', 'srl', 'spa', 'sl', 'bv', 'nv', 'ab', 'as', 'asa', 'oy', 'oyj', 'aps',
  'sro', 'pty', 'pte', 'kk', 'jsc', 'holding', 'holdings', 'group', 'and',
]);

// "Helsing GmbH", "Helsing" and "HELSING, Inc." all give "helsing".
export function nameKey(name) {
  let s = String(name || '')
    .replace(/^[A-Z]{2}_/, '') // some official notices prefix a country code: "FR_Thales Suisse SA"
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/주식회사|株式会社|\(株\)|有限会社|有限公司|股份有限公司/g, ' ')
    .replace(/\bsp\.?\s*z\s*o\.?\s*o\.?/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  const full = s;
  let words = s.split(' ').filter(Boolean);
  while (words.length > 1 && LEGAL_SUFFIXES.has(words[words.length - 1])) words.pop();
  s = words.join(' ');
  return s.length >= 2 ? s : full;
}

export function slugify(name) {
  const s = String(name || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'company';
}

// Dice coefficient over letter pairs, 0..1.
export function similarity(a, b) {
  const x = a.replace(/\s+/g, '');
  const y = b.replace(/\s+/g, '');
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const grams = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) || 0) + 1);
    }
    return m;
  };
  const gx = grams(x);
  const gy = grams(y);
  let overlap = 0;
  for (const [g, n] of gx) overlap += Math.min(n, gy.get(g) || 0);
  return (2 * overlap) / (x.length - 1 + y.length - 1);
}

// True when one key is the other plus extra whole words at the end
// ("shield" / "shield ai"): likely a variant of the same company.
export function isWordPrefix(a, b) {
  if (a === b) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return long.startsWith(`${short} `);
}

// A country or region word on the end of a name marks a branch of one group
// ("Anduril UK", "Thales Australia"). Only these words are used for that: a
// general rule would join different companies such as "Shield" and "Shield AI".
const GEO_SUFFIXES = new Set([
  'uk', 'usa', 'us', 'america', 'americas', 'europe', 'eu', 'germany', 'deutschland', 'france', 'italy', 'spain', 'poland', 'netherlands',
  'sweden', 'norway', 'finland', 'denmark', 'switzerland', 'austria', 'belgium', 'portugal', 'romania', 'ukraine', 'canada', 'australia',
  'japan', 'korea', 'india', 'israel', 'singapore', 'international', 'global',
]);
const GEO_PAIRS = new Set(['united kingdom', 'south korea', 'united states', 'new zealand']);

// "anduril uk" -> "anduril". A name that is only a country word is left alone.
export function stripGeoSuffix(key) {
  const words = String(key || '').split(' ').filter(Boolean);
  if (words.length < 2) return key;
  const lastTwo = words.slice(-2).join(' ');
  if (words.length > 2 && GEO_PAIRS.has(lastTwo)) return words.slice(0, -2).join(' ');
  if (GEO_SUFFIXES.has(words[words.length - 1])) return words.slice(0, -1).join(' ');
  return key;
}

export const firstWord = (key) => key.split(' ')[0] || '';

// "Europe" means geographical Europe including the UK, Norway, Switzerland and
// Ukraine (spec, Coverage). Russia and Belarus are the blocked regions.
// Turkey is not included; add 'TR' here if you want it counted.
export const EUROPE = new Set([
  'AL', 'AD', 'AT', 'BA', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IS', 'IE', 'IT',
  'XK', 'LV', 'LI', 'LT', 'LU', 'MT', 'MD', 'MC', 'ME', 'NL', 'MK', 'NO', 'PL', 'PT', 'RO', 'SM', 'RS', 'SK', 'SI',
  'ES', 'SE', 'CH', 'UA', 'GB', 'VA',
]);
export const BLOCKED = new Set(['RU', 'BY']);
export const isEurope = (code) => !!code && EUROPE.has(code);
export const isBlocked = (code) => !!code && BLOCKED.has(code);
// Companies headquartered here are left off the tracker (editorial choice). Unlike
// BLOCKED, another company's deal with a customer or investor there still shows.
export const EXCLUDED_HQ = new Set(['IN']);
export const isExcludedHq = (code) => !!code && EXCLUDED_HQ.has(code);
