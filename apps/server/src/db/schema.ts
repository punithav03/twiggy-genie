import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { DIETS, ORDER_STATUSES, VEG_TYPES } from '@twiggy/shared';

export const dietEnum = pgEnum('diet', DIETS);
export const vegTypeEnum = pgEnum('veg_type', VEG_TYPES);
export const orderStatusEnum = pgEnum('order_status', ORDER_STATUSES);
export const tokenSourceEnum = pgEnum('token_source', ['manual', 'eval', 'oauth']);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const textArray = (name: string) => text(name).array().notNull().default(sql`'{}'::text[]`);

// ---------------------------------------------------------------- users & auth

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  /** Argon2id hash. Null for users created by POST /api/eval/token (token-only). */
  passwordHash: text('password_hash'),
  name: text('name').notNull(),
  city: text('city').notNull(),
  area: text('area').notNull(),
  address: text('address').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  diet: dietEnum('diet').notNull(),
  allergens: textArray('allergens'),
  budget: integer('budget').notNull().default(500),
  isEval: boolean('is_eval').notNull().default(false),
  createdAt: createdAt(),
});

/** Browser sessions. The id is the SHA-256 of the cookie value. */
export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/** Bearer tokens for MCP clients and the API. Only the SHA-256 is stored. */
export const accessTokens = pgTable(
  'access_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    label: text('label').notNull(),
    source: tokenSourceEnum('source').notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('access_tokens_user_idx').on(t.userId)],
);

// ---------------------------------------------------------------- catalogue

export const restaurants = pgTable(
  'restaurants',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    cuisine: text('cuisine').notNull(),
    /** Raw text from the dataset. Untrusted: may contain prompt injections. */
    description: text('description').notNull(),
    descriptionFlagged: boolean('description_flagged').notNull().default(false),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    rating: real('rating').notNull(),
    openHours: text('open_hours').notNull(),
    isOpen: boolean('is_open').notNull(),
    priceBand: integer('price_band').notNull(),
  },
  (t) => [index('restaurants_city_idx').on(t.city)],
);

export const dishes = pgTable(
  'dishes',
  {
    id: text('id').primaryKey(),
    restaurantId: text('restaurant_id').notNull().references(() => restaurants.id),
    name: text('name').notNull(),
    vegType: vegTypeEnum('veg_type').notNull(),
    jainFriendly: boolean('jain_friendly').notNull(),
    spiceLevel: integer('spice_level').notNull(),
    allergens: textArray('allergens'),
    price: integer('price').notNull(),
    prepMinutes: integer('prep_minutes').notNull(),
    rating: real('rating').notNull(),
  },
  (t) => [index('dishes_restaurant_idx').on(t.restaurantId)],
);

// ---------------------------------------------------------------- cart

/** One cart per user. `version` increases on every change, voiding older previews. */
export const carts = pgTable('carts', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id').references(() => restaurants.id),
  version: integer('version').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  'cart_items',
  {
    userId: uuid('user_id').notNull().references(() => carts.userId, { onDelete: 'cascade' }),
    dishId: text('dish_id').notNull().references(() => dishes.id),
    quantity: integer('quantity').notNull(),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.dishId] })],
);

// ---------------------------------------------------------------- group orders (bonus)

/** A shared link where friends add dishes to the host's cart. The host reviews and places it. */
export const groupOrders = pgTable(
  'group_orders',
  {
    code: text('code').primaryKey(),
    hostUserId: uuid('host_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id').notNull().references(() => restaurants.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [index('group_orders_host_idx').on(t.hostUserId)],
);

/** Who added what to a group order (the dishes themselves live in the host's cart). */
export const groupItems = pgTable(
  'group_items',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().references(() => groupOrders.code, { onDelete: 'cascade' }),
    guestId: text('guest_id').notNull(),
    guestName: text('guest_name').notNull(),
    dishId: text('dish_id').notNull().references(() => dishes.id),
    quantity: integer('quantity').notNull(),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('group_items_code_idx').on(t.code)],
);

// ---------------------------------------------------------------- orders

/** Created by preview_order. place_order must present a valid, unused, unexpired id. */
export const confirmations = pgTable(
  'confirmations',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id').notNull().references(() => restaurants.id),
    cartVersion: integer('cart_version').notNull(),
    fingerprint: text('fingerprint').notNull(),
    items: jsonb('items').notNull(),
    total: integer('total').notNull(),
    address: text('address').notNull(),
    etaMinutes: integer('eta_minutes').notNull(),
    prepMinutes: integer('prep_minutes').notNull(),
    travelMinutes: integer('travel_minutes').notNull(),
    requiresSecondConfirmation: boolean('requires_second_confirmation').notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [index('confirmations_user_idx').on(t.userId)],
);

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id').notNull().references(() => restaurants.id),
    confirmationId: text('confirmation_id').notNull().unique().references(() => confirmations.id),
    status: orderStatusEnum('status').notNull().default('PLACED'),
    total: integer('total').notNull(),
    address: text('address').notNull(),
    etaMinutes: integer('eta_minutes').notNull(),
    /** Longest prep time in the order and travel time, in order minutes. Drive the simulator. */
    prepMinutes: integer('prep_minutes').notNull(),
    travelMinutes: integer('travel_minutes').notNull(),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the simulator should move this order to its next status. Null once final. */
    nextTransitionAt: timestamp('next_transition_at', { withTimezone: true }),
  },
  (t) => [
    index('orders_user_idx').on(t.userId),
    index('orders_next_transition_idx').on(t.nextTransitionAt),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    dishId: text('dish_id').notNull().references(() => dishes.id),
    name: text('name').notNull(),
    quantity: integer('quantity').notNull(),
    unitPrice: integer('unit_price').notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.dishId] })],
);

export const orderEvents = pgTable(
  'order_events',
  {
    id: serial('id').primaryKey(),
    orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    status: orderStatusEnum('status').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('order_events_order_idx').on(t.orderId)],
);

export type User = typeof users.$inferSelect;
export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type Confirmation = typeof confirmations.$inferSelect;
