import { config } from './config.ts';

let pausedUntil = 0;
let failures = 0;

export const llmReady = () => config.llm !== null && Date.now() >= pausedUntil;

/**
 * One JSON-mode completion. Throws on any problem: every caller has a non-AI fallback.
 * After a rate limit or repeated failure the provider is left alone for a while.
 */
export async function askLlm(system: string, input: unknown, timeoutMs: number): Promise<any> {
  if (!config.llm || !llmReady()) throw new Error('LLM unavailable');
  const { url, key, model, name } = config.llm;
  try {
    const res = await fetch(`${url}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model, temperature: 0.7, max_tokens: 1500,
        response_format: { type: 'json_object' },
        ...(name === 'groq' && model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
        messages: [
          { role: 'system', content: `${system}\nReply with JSON only.` },
          { role: 'user', content: JSON.stringify(input) },
        ],
      }),
    });
    if (!res.ok) {
      const retryAfter = Number(res.headers.get('retry-after'));
      if (res.status === 429 && retryAfter > 0) pausedUntil = Date.now() + Math.min(retryAfter, 3600) * 1000;
      throw new Error(`${name} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const body: any = await res.json();
    const text: string = body.choices?.[0]?.message?.content ?? '';
    const parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    failures = 0;
    return parsed;
  } catch (err) {
    failures++;
    // 1 failure: carry on. Then 10s, 20s, 40s... up to 10 minutes.
    if (failures > 1) pausedUntil = Math.max(pausedUntil, Date.now() + Math.min(600, 5 * 2 ** (failures - 1)) * 1000);
    console.warn(`[llm] ${(err as Error).message}`);
    throw err;
  }
}

const WORDS: Record<string, number> = {
  zero: 0, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
  century: 100, twice: 2, double: 2, triple: 3, 'hat-trick': 3, dozen: 12,
};
export function numbersIn(text: string): number[] {
  const digits = (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  const words = (text.toLowerCase().match(/[a-z]+(?:-trick)?/g) ?? [])
    .map((w) => WORDS[w] ?? WORDS[w.replace(/s$/, '')] ?? WORDS[w.replace(/ies$/, 'y')])
    .filter((n) => n !== undefined);
  return [...digits, ...words];
}
/** True when every number in `text` also appears in the facts it was written from. */
export function numbersAreGrounded(text: string, facts: unknown) {
  const known = new Set(numbersIn(JSON.stringify(facts)));
  return numbersIn(text).every((n) => known.has(n));
}
