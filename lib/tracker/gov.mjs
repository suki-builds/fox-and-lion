import { nameKey } from './names.mjs';

// Government notice feeds: UK Contracts Finder (OCDS API) and EU TED (the
// official search API). Both are public, keyless and official, and give
// structured data, so the company, buyer, value, date and notice number are
// taken as they stand (no model reads them). Claude is asked only whether the
// supplier is a defence-tech company, and for a one-line description.
//
// Not covered: U.S. DoD daily contract announcements (the page blocks automated
// requests, so they are not read), SAM.gov (needs a free API key) and
// USAspending (lagged, and amounts are cumulative per award, which would give
// wrong events).

const USER_AGENT = 'Mozilla/5.0 (compatible; FoxAndLionTracker/0.1; +https://foxandlion.pub/methodology)';
const DAY = 86_400_000;

export const GOV_DEFAULTS = {
  maxPages: 15,          // Contracts Finder is newest first and gives about 100 releases a day, 100 to a page
  fetchTimeoutMs: 10_000,
  maxAgeDays: 10,        // first run looks back this far
  overlapDays: 1,        // later runs re-read this much; duplicates are ignored by URL
};

// Official notices sometimes prefix a supplier with a country code ("FR_Thales Suisse SA").
const supplierName = (name) => String(name || '').replace(/^[A-Z]{2}_/, '').trim();
const dateOnly = (v) => (v ? String(v).slice(0, 10) : null);
const money = (n, cur) => (n == null || !cur ? 'not stated' : `${cur} ${Number(n).toLocaleString('en-GB')}`);

// ---- Contracts Finder ----------------------------------------------------

// Military CPV divisions (weapons, military vehicles, warships, aircraft and
// electronics) and defence services, or a defence buyer. CPV 35 as a whole also
// covers alarms and police kit, so it is not used on its own.
const MILITARY_CPV = /^(35[3-7]|75220)/;
const DEFENCE_BUYER = /\b(ministry of defence|defence equipment|defence science|defence infrastructure|defence digital|defence electronics|joint forces command|strategic command|royal navy|british army|royal air force|armed forces|dstl|dio)\b/i;

export function isDefenceRelease(release) {
  const cpv = release.tender?.classification?.id || '';
  return MILITARY_CPV.test(cpv) || DEFENCE_BUYER.test(release.buyer?.name || '');
}

// One row per supplier of each award in an OCDS release.
export function contractsFinderRows(release, now) {
  const rows = [];
  const tender = release.tender || {};
  const method = `${tender.procurementMethodDetails || ''}`;
  const framework = /framework/i.test(method) && !/call-?off/i.test(method);
  for (const award of release.awards || []) {
    const suppliers = (award.suppliers || []).filter((s) => s.name);
    const noticeUrl = award.documents?.find((d) => d.url)?.url || `https://www.contractsfinder.service.gov.uk/Notice/${tender.id || release.id}`;
    suppliers.forEach((supplier, i) => {
      const value = award.value?.amount != null && suppliers.length === 1 ? award.value : null;   // a joint award's value is not one supplier's
      const structured = {
        supplier: supplierName(supplier.name), buyer: release.buyer?.name || null, buyerCountry: 'GB',
        amount: value ? Number(value.amount) : null, currency: value?.currency || null, ceiling: !!value && framework,
        subtype: framework ? 'framework_agreement' : 'contract',
        date: dateOnly(award.date || award.datePublished || release.date), contractRef: tender.id || null,
      };
      rows.push({
        url: `${noticeUrl}#s${i + 1}`,
        title_original: (tender.title || 'Contract award').slice(0, 300),
        title_en: null, outlet: 'Contracts Finder', platform: null, rank: 2,
        published_at: award.datePublished || release.date || now.toISOString(), fetched_at: now.toISOString(), status: 'new',
        snippet: [
          'Official UK contract award notice.', `Buyer: ${release.buyer?.name || 'unknown'}.`, `Supplier: ${supplier.name}.`,
          `Title: ${tender.title || ''}.`, tender.description ? `Description: ${String(tender.description).slice(0, 500)}` : '',
          `Value: ${money(structured.amount, structured.currency)}${structured.ceiling ? ' (framework maximum)' : ''}.`,
          tender.classification?.description ? `Category: ${tender.classification.description}.` : '',
        ].filter(Boolean).join(' '),
        extracted_facts: { structured },
        lead_expires_at: null,
      });
    });
  }
  return rows;
}

// Fetches awards published since `since` (a Date), following the API's own
// paging up to maxPages. Returns { rows, newest, complete }.
export async function pollContractsFinder({ since, now, until = now, fetchImpl = fetch, config = GOV_DEFAULTS }) {
  let url = `https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search?publishedFrom=${dateOnly(since.toISOString())}&publishedTo=${dateOnly(until.toISOString())}&stages=award`;
  const rows = [];
  let newest = null;
  let pages = 0;
  while (url && pages < config.maxPages) {
    const response = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/json' }, signal: AbortSignal.timeout(config.fetchTimeoutMs), cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json();
    for (const release of body.releases || []) {
      if (release.date && (!newest || release.date > newest)) newest = release.date;
      if (isDefenceRelease(release)) rows.push(...contractsFinderRows(release, now));
    }
    url = body.links?.next || null;
    pages += 1;
  }
  return { rows, newest, complete: !url };
}

// ---- TED -----------------------------------------------------------------

const ISO3 = {
  ALB: 'AL', AND: 'AD', AUT: 'AT', BIH: 'BA', BEL: 'BE', BGR: 'BG', HRV: 'HR', CYP: 'CY', CZE: 'CZ', DNK: 'DK', EST: 'EE', FIN: 'FI', FRA: 'FR',
  DEU: 'DE', GRC: 'GR', HUN: 'HU', ISL: 'IS', IRL: 'IE', ITA: 'IT', LVA: 'LV', LIE: 'LI', LTU: 'LT', LUX: 'LU', MLT: 'MT', MDA: 'MD', MCO: 'MC',
  MNE: 'ME', NLD: 'NL', MKD: 'MK', NOR: 'NO', POL: 'PL', PRT: 'PT', ROU: 'RO', SRB: 'RS', SVK: 'SK', SVN: 'SI', ESP: 'ES', SWE: 'SE', CHE: 'CH',
  UKR: 'UA', GBR: 'GB', USA: 'US', CAN: 'CA', JPN: 'JP', KOR: 'KR', CHN: 'CN', TWN: 'TW', TUR: 'TR',
};
export const iso2 = (code) => ISO3[String(code || '').toUpperCase()] || null;

const TED_FIELDS = ['notice-title', 'publication-date', 'buyer-name', 'organisation-country-buyer', 'organisation-name-tenderer', 'total-value', 'total-value-cur', 'result-value-notice', 'contract-conclusion-date', 'main-activity'];

const firstText = (value) => {
  if (!value) return '';
  if (Array.isArray(value)) return firstText(value[0]);
  if (typeof value === 'object') return firstText(value.eng || Object.values(value)[0]);
  return String(value);
};
const names = (value) => {
  if (!value || typeof value !== 'object') return [];
  const list = Array.isArray(value) ? value : value.eng || Object.values(value)[0] || [];
  return [...new Set((Array.isArray(list) ? list : [list]).map((n) => String(n).trim()).filter(Boolean))];
};

// One row per winner named on a TED award notice.
export function tedRows(notice, now) {
  const winners = names(notice['organisation-name-tenderer']);
  const number = notice['publication-number'];
  if (!number || winners.length === 0) return [];
  const buyer = names(notice['buyer-name'])[0] || null;
  const title = firstText(notice['notice-title']);
  const total = notice['total-value'] ?? notice['result-value-notice'];
  const currency = firstText(notice['total-value-cur']);
  const value = winners.length === 1 && total != null && Number.isFinite(Number(total)) && /^[A-Z]{3}$/.test(currency) ? { amount: Number(total), currency } : null;
  const published = dateOnly(notice['publication-date']);
  const base = `https://ted.europa.eu/en/notice/-/detail/${number}`;
  return winners.slice(0, 10).map((supplier, i) => {
    const structured = {
      supplier: supplierName(supplier), buyer, buyerCountry: iso2(firstText(notice['organisation-country-buyer'])),
      amount: value ? value.amount : null, currency: value ? value.currency : null, ceiling: false, subtype: 'contract',
      date: dateOnly(firstText(notice['contract-conclusion-date'])) || published, contractRef: number,
    };
    return {
      url: `${base}#w${i + 1}`,
      title_original: title.slice(0, 300) || 'Contract award notice', title_en: null, outlet: 'TED', platform: null, rank: 2,
      published_at: published ? `${published}T00:00:00Z` : now.toISOString(), fetched_at: now.toISOString(), status: 'new',
      snippet: [
        'Official EU contract award notice (defence buyer).', `Buyer: ${buyer || 'unknown'}.`, `Supplier: ${supplier}.`,
        `Title: ${title}.`, `Value: ${money(structured.amount, structured.currency)}.`,
      ].join(' '),
      extracted_facts: { structured },
      lead_expires_at: null,
    };
  });
}

export async function pollTed({ since, until = null, fetchImpl = fetch, now, config = GOV_DEFAULTS }) {
  const from = dateOnly(since.toISOString()).replace(/-/g, '');
  const upTo = until ? ` AND publication-date<=${dateOnly(until.toISOString()).replace(/-/g, '')}` : '';
  const rows = [];
  let newest = null;
  let complete = false;
  for (let page = 1; page <= config.maxPages; page++) {
    const response = await fetchImpl('https://api.ted.europa.eu/v3/notices/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': USER_AGENT },
      body: JSON.stringify({ query: `notice-type=can-standard AND main-activity=defence AND publication-date>=${from}${upTo}`, fields: TED_FIELDS, limit: 100, page, scope: 'ALL' }),
      signal: AbortSignal.timeout(config.fetchTimeoutMs), cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json();
    const notices = body.notices || [];
    for (const n of notices) {
      const d = dateOnly(n['publication-date']);
      if (d && (!newest || d > newest)) newest = d;
      rows.push(...tedRows(n, now));
    }
    if (notices.length < 100) { complete = true; break; }
  }
  return { rows, newest, complete };
}

// ---- Putting the notice and the model's judgement together -----------------

// `raw` is the model's answer for the item (only its relevance, description and
// headline are used). Returns the facts for an official notice, or null when the
// supplier is out of scope.
export function mergeStructured(structured, raw) {
  const relevance = ['core_defence_tech', 'prime_or_contractor'].includes(raw?.relevance) ? raw.relevance : 'out_of_scope';
  if (relevance === 'out_of_scope') return null;
  const parties = [];
  if (structured.buyer) parties.push({ name: structured.buyer, role: 'customer', country: structured.buyerCountry || null });
  for (const p of Array.isArray(raw?.parties) ? raw.parties : []) {
    if (p?.name && p.role && !parties.some((x) => nameKey(x.name) === nameKey(p.name))) parties.push(p);
  }
  return {
    is_event: true,
    event_type: 'deal',
    subtype: structured.subtype,
    company: { name: structured.supplier, country: raw?.company?.country || null },
    relevance,
    amount: structured.amount,
    currency: structured.currency,
    amount_is_ceiling: !!structured.ceiling,
    event_date: structured.date,
    contract_ref: structured.contractRef,
    parties,
    company_activity: raw?.company_activity || null,
    key_facts: Array.isArray(raw?.key_facts) ? raw.key_facts : [],
    headline_en: String(raw?.headline_en || '').trim() || `${structured.supplier} awarded contract`,
    // The figures come from an official notice; the model only judged the company.
    confidence: Math.max(0.9, Number(raw?.confidence) || 0),
    needs_full_text: false,
  };
}

export const sinceFor = (cursor, now, config = GOV_DEFAULTS) =>
  cursor ? new Date(new Date(cursor).getTime() - config.overlapDays * DAY) : new Date(now.getTime() - config.maxAgeDays * DAY);
