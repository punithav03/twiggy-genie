import { GoogleGenAI, ThinkingLevel, type Content, type GenerateContentResponse } from '@google/genai';
import type { Llm, LlmContent, LlmPart } from './genie';

/**
 * Gemini behind the Llm interface: streaming, function calling via JSON Schema.
 *
 * Free-tier quotas are per project and model (as low as 5 requests/minute), and an
 * agent turn makes several calls. So every (key, model) pair is a route: when one
 * answers 429 it is benched until its suggested retry time and the next takes over.
 * Routes are tried best model first, across keys.
 */

const SKIP_SIGNATURE = 'skip_thought_signature_validator'; // documented value for function calls made by another model
const MAX_WAIT_MS = 30_000;
/** A call that sends nothing for this long is abandoned and another route tried. */
const FIRST_CHUNK_MS = 25_000;
/** Hard cap for one streamed call. */
const CALL_MS = 60_000;

const isRateLimit = (err: unknown) => /\b429\b|RESOURCE_EXHAUSTED/i.test(String(err));
const isGone = (err: unknown) => /\b(404|403)\b|NOT_FOUND|no longer available|PERMISSION_DENIED/i.test(String(err));
const isRetryable = (err: unknown) => /\b(500|503|504)\b|UNAVAILABLE|overloaded|INTERNAL|DEADLINE|timed? ?out|abort/i.test(String(err));
function retryDelayMs(err: unknown): number {
  const m = /retryDelay\\?"?:\s*\\?"?(\d+(?:\.\d+)?)s/i.exec(String(err));
  return m ? Math.ceil(Number(m[1]) * 1000) : 30_000;
}

/** Contents tagged with the model that produced them (the tag is never sent). */
export type TaggedContent = LlmContent & { producedBy?: string };

function forModel(contents: TaggedContent[], model: string): Content[] {
  return contents.map(({ producedBy, ...c }) => {
    if (c.role !== 'model' || !producedBy || producedBy === model) return c as Content;
    // Thought signatures are only valid for the model that issued them.
    return { ...c, parts: c.parts.map((p): LlmPart => (p.functionCall ? { ...p, thoughtSignature: SKIP_SIGNATURE } : { ...p, thoughtSignature: undefined })) } as Content;
  });
}

interface Route { key: string; ai: GoogleGenAI; model: string }

export function createGemini(apiKeys: string[], models: string[]): Llm {
  const clients = apiKeys.map((k) => new GoogleGenAI({ apiKey: k }));
  const routes: Route[] = models.flatMap((model) => clients.map((ai, i) => ({ key: `${i}:${model}`, ai, model })));
  const benchedUntil = new Map<string, number>();
  let current = models[0]!;

  const pickRoute = () => {
    const now = Date.now();
    return routes.find((r) => (benchedUntil.get(r.key) ?? 0) <= now);
  };

  return {
    get model() { return current; },
    async *stream({ system, contents, tools, signal }) {
      const config = {
        systemInstruction: system,
        tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }],
      };
      let stream: AsyncGenerator<GenerateContentResponse> | undefined;
      let first: IteratorResult<GenerateContentResponse> | undefined;
      let callAbort: AbortController | undefined;
      let lastError: unknown;
      let usedRoute = '';
      let waited = 0;
      for (let attempt = 0; attempt < routes.length + 3 && !stream; attempt++) {
        const route = pickRoute();
        if (!route) {
          // Every model is benched: wait for the soonest, once, within a bound.
          const soonest = Math.min(...routes.map((r) => benchedUntil.get(r.key) ?? 0)) - Date.now();
          if (waited + soonest > MAX_WAIT_MS) throw new Error('429 RESOURCE_EXHAUSTED: all Gemini models are rate limited');
          await new Promise((r) => setTimeout(r, Math.max(250, soonest)));
          waited += soonest;
          continue;
        }
        const { ai, model } = route;
        callAbort = new AbortController();
        const ctl = callAbort;
        const onOuterAbort = () => ctl.abort();
        signal?.addEventListener('abort', onOuterAbort, { once: true });
        const firstTimer = setTimeout(() => ctl.abort(new Error('timed out waiting for the model')), FIRST_CHUNK_MS);
        try {
          const s = await ai.models.generateContentStream({
            model,
            contents: forModel(contents as TaggedContent[], model),
            config: { ...config, abortSignal: ctl.signal, ...(/^gemini-3/.test(model) ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}) },
          });
          first = await s.next(); // a stall before the first chunk is retried on another route
          stream = s;
          current = model;
          usedRoute = route.key;
          clearTimeout(firstTimer);
          setTimeout(() => ctl.abort(new Error('model call took too long')), CALL_MS).unref?.();
        } catch (err) {
          clearTimeout(firstTimer);
          signal?.removeEventListener('abort', onOuterAbort);
          if (signal?.aborted) throw err;
          lastError = err;
          // Never give up on one model: bench it and try the next (retired models for a day).
          if (isRateLimit(err)) benchedUntil.set(route.key, Date.now() + retryDelayMs(err));
          else if (isGone(err)) benchedUntil.set(route.key, Date.now() + 24 * 60 * 60 * 1000);
          else benchedUntil.set(route.key, Date.now() + (isRetryable(err) ? 5_000 : 30_000));
          console.warn(`Gemini route ${route.key} unavailable (${isRateLimit(err) ? 'rate limited' : String(err).replace(/AQ\.[\w-]+|AIza[\w-]+/g, '[key]').slice(0, 140)}); trying the next one.`);
        }
      }
      if (!stream) throw lastError ?? new Error('429 RESOURCE_EXHAUSTED: no Gemini model available');

      let usage: GenerateContentResponse['usageMetadata'];
      const handle = (chunk: GenerateContentResponse) => {
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
        return { parts: (chunk.candidates?.[0]?.content?.parts ?? []) as LlmPart[] };
      };
      try {
        if (first && !first.done) yield handle(first.value);
        for await (const chunk of stream) yield handle(chunk);
      } catch (err) {
        // Failed mid-reply: bench this route so a retry goes elsewhere.
        benchedUntil.set(usedRoute, Date.now() + (isRateLimit(err) ? retryDelayMs(err) : 15_000));
        console.warn(`Gemini route ${usedRoute} failed mid-reply; benched.`);
        throw err;
      }
      callAbort?.abort(); // stop the cap timer's target; the stream is finished
      if (usage) yield { parts: [], usage: { input: usage.promptTokenCount ?? 0, output: usage.candidatesTokenCount ?? 0, thoughts: usage.thoughtsTokenCount ?? 0 } };
    },
  };
}
