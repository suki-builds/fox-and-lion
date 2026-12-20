import { parseCsvResponse } from './csv.mjs';
import { nameKey } from './names.mjs';

// Loads the sanctions lists the spec names: the UK list, the US lists (OFAC
// and the BIS Entity List) and the EU list. Company names only (people,
// ships and aircraft are skipped), one row per name or alias, with the
// countries given for the entity where the list gives them. Each call
// refreshes the one list that is most overdue. No API tokens are used.

export const LISTS = {
  uk: { url: 'https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.csv', minEntries: 500 },
  eu: { url: 'https://webgate.ec.europa.eu/fsd/fsf/public/files/csvFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw', minEntries: 500 },
  // One download covers both US lists; it is split by the "source" column.
  ofac: { url: 'https://data.trade.gov/downloadable_consolidated_screening_list/v1/consolidated.csv', minEntries: 1000 },
  bis: { url: 'https://data.trade.gov/downloadable_consolidated_screening_list/v1/consolidated.csv', minEntries: 500 },
};

export const DEFAULTS = {
  refreshAfterHours: 20,
  fetchTimeoutMs: 40_000,
  shrinkLimit: 0.5,    // refuse a new list smaller than this share of the old one
  batchSize: 1000,
};

// English country name -> ISO code, for the UK list (which gives names).
const NAME_TO_ISO = (() => {
  const map = new Map();
  try {
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      const n = names.of(code);
      if (n && n !== code) map.set(n.toLowerCase(), code);
    }
  } catch {}
  const extra = {
    'russian federation': 'RU', 'iran (islamic republic of)': 'IR', 'syrian arab republic': 'SY', 'korea, north': 'KP',
    "democratic people's republic of korea": 'KP', 'democratic republic of the congo': 'CD', 'burma': 'MM', 'united arab emirates': 'AE',
    'uk': 'GB', 'united kingdom': 'GB', 'usa': 'US', 'united states of america': 'US', 'turkiye': 'TR', 'türkiye': 'TR', 'belarus': 'BY',
    'hong kong': 'HK', 'macau': 'MO', 'taiwan': 'TW', 'north korea': 'KP', 'south korea': 'KR', 'china': 'CN', 'russia': 'RU',
  };
  for (const [k, v] of Object.entries(extra)) map.set(k, v);
  return map;
})();
export const countryCode = (name) => NAME_TO_ISO.get(String(name || '').trim().toLowerCase()) || null;

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// Each collector reads rows one at a time (the first matching row is the
// header) and returns { entries } at the end. entries: { name, countries }.
function indexer() {
  let idx = null;
  return {
    // True once the header has been read and the row is data. The header row
    // itself (and anything before it, like the UK list's title line) is skipped.
    header(row, mustHave) {
      if (idx) return true;
      const cols = row.map((c) => c.replace(/^\uFEFF/, '').trim());
      if (cols.includes(mustHave)) idx = Object.fromEntries(cols.map((c, i) => [c, i]));
      return false;
    },
    get: (row, col) => (idx && idx[col] !== undefined ? row[idx[col]] || '' : ''),
  };
}

function ukCollector() {
  const ix = indexer();
  const byId = new Map(); // designation id -> { names:Set, countries:Set }
  return {
    delimiter: ',',
    onRow(row) {
      if (!ix.header(row, 'Unique ID')) return;
      if (ix.get(row, 'Designation Type') !== 'Entity') return;
      const id = ix.get(row, 'Unique ID');
      const d = byId.get(id) || { names: new Set(), countries: new Set() };
      for (const col of ['Name 6', 'Name non-latin script']) {
        const n = clean(ix.get(row, col));
        if (n) d.names.add(n);
      }
      const c = countryCode(ix.get(row, 'Address Country'));
      if (c) d.countries.add(c);
      byId.set(id, d);
    },
    entries: () => [...byId.values()].flatMap((d) => [...d.names].map((name) => ({ name, countries: [...d.countries] }))),
  };
}

function euCollector() {
  const ix = indexer();
  const byId = new Map();
  return {
    delimiter: ';',
    onRow(row) {
      if (!ix.header(row, 'Entity_LogicalId')) return;
      if (ix.get(row, 'Entity_SubjectType_ClassificationCode') === 'person') return;
      const id = ix.get(row, 'Entity_LogicalId');
      const d = byId.get(id) || { names: new Set(), countries: new Set() };
      const n = clean(ix.get(row, 'NameAlias_WholeName'));
      if (n) d.names.add(n);
      const c = clean(ix.get(row, 'Address_CountryIso2Code')).toUpperCase();
      if (/^[A-Z]{2}$/.test(c)) d.countries.add(c);
      byId.set(id, d);
    },
    entries: () => [...byId.values()].flatMap((d) => [...d.names].map((name) => ({ name, countries: [...d.countries] }))),
  };
}

// The US consolidated list. `kind` picks the part: Treasury lists (type
// Entity only) for ofac, the BIS Entity List for bis.
function cslCollector(kind) {
  const ix = indexer();
  const entries = [];
  return {
    delimiter: ',',
    onRow(row) {
      if (!ix.header(row, 'source')) return;
      const source = ix.get(row, 'source');
      if (kind === 'ofac' && !(source.endsWith('- Treasury Department') && ix.get(row, 'type') === 'Entity')) return;
      if (kind === 'bis' && !source.startsWith('Entity List (EL)')) return;
      const countries = new Set();
      for (const address of ix.get(row, 'addresses').split(';')) {
        const m = address.trim().match(/,\s*([A-Z]{2})$/);
        if (m) countries.add(m[1]);
      }
      const names = [ix.get(row, 'name'), ...ix.get(row, 'alt_names').split(';')].map(clean).filter(Boolean);
      for (const name of new Set(names)) entries.push({ name, countries: [...countries] });
    },
    entries: () => entries,
  };
}

const COLLECTORS = { uk: ukCollector, eu: euCollector, ofac: () => cslCollector('ofac'), bis: () => cslCollector('bis') };

// Downloads one list and returns its rows, ready to store.
export async function fetchList(listName, { fetchImpl = fetch, fetchTimeoutMs = DEFAULTS.fetchTimeoutMs } = {}) {
  const list = LISTS[listName];
  const collector = COLLECTORS[listName]();
  // "fetch failed" on its own says nothing: report the underlying cause, and try once more after a short pause.
  const attempt = () => fetchImpl(list.url, {
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; FoxAndLionTracker/0.1; +https://foxandlion.pub/methodology)', accept: 'text/csv,*/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(fetchTimeoutMs),
    cache: 'no-store',
  });
  let response;
  try {
    try {
      response = await attempt();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      response = await attempt();
    }
  } catch (error) {
    const cause = error?.cause?.code || error?.cause?.message || error?.name;
    throw new Error(`${error?.message || 'fetch failed'}${cause ? ` (${cause})` : ''}`);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  await parseCsvResponse(response, { delimiter: collector.delimiter, onRow: collector.onRow });

  const seen = new Set();
  const rows = [];
  for (const e of collector.entries()) {
    const key = nameKey(e.name);
    if (!key || key.length < 3) continue;
    const dedupe = `${key}|${e.countries.slice().sort().join(',')}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    rows.push({ list_name: listName, name: e.name.slice(0, 300), name_key: key, countries: e.countries });
  }
  return rows;
}

// Refreshes whichever list is most overdue. store: see lib/tracker/store.mjs.
export async function runSanctions({ store, fetchImpl = fetch, now = new Date(), options = {} } = {}) {
  const config = { ...DEFAULTS, ...options };
  const states = await store.getSanctionsStates();
  // `only` forces one list (for a manual refresh); otherwise the most overdue one goes.
  const due = Object.keys(LISTS)
    .filter((name) => !config.only || name === config.only)
    .map((name) => ({ name, at: states[name]?.last_refreshed_at ? new Date(states[name].last_refreshed_at).getTime() : 0 }))
    .filter((l) => config.only || now.getTime() - l.at > config.refreshAfterHours * 3_600_000)
    .sort((a, b) => a.at - b.at)[0];
  if (!due) return { refreshed: null, note: 'all lists are up to date' };

  const name = due.name;
  try {
    const rows = await fetchList(name, { fetchImpl, fetchTimeoutMs: config.fetchTimeoutMs });
    const previous = states[name]?.entry_count || 0;
    if (rows.length < LISTS[name].minEntries) throw new Error(`only ${rows.length} entries parsed (expected at least ${LISTS[name].minEntries}); list kept as it was`);
    if (previous && rows.length < previous * config.shrinkLimit) throw new Error(`list shrank from ${previous} to ${rows.length}; kept the old one`);

    await store.replaceSanctions(name, rows, now, config.batchSize);
    await store.saveSanctionsState(name, { ok: true, count: rows.length, now });
    const sweep = await store.sweepSanctions();
    return { refreshed: name, entries: rows.length, previous, ...sweep };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 300);
    await store.saveSanctionsState(name, { ok: false, error: message, now }).catch(() => {});
    return { refreshed: null, failed: name, error: message };
  }
}
