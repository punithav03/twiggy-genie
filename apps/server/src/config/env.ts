import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  APP_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  /** Order simulator speed: 10 means prep and travel run 10x faster than real time. */
  SIMULATOR_SPEED: z.coerce.number().positive().max(600).default(10),
  /** Google AI Studio key(s) for the Genie agent, comma-separated. Optional: without it /api/chat answers 503. */
  GEMINI_API_KEY: z.string().min(10).optional(),
  /** Tried in order; on a rate limit the next one takes over (free-tier quotas are per model). */
  // Fastest first: the lite models answer a tool call in ~0.7 s with minimal thinking; the
  // larger models are backups. Safety never depends on the model (rules are in code).
  GEMINI_MODELS: z.string().default('gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.5-flash,gemini-3.6-flash,gemini-3.7-flash,gemini-3.8-flash'),
  GEMINI_THINKING: z.enum(['minimal', 'low', 'medium', 'high']).default('minimal'),
});

export type Env = z.infer<typeof EnvSchema>;

function loadEnv(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}\nSee .env.example.`);
  }
  return parsed.data;
}

export const env = loadEnv();
export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
