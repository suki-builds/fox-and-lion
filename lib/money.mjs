import { EUROPE } from './tracker/names.mjs';

// How the tracker shows money: pounds for UK companies, euros for other
// European ones, dollars for everyone else, always as one decimal place with
// k, m or b. An amount already in the right currency is shown as reported;
// any other is converted at the European Central Bank rate for its date.

const SYMBOLS = { GBP: '£', EUR: '€', USD: '$' };

export function displayCurrency(country) {
  if (country === 'GB') return 'GBP';
  return EUROPE.has(country) ? 'EUR' : 'USD';
}

// 140000000, 'GBP' -> '£140.0m'
export function formatMoney(amount, currency) {
  const value = Number(amount);
  if (amount === null || amount === undefined || amount === '' || !Number.isFinite(value)) return '';
  // The next unit up starts where rounding would otherwise give "1000.0".
  const [size, unit] = [[1e9, 'b'], [1e6, 'm'], [1e3, 'k']].find(([s]) => Math.abs(value) >= s * 0.99995) || [1, ''];
  const prefix = SYMBOLS[currency] || (currency ? `${currency} ` : '');
  return `${prefix}${(value / size).toFixed(1)}${unit}`;
}

// Daily rates are only kept from this date; earlier years use one per month.
const DAILY_FROM = '2026-01-01';

// Frankfurter's { date: { GBP, EUR } } (per dollar) -> [[date, GBP, EUR]].
export function compactRates(series) {
  let month = '';
  return Object.keys(series || {}).sort().flatMap((date) => {
    if (date < DAILY_FROM && date.slice(0, 7) === month) return [];
    month = date.slice(0, 7);
    return [[date, series[date].GBP, series[date].EUR]];
  });
}

// The last rate on or before the date (rates are not set at weekends).
function rateOn(rates, date, currency) {
  if (currency === 'USD') return 1;
  if (!rates?.length) return null;
  let row = rates[rates.length - 1];
  if (date) row = rates.findLast((r) => r[0] <= date) || rates[0];
  return row[currency === 'GBP' ? 1 : 2] || null;
}

// The amount to show for an event: { amount, currency, converted }. Without a
// rate the reported figure is kept, labelled with its own currency.
export function displayAmount(event, rates) {
  const { amount, currency, amount_normalised: usd, event_date: date, country } = event;
  if (amount === null || amount === undefined || amount === '') return null;
  const target = displayCurrency(country);
  if (!currency || currency === target) return { amount: Number(amount), currency, converted: false };
  const dollars = currency === 'USD' ? Number(amount) : usd == null ? null : Number(usd);
  const rate = rateOn(rates, date, target);
  if (dollars === null || !rate) return { amount: Number(amount), currency, converted: false };
  return { amount: dollars * rate, currency: target, converted: true };
}

// "up to" is added where the source gave a ceiling rather than a value paid.
// Returns '' when there is no amount.
export function formatEventAmount(event, rates) {
  const shown = displayAmount(event, rates);
  if (!shown) return '';
  const text = formatMoney(shown.amount, shown.currency);
  return text && event.amount_is_ceiling ? `up to ${text}` : text;
}

// "Total raised": every funding round with an amount, in the company's display
// currency, marked approximate if anything was converted. Ceiling amounts are
// never counted, and null means there is nothing that can be totalled.
export function totalRaised(events, rates) {
  const rounds = events.filter(
    (e) => e.type === 'funding' && e.amount !== null && e.amount !== undefined && !e.amount_is_ceiling
  );
  if (rounds.length === 0) return null;
  const shown = rounds.map((e) => displayAmount(e, rates));
  const { currency } = shown[0];
  if (shown.some((s) => s.currency !== currency)) return null;
  return { amount: shown.reduce((sum, s) => sum + s.amount, 0), currency, approx: shown.some((s) => s.converted), rounds: rounds.length };
}
