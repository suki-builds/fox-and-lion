import test from 'node:test';
import assert from 'node:assert/strict';
import { compactRates, displayCurrency, formatEventAmount, formatMoney, totalRaised } from '../../lib/money.mjs';

const rates = compactRates({
  '2026-10-01': { GBP: 0.8, EUR: 0.9 },
  '2026-12-04': { GBP: 0.75, EUR: 0.85 },
});

test('amounts have one decimal and k, m or b', () => {
  assert.equal(formatMoney(673_500, 'GBP'), '£673.5k');
  assert.equal(formatMoney(140_000_000, 'GBP'), '£140.0m');
  assert.equal(formatMoney(2_000_000_000, 'USD'), '$2.0b');
  assert.equal(formatMoney(999_960, 'EUR'), '€1.0m');
  assert.equal(formatMoney(950, 'USD'), '$950.0');
  assert.equal(formatMoney(null, 'USD'), '');
});

test('UK shows pounds, the rest of Europe euros, everyone else dollars', () => {
  assert.deepEqual(['GB', 'PL', 'NO', 'US', 'KR', null].map(displayCurrency), ['GBP', 'EUR', 'EUR', 'USD', 'USD', 'USD']);
  const item = (country, amount, currency, usd) => ({ country, amount, currency, amount_normalised: usd, event_date: '2026-12-06' });
  assert.equal(formatEventAmount(item('GB', 25_000_000, 'GBP', 33_000_000), rates), '£25.0m');
  assert.equal(formatEventAmount(item('GB', 10_000_000, 'USD', 10_000_000), rates), '£7.5m');
  assert.equal(formatEventAmount(item('PL', 40_000_000, 'PLN', 10_000_000), rates), '€8.5m');
  assert.equal(formatEventAmount(item('US', 10_000_000, 'EUR', 11_000_000), rates), '$11.0m');
  assert.equal(formatEventAmount({ ...item('DE', 100, 'USD', 100), event_date: '2026-11-01', amount_is_ceiling: true }, rates), 'up to €90.0');
  // Without rates, the reported figure is kept and named.
  assert.equal(formatEventAmount(item('PL', 40_000_000, 'PLN', 10_000_000), []), 'PLN 40.0m');
});

test('totals are summed in the display currency', () => {
  const round = (amount, currency, usd) => ({ type: 'funding', country: 'GB', amount, currency, amount_normalised: usd, event_date: '2026-12-06' });
  assert.deepEqual(totalRaised([round(1_000_000, 'GBP', 1_300_000), round(1_000_000, 'USD', 1_000_000)], rates), { amount: 1_750_000, currency: 'GBP', approx: true, rounds: 2 });
});

test('old years keep one rate a month', () => {
  assert.equal(compactRates({ '2020-01-02': {}, '2020-01-03': {}, '2026-01-02': {}, '2026-01-05': {} }).length, 3);
});
