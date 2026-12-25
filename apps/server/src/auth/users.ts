import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  AREAS,
  CITIES,
  DEFAULT_BUDGET,
  DIETS,
  cityCentre,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
  type City,
} from '@twiggy/shared';
import { db } from '../db/client';
import { users, type User } from '../db/schema';
import { AppError } from '../lib/errors';
import { randomSecret } from '../lib/crypto';
import { hashPassword } from './password';

// ------------------------------------------------------------------ input schemas

const city = z
  .string()
  .transform((v, ctx) => {
    const c = normalizeCity(v);
    if (!c) ctx.addIssue({ code: 'custom', message: `City must be one of: ${CITIES.join(', ')}` });
    return c as City;
  });

const diet = z.string().transform((v, ctx) => {
  const d = normalizeDiet(v);
  if (!d) ctx.addIssue({ code: 'custom', message: `Diet must be one of: ${DIETS.join(', ')}` });
  return d!;
});

// Lenient on shape: a single word, null or a missing field all mean "a list"; spelling is normalised.
const allergens = z.preprocess((v) => (v == null ? [] : typeof v === 'string' ? v.split(/[,;&/]|\band\b|\bor\b/) : v), z.array(z.string().max(40)).max(20)).transform((list) => normalizeAllergens(list));
const budget = z.coerce.number().int().min(50).max(100_000);

const ProfileFields = z.object({
  name: z.string().trim().min(1).max(80),
  city,
  area: z.string().trim().min(1).max(80),
  address: z.string().trim().min(1).max(200),
  diet,
  allergens,
  budget: budget.default(DEFAULT_BUDGET),
});

function withLocation<T extends { city: City; area: string }>(p: T, ctx: z.RefinementCtx) {
  const area = AREAS[p.city].find((a) => a.name.toLowerCase() === p.area.toLowerCase());
  if (!area) {
    ctx.addIssue({
      code: 'custom',
      path: ['area'],
      message: `Area must be one of: ${AREAS[p.city].map((a) => a.name).join(', ')}`,
    });
    return z.NEVER;
  }
  return { ...p, area: area.name, lat: area.lat, lng: area.lng };
}

export const SignupInput = ProfileFields.extend({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
}).transform(withLocation);

export const LoginInput = z.object({
  email: z.string().trim().toLowerCase().max(200),
  password: z.string().max(200),
});

export const ProfileUpdateInput = ProfileFields.transform(withLocation);

/** Contract: POST /api/eval/token body. Lenient on spelling, strict on meaning. */
export const EvalTokenInput = z.object({
  diet,
  allergens,
  city,
  budget: z.preprocess((v) => (v == null || v === '' ? undefined : v), z.coerce.number().int().min(1).max(100_000).optional()),
});

// ------------------------------------------------------------------ views

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  city: string;
  area: string;
  address: string;
  diet: User['diet'];
  allergens: string[];
  budget: number;
}

export function publicUser(u: User): PublicUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    city: u.city,
    area: u.area,
    address: u.address,
    diet: u.diet,
    allergens: u.allergens,
    budget: u.budget,
  };
}

// ------------------------------------------------------------------ commands

export async function createUser(input: z.output<typeof SignupInput>): Promise<User> {
  const passwordHash = await hashPassword(input.password);
  const [created] = await db
    .insert(users)
    .values({
      email: input.email,
      passwordHash,
      name: input.name,
      city: input.city,
      area: input.area,
      address: input.address,
      lat: input.lat,
      lng: input.lng,
      diet: input.diet,
      allergens: input.allergens,
      budget: input.budget,
    })
    .onConflictDoNothing({ target: users.email })
    .returning();
  if (!created) throw new AppError('EMAIL_TAKEN', 'An account with this email already exists.');
  return created;
}

/** A fresh, token-only test user placed at the city centre. */
export async function createEvalUser(input: z.output<typeof EvalTokenInput>): Promise<User> {
  const centre = cityCentre(input.city);
  const [created] = await db
    .insert(users)
    .values({
      email: `eval-${randomSecret(9).toLowerCase()}@eval.twiggy.invalid`,
      passwordHash: null,
      name: 'Test user',
      city: input.city,
      area: centre.name,
      address: `${centre.name}, ${input.city}`,
      lat: centre.lat,
      lng: centre.lng,
      diet: input.diet,
      allergens: input.allergens,
      budget: input.budget ?? DEFAULT_BUDGET,
      isEval: true,
    })
    .returning();
  return created!;
}

export async function updateProfile(userId: string, input: z.output<typeof ProfileUpdateInput>): Promise<User> {
  const [updated] = await db
    .update(users)
    .set({
      name: input.name,
      city: input.city,
      area: input.area,
      address: input.address,
      lat: input.lat,
      lng: input.lng,
      diet: input.diet,
      allergens: input.allergens,
      budget: input.budget,
    })
    .where(eq(users.id, userId))
    .returning();
  if (!updated) throw new AppError('NOT_FOUND', 'User not found.');
  return updated;
}

export async function findUserByEmail(email: string): Promise<User | undefined> {
  const [u] = await db.select().from(users).where(eq(users.email, email));
  return u;
}
