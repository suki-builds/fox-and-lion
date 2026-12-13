// Token and dollar tally for the tracker's Claude calls. A port of
// Defence-Tech-Digest/costs.py; keep the two price tables in step.
// Prices are USD per million tokens. Cache writes cost 1.25x the input price
// and cache reads 0.1x. A model not in the table is counted in tokens but
// reported as unpriced rather than guessed.

export const PRICES = {
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-sonnet-5-5': [2.0, 10.0],
  'claude-sonnet-5': [2.0, 10.0],
  'claude-opus-5-5': [4.0, 20.0],
  'claude-opus-5': [5.0, 25.0],
};
const CACHE_WRITE = 1.25;
const CACHE_READ = 0.1;

// Longest matching id wins, so 'claude-sonnet-5-5' never prices as 'claude-sonnet-5'.
export function priceFor(model) {
  const matches = Object.keys(PRICES).filter((m) => model === m || String(model).startsWith(`${m}-`));
  if (!matches.length) return null;
  return PRICES[matches.sort((a, b) => b.length - a.length)[0]];
}

export class Tally {
  constructor() {
    this.calls = 0;
    this.inputTokens = 0;
    this.outputTokens = 0;
    this.dollars = 0;
    this.unpriced = new Set();
  }

  // usage: the `usage` object of a Messages API response. model: the model that served it.
  record(usage, model) {
    const fresh = usage?.input_tokens || 0;
    const cacheWrite = usage?.cache_creation_input_tokens || 0;
    const cacheRead = usage?.cache_read_input_tokens || 0;
    const out = usage?.output_tokens || 0;
    this.calls += 1;
    this.inputTokens += fresh + cacheWrite + cacheRead;
    this.outputTokens += out;
    const price = priceFor(model);
    if (!price) {
      this.unpriced.add(model);
      return;
    }
    const [inp, outp] = price;
    this.dollars += (fresh * inp + cacheWrite * inp * CACHE_WRITE + cacheRead * inp * CACHE_READ + out * outp) / 1_000_000;
  }
}
