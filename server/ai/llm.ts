/**
 * The one place the app talks to a language model. Everything else depends
 * on the small `Llm` interface, so tests (and the e2e fake) can stand in.
 */
export interface LlmRequest {
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  /** Let the model search the web (slower; used by the nightly verifier and generator). */
  webSearch?: boolean;
  timeoutMs: number;
}

export interface Llm {
  complete(req: LlmRequest): Promise<string>;
}

export const DEFAULT_JUDGE_MODEL = 'claude-haiku-5-5';
export const DEFAULT_RESEARCH_MODEL = 'claude-sonnet-5-5';

export function anthropicLlm(apiKey: string, fetchImpl: typeof fetch = fetch): Llm {
  return {
    async complete(req) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), req.timeoutMs);
      try {
        const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          signal: ac.signal,
          headers: {
            'content-type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: req.model,
            max_tokens: req.maxTokens,
            system: req.system,
            messages: [{ role: 'user', content: req.user }],
            ...(req.webSearch ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 6 }] } : {}),
          }),
        });
        if (!res.ok) throw new Error(`Anthropic API responded ${res.status}: ${(await res.text()).slice(0, 300)}`);
        const data = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
        // With web search the reply interleaves tool blocks; the answer is the text.
        return (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n');
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Pull the last JSON object out of a model reply (tolerates fences and prose). */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/g, '');
  for (let end = cleaned.lastIndexOf('}'); end > 0; end = cleaned.lastIndexOf('}', end - 1)) {
    let depth = 0;
    for (let i = end; i >= 0; i--) {
      const ch = cleaned[i];
      if (ch === '}') depth++;
      else if (ch === '{' && --depth === 0) {
        try {
          return JSON.parse(cleaned.slice(i, end + 1));
        } catch {
          break;
        }
      }
    }
  }
  throw new Error('No JSON object in model reply.');
}

/** A scripted model for tests and offline e2e runs. */
export function fakeLlm(respond: (req: LlmRequest) => string | Promise<string>): Llm & { calls: LlmRequest[] } {
  const calls: LlmRequest[] = [];
  return {
    calls,
    async complete(req) {
      calls.push(req);
      return respond(req);
    },
  };
}
