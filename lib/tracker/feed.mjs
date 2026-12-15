import { XMLParser } from 'fast-xml-parser';

// Reads RSS 2.0, RSS 1.0 (RDF) and Atom into a plain list of items. Only the
// headline, link, date and a short plain-text snippet are kept; the snippet
// is cleared after extraction (see 0028_tracker_collect.sql).

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  processEntities: true,
  trimValues: true,
});

const SNIPPET_MAX = 6000;   // read once by extraction, then cleared (see 0028_tracker_collect.sql)

function text(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return text(value[0]);
  if (typeof value === 'object') return text(value['#text'] ?? value['@_href'] ?? '');
  return String(value);
}

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };

export function stripHtml(input) {
  return String(input || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, code) => {
      if (code.startsWith('#x') || code.startsWith('#X')) return String.fromCodePoint(parseInt(code.slice(2), 16));
      if (code.startsWith('#')) return String.fromCodePoint(parseInt(code.slice(1), 10));
      return ENTITIES[m.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function linkOf(entry) {
  const link = entry.link;
  if (Array.isArray(link)) {
    const alt = link.find((l) => l && typeof l === 'object' && (!l['@_rel'] || l['@_rel'] === 'alternate'));
    return text(alt ?? link[0]);
  }
  return text(link) || text(entry.guid);
}

function dateOf(entry) {
  const raw = text(entry.pubDate) || text(entry.published) || text(entry.updated) || text(entry['dc:date']);
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function parseFeed(xml) {
  let doc;
  try {
    doc = parser.parse(xml);
  } catch {
    return [];
  }
  const entries =
    doc?.rss?.channel?.item ?? doc?.['rdf:RDF']?.item ?? doc?.feed?.entry ?? [];
  const list = Array.isArray(entries) ? entries : [entries];
  return list
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => ({
      title: stripHtml(text(entry.title)),
      url: linkOf(entry),
      // The fullest version the feed offers: some give a teaser in description and the whole article in content:encoded.
      snippet: [entry.description, entry.summary, entry['content:encoded'], entry.content]
        .map((v) => stripHtml(text(v)))
        .reduce((best, v) => (v.length > best.length ? v : best), '')
        .slice(0, SNIPPET_MAX),
      outlet: stripHtml(text(entry.source)) || null,
      publishedAt: dateOf(entry),
    }))
    .filter((item) => item.title && item.url);
}
