// Exchange rates for the hidden USD value used in sorting, totals and the
// "above EUR 100m" hold. Source: Frankfurter (European Central Bank rates),
// free and keyless. The original currency is always what the site shows.
// Returns null for a currency or date it cannot price, never a guess.

export function createRates({ fetchImpl = fetch, now = new Date(), timeoutMs = 6000 } = {}) {
  const cache = new Map();
  const today = now.toISOString().slice(0, 10);

  async function rate(currency, date) {
    const day = date && date < today ? date : 'latest';
    const key = `${currency}|${day}`;
    if (cache.has(key)) return cache.get(key);
    let value = null;
    try {
      const response = await fetchImpl(`https://api.frankfurter.dev/v1/${day}?base=USD&symbols=${currency}`, { signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok) {
        const perUsd = (await response.json())?.rates?.[currency];
        if (Number.isFinite(perUsd) && perUsd > 0) value = perUsd;
      }
    } catch {}
    cache.set(key, value);
    return value;
  }

  return {
    async toUsd(amount, currency, date) {
      if (!Number.isFinite(amount) || !currency) return null;
      if (currency === 'USD') return amount;
      const perUsd = await rate(currency, date);
      return perUsd ? Math.round(amount / perUsd) : null;
    },
  };
}
