import { FunctionCallingConfigMode, GoogleGenAI, ThinkingLevel, type Content, type GenerateContentResponse } from '@google/genai';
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
/** A call that sends nothing for this long is abandoned. */
const FIRST_CHUNK_MS = 15_000;
/**
 * Hedging: if the chosen model has sent nothing after this long (overloaded, queueing), the same
 * request also starts on another model and whichever answers first is used; the other is
 * cancelled. Users never sit behind one stuck model, and the extra call happens only when slow.
 */
const HEDGE_MS = 2_500; // a normal call answers in ~1.5 s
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
type Opened =
  | { ok: true; route: Route; stream: AsyncGenerator<GenerateContentResponse>; first: IteratorResult<GenerateContentResponse>; ctl: AbortController }
  | { ok: false; route: Route; err: unknown };

const THINKING: Record<string, ThinkingLevel> = { minimal: ThinkingLevel.MINIMAL, low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH };

/** thinking: how long Gemini 3 models think before answering. "minimal" is about 4x faster than "low" (measured: 0.7 s vs 2.7 s to a tool call). */
export function createGemini(apiKeys: string[], models: string[], thinking = 'minimal'): Llm {
  const thinkingLevel = THINKING[thinking] ?? ThinkingLevel.MINIMAL;
  // Not every model accepts every thinking level (some backups reject "minimal"). What each model
  // accepts is learnt from its own answer and remembered; `null` means "send no thinking setting".
  const thinkingFor = new Map<string, ThinkingLevel | null>();
  const STEP_UP: ThinkingLevel[] = [ThinkingLevel.MINIMAL, ThinkingLevel.LOW, ThinkingLevel.MEDIUM, ThinkingLevel.HIGH];
  const levelFor = (model: string) => (thinkingFor.has(model) ? thinkingFor.get(model)! : /^gemini-3/.test(model) ? thinkingLevel : null);
  const isThinkingUnsupported = (err: unknown) => /thinking level .* is not supported|thinking_?level/i.test(String(err));
  const clients = apiKeys.map((k) => new GoogleGenAI({ apiKey: k }));
  const routes: Route[] = models.flatMap((model) => clients.map((ai, i) => ({ key: `${i}:${model}`, ai, model })));
  const benchedUntil = new Map<string, number>();
  let current = models[0]!;

  // Open the connection to Gemini now (a free token count), so the first user doesn't wait for it.
  if (process.env.NODE_ENV !== 'test') {
    for (const ai of clients) void ai.models.countTokens({ model: models[0]!, contents: 'hi' }).catch(() => undefined);
  }

  /** Best free route, skipping those in use; for a hedge, prefer a different model (overload is per model). */
  const pickRoute = (busy: Set<string> = new Set(), avoidModels: Set<string> = new Set()) => {
    const now = Date.now();
    const free = routes.filter((r) => (benchedUntil.get(r.key) ?? 0) <= now && !busy.has(r.key));
    return free.find((r) => !avoidModels.has(r.model)) ?? free[0];
  };
  const bench = (route: Route, err: unknown) => {
    if (isRateLimit(err)) benchedUntil.set(route.key, Date.now() + retryDelayMs(err));
    else if (isGone(err)) benchedUntil.set(route.key, Date.now() + 24 * 60 * 60 * 1000);
    else benchedUntil.set(route.key, Date.now() + (isRetryable(err) ? 5_000 : 30_000));
    console.warn(`Gemini route ${route.key} unavailable (${isRateLimit(err) ? 'rate limited' : String(err).replace(/AQ\.[\w-]+|AIza[\w-]+/g, '[key]').slice(0, 140)}); trying the next one.`);
  };

  return {
    get model() { return current; },
    async *stream({ system, contents, tools, signal, forceTool }) {
      const config = {
        systemInstruction: system,
        tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }],
        ...(forceTool ? { toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.ANY } } } : {}),
      };
      const open = (route: Route): { ctl: AbortController; result: Promise<Opened> } => {
        const ctl = new AbortController();
        const onOuterAbort = () => ctl.abort();
        signal?.addEventListener('abort', onOuterAbort, { once: true });
        const timer = setTimeout(() => ctl.abort(new Error('timed out waiting for the model')), FIRST_CHUNK_MS);
        const result = (async (): Promise<Opened> => {
          try {
            const s = await route.ai.models.generateContentStream({
              model: route.model,
              contents: forModel(contents as TaggedContent[], route.model),
              config: { ...config, abortSignal: ctl.signal, ...(levelFor(route.model) ? { thinkingConfig: { thinkingLevel: levelFor(route.model)! } } : {}) },
            });
            const first = await s.next(); // a stall before the first chunk counts as a failure
            return { ok: true, route, stream: s, first, ctl };
          } catch (err) {
            signal?.removeEventListener('abort', onOuterAbort);
            return { ok: false, route, err };
          } finally {
            clearTimeout(timer);
          }
        })();
        return { ctl, result };
      };

      const live = new Map<string, { ctl: AbortController; result: Promise<Opened> }>();
      let winner: Extract<Opened, { ok: true }> | undefined;
      let lastError: unknown;
      let waited = 0;
      let launches = 0;
      const MAX_LAUNCHES = routes.length + 3;
      const launch = (route: Route | undefined) => {
        if (!route || launches >= MAX_LAUNCHES) return false;
        launches++;
        live.set(route.key, open(route));
        return true;
      };

      launch(pickRoute());
      while (!winner) {
        if (live.size === 0) {
          if (launches >= MAX_LAUNCHES) break;
          if (launch(pickRoute())) continue;
          // Every model is benched: wait for the soonest, within a bound.
          const soonest = Math.min(...routes.map((r) => benchedUntil.get(r.key) ?? 0)) - Date.now();
          if (waited + soonest > MAX_WAIT_MS) throw new Error('429 RESOURCE_EXHAUSTED: all Gemini models are rate limited');
          await new Promise((r) => setTimeout(r, Math.max(250, soonest)));
          waited += Math.max(250, soonest);
          continue;
        }
        let hedgeTimer: ReturnType<typeof setTimeout> | undefined;
        const hedge = live.size < 2 ? new Promise<'hedge'>((r) => { hedgeTimer = setTimeout(() => r('hedge'), HEDGE_MS); }) : new Promise<never>(() => undefined);
        const r = await Promise.race([...[...live.values()].map((l) => l.result), hedge]);
        clearTimeout(hedgeTimer);
        if (r === 'hedge') {
          const busy = new Set(live.keys());
          const busyModels = new Set([...live.keys()].map((k) => routes.find((x) => x.key === k)!.model));
          if (launch(pickRoute(busy, busyModels))) console.warn(`Gemini slow to answer; also asking ${[...live.keys()].pop()}.`);
          continue;
        }
        live.delete(r.route.key);
        if (r.ok) { winner = r; break; }
        if (signal?.aborted) throw r.err;
        lastError = r.err;
        // This model does not take the thinking level we sent: step it up for this model and ask it again.
        // (Found by the evals: a backup model rejected "minimal" and the turn failed.)
        if (isThinkingUnsupported(r.err)) {
          const now = levelFor(r.route.model);
          const next = now ? STEP_UP[STEP_UP.indexOf(now) + 1] ?? null : null;
          if (now !== null) {
            thinkingFor.set(r.route.model, next);
            console.warn(`Gemini ${r.route.model} does not accept thinking level ${now}; using ${next ?? 'its default'} for it from now on.`);
            if (launch(r.route)) continue;
          }
        }
        // Any other request the API calls invalid (400) is our fault, not the model's: benching every
        // route for it would stall all users. Fail this call at once.
        if (/\b400\b|INVALID_ARGUMENT/i.test(String(r.err)) && !isThinkingUnsupported(r.err)) throw r.err;
        bench(r.route, r.err);
      }
      for (const l of live.values()) l.ctl.abort(); // cancel the slower hedge
      if (!winner) throw lastError ?? new Error('429 RESOURCE_EXHAUSTED: no Gemini model available');
      const { stream, first, route: used } = winner;
      const callAbort = winner.ctl;
      const usedRoute = used.key;
      current = used.model;
      setTimeout(() => callAbort.abort(new Error('model call took too long')), CALL_MS).unref?.();

      let usage: GenerateContentResponse['usageMetadata'];
      const handle = (chunk: GenerateContentResponse) => {
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
        return { parts: (chunk.candidates?.[0]?.content?.parts ?? []) as LlmPart[] };
      };
      try {
        if (first && !first.done) yield handle(first.value);
        for await (const chunk of stream) yield handle(chunk);
      } catch (err) {
        if (signal?.aborted) throw err; // the client left: the model did nothing wrong
        // Failed mid-reply: bench this route so a retry goes elsewhere.
        benchedUntil.set(usedRoute, Date.now() + (isRateLimit(err) ? retryDelayMs(err) : 15_000));
        console.warn(`Gemini route ${usedRoute} failed mid-reply; benched.`);
        throw err;
      }
      callAbort.abort(); // the stream is finished; release the cap timer's target
      if (usage) yield { parts: [], usage: { input: usage.promptTokenCount ?? 0, output: usage.candidatesTokenCount ?? 0, thoughts: usage.thoughtsTokenCount ?? 0 } };
    },
  };
}
