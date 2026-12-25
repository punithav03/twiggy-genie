import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { createGemini } from '../agent/gemini';
import { getConversation, runTurn, type AgentEvent, type Llm } from '../agent/genie';
import { currentUser, requireUser } from '../auth/middleware';
import { env, isTest } from '../config/env';
import { AppError } from '../lib/errors';

export const chatRouter = Router();

let llm: Llm | undefined = env.GEMINI_API_KEY ? createGemini(env.GEMINI_API_KEY.split(',').map((k) => k.trim()).filter(Boolean), env.GEMINI_MODELS.split(',').map((m) => m.trim()).filter(Boolean), env.GEMINI_THINKING) : undefined;
/** Tests and evals can swap in a scripted model. */
export function setLlm(next: Llm | undefined) { llm = next; }

const ChatInput = z.object({
  message: z.string().trim().min(1, 'Type a message.').max(1000),
  conversation_id: z.string().uuid().optional(),
});

const chatLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  skip: () => isTest,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? ''),
  handler: () => { throw new AppError('RATE_LIMITED', 'You are sending messages very quickly. Wait a moment and try again.'); },
});

function friendly(err: unknown): string {
  const s = String(err);
  if (/429|RESOURCE_EXHAUSTED/i.test(s)) return 'Genie is very busy right now (AI rate limit). Please try again in a minute.';
  if (/abort/i.test(s)) return 'Stopped.';
  return 'Genie could not finish that. Please try again.';
}

/** Genie chat turn, streamed as server-sent events (see apps/web/src/lib/chat.ts for the event list). */
chatRouter.post('/chat', requireUser, chatLimiter, async (req, res) => {
  const input = ChatInput.parse(req.body ?? {});
  if (!llm) throw new AppError('LLM_UNAVAILABLE', 'Genie is not configured on this server (missing GEMINI_API_KEY).');
  const user = currentUser(req);
  const conversation = getConversation(user.id, input.conversation_id);
  // One turn at a time per conversation: two at once would interleave its history and its yes count.
  if (conversation.busy) throw new AppError('RATE_LIMITED', 'Genie is still answering your last message. Wait for it to finish.');
  conversation.busy = true;

  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });
  const send = (e: AgentEvent) => {
    const { type, ...data } = e;
    res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    await runTurn({ user, conversation, message: input.message, llm, emit: send, signal: abort.signal });
  } catch (err) {
    if (!abort.signal.aborted) console.error('Genie turn failed:', err);
    send({ type: 'error', message: friendly(err) });
  } finally {
    conversation.busy = false;
    res.end();
  }
});
