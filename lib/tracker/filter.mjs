// The free filter: decides, with no API call, whether a feed item could be a
// defence funding round or deal. An item must mention funding or deal
// language AND defence language (unless the source is itself defence-only).
// Deliberately generous - the extraction step is the real judge - but it
// removes most of the feed before any token is spent.
//
// Terms are in English plus the main languages of the covered countries.
// Latin-script words match on word boundaries; CJK terms match anywhere.

const LATIN_FUNDING = [
  'raises', 'raised', 'raising', 'funding', 'seed round', 'pre-seed', 'series [a-f]', 'investment', 'invests',
  'invested', 'backed', 'backing', 'venture', 'valuation', 'secures', 'secured', 'grant', 'financing', 'loan',
  'bridge round', 'equity', 'unicorn',
  // Deals
  'contract', 'contracts', 'awarded', 'award', 'wins', 'won', 'order', 'orders', 'partnership', 'memorandum of understanding', 'mou', 'acquires', 'acquired', 'acquisition', 'merger', 'merges',
  'export', 'framework agreement', 'selected', 'deal', 'teams up', 'joint venture',
  // German, French, Spanish, Italian, Polish
  'finanzierung', 'auftrag', 'übernahme', 'investition', 'millionen', 'beteiligung', 'finanzierungsrunde',
  'levée de fonds', 'lève', 'contrat', 'acquisition', 'marché', 'commande', 'rachète',
  'financiación', 'contrato', 'adquiere', 'finanziamento', 'contratto', 'acquisisce', 'finansowanie', 'umowa',
];

const CJK_FUNDING = [
  '투자', '유치', '계약', '수주', '인수', '협약', '공급', '펀딩',
  '資金調達', '出資', '契約', '受注', '買収', '提携', '調達',
  '融资', '融資', '投资', '投資', '合同', '订单', '訂單', '收购', '收購', '合作', '签约', '簽約',
];

const LATIN_DEFENCE = [
  'defence', 'defense', 'military', 'armed forces', 'army', 'navy', 'naval', 'air force', 'drone', 'drones',
  'uav', 'uas', 'counter-uas', 'counter-drone', 'missile', 'missiles', 'munition', 'munitions', 'ammunition',
  'weapon', 'weapons', 'warfare', 'battlefield', 'nato', 'mod', 'dod', 'pentagon', 'dual-use', 'national security',
  'c4isr', 'electronic warfare', 'hypersonic', 'armour', 'armor', 'soldier', 'soldiers', 'sovereign capability',
  'loitering', 'autonomous systems',
  'verteidigung', 'rüstung', 'bundeswehr', 'défense', 'armée', 'defensa', 'difesa', 'obrona',
];

const CJK_DEFENCE = [
  '방위', '국방', '방산', '무기', '군사', '드론', '미사일',
  '防衛', '防衛省', '軍', '武器', 'ドローン', 'ミサイル',
  '国防', '國防', '军工', '軍工', '军事', '軍事', '防务', '防務', '无人机', '無人機', '导弹', '飛彈',
];

function latinRegex(terms) {
  const body = terms.map((t) => t.replace(/[.*+?^${}()|\\]/g, (c) => (c === '[' || c === ']' ? c : `\\${c}`)));
  // `series [a-f]` keeps its character class; everything else is literal.
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${body.join('|')})(?![\\p{L}\\p{N}])`, 'iu');
}

const FUNDING_LATIN = latinRegex(LATIN_FUNDING);
const DEFENCE_LATIN = latinRegex(LATIN_DEFENCE);

function hasAny(text, latin, cjk) {
  return latin.test(text) || cjk.some((term) => text.includes(term));
}

export function hasFundingOrDealTerm(text) {
  return hasAny(text, FUNDING_LATIN, CJK_FUNDING);
}

export function hasDefenceTerm(text) {
  return hasAny(text, DEFENCE_LATIN, CJK_DEFENCE);
}

// { pass, reason } - reason is what the item failed on, for the run log.
export function classifyItem({ title, snippet }, { defenceOnly = false } = {}) {
  const text = `${title || ''} ${snippet || ''}`;
  if (!hasFundingOrDealTerm(text)) return { pass: false, reason: 'no funding or deal term' };
  if (!defenceOnly && !hasDefenceTerm(text)) return { pass: false, reason: 'no defence term' };
  return { pass: true, reason: null };
}
