// A minimal Anthropic Messages API client (plain fetch, no SDK dependency).
// The model is forced to answer through one tool, so the reply is structured
// JSON rather than text to be parsed.

export class ClaudeError extends Error {
  constructor(message, { status = 0, transient = false, fatal = false } = {}) {
    super(message);
    this.status = status;
    this.transient = transient; // worth retrying later (rate limit, overload, network)
    this.fatal = fatal;         // retrying will not help until someone acts (bad key, no credit)
  }
}

// toolChoice: 'force' makes the model answer through the tool (works on Haiku
// 5.5); 'auto' leaves the choice to the model (the only form Sonnet 5.5, Opus 5.5
// and the Fable and Mythos models accept: a forced choice is a 400 there).
// A forced request refused for that reason is retried once with 'auto'.
// effort sets how much the model thinks ('low' keeps article writing cheap).
export function createClaude({ apiKey, fetchImpl = fetch, timeoutMs = 30_000 } = {}) {
  async function send({ model, system, user, tool, maxTokens, toolChoice, effort }) {
    let response;
    try {
      response = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          // Cached when the prompt is long enough to qualify; ignored otherwise.
          system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: user }],
          tools: [tool],
          tool_choice: toolChoice === 'force' ? { type: 'tool', name: tool.name } : { type: 'auto' },
          ...(effort ? { output_config: { effort } } : {}),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new ClaudeError(`network: ${error?.message || error}`, { transient: true });
    }

    if (!response.ok) {
      let detail = '';
      try {
        detail = (await response.json())?.error?.message || '';
      } catch {}
      const message = `HTTP ${response.status}${detail ? `: ${detail}` : ''}`.slice(0, 300);
      const status = response.status;
      const fatal = status === 401 || status === 403 || (status === 400 && /credit|billing/i.test(detail));
      const error = new ClaudeError(message, { status, transient: status === 429 || status === 529 || status >= 500, fatal });
      error.toolChoiceRejected = status === 400 && /tool_choice/i.test(detail);
      throw error;
    }

    const body = await response.json();
    const block = (body.content || []).find((b) => b.type === 'tool_use' && b.name === tool.name);
    if (!block) {
      const why = body.stop_reason === 'refusal' ? 'the model declined the request' : body.stop_reason === 'max_tokens' ? 'ran out of tokens before answering' : 'no tool call in reply';
      throw new ClaudeError(why, { status: 200 });
    }
    return { input: block.input, usage: body.usage, model: body.model || model, stopReason: body.stop_reason };
  }

  return {
    // Returns { input, usage, model } where `input` is the tool call's arguments.
    async callTool({ model, system, user, tool, maxTokens = 700, toolChoice = 'force', effort }) {
      try {
        return await send({ model, system, user, tool, maxTokens, toolChoice, effort });
      } catch (error) {
        if (toolChoice === 'force' && error.toolChoiceRejected) return send({ model, system, user, tool, maxTokens, toolChoice: 'auto', effort });
        throw error;
      }
    },
  };
}
