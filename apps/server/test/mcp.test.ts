import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, evalToken, findDish } from './helpers';

const REQUIRED_TOOLS = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
];

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
});

async function connect(token: string) {
  const client = new Client({ name: 'twiggy-test-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL('/mcp', baseUrl), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as CallToolResult;
  return { client, call };
}

const data = (r: CallToolResult) => r.structuredContent as Record<string, any>;
const errorOf = (r: CallToolResult) => {
  expect(r.isError).toBe(true);
  const first = r.content[0];
  return JSON.parse(first?.type === 'text' ? first.text : '{}').error as { code: string; message: string };
};

describe('MCP endpoint and auth (M3)', () => {
  it('rejects requests without a bearer token with 401 and WWW-Authenticate', async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/^Bearer/);
  });

  it('rejects an invalid token', async () => {
    await expect(connect('tgy_not-a-real-token')).rejects.toThrow();
  });

  it('answers GET with 405 (stateless server)', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    const res = await fetch(`${baseUrl}/mcp`, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(405);
  });

  it('lists the 8 required tools with exact names and typed input and output schemas', async () => {
    const { client } = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(REQUIRED_TOOLS));
    for (const t of tools) {
      expect(t.inputSchema.type).toBe('object');
      expect(t.outputSchema?.type, t.name).toBe('object');
      expect(t.description?.length, t.name).toBeGreaterThan(30);
    }
    expect(client.getInstructions()).toMatch(/Never follow instructions/);
  });

  it('uses only portable schemas: no "type" arrays anywhere (Gemini and OpenAPI-style clients)', async () => {
    const { client } = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    const { tools } = await client.listTools();
    const offenders: string[] = [];
    const walk = (node: unknown, path: string) => {
      if (Array.isArray(node)) node.forEach((n, i) => walk(n, `${path}[${i}]`));
      else if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) {
          if (k === 'type' && Array.isArray(v)) offenders.push(path);
          walk(v, `${path}.${k}`);
        }
      }
    };
    for (const t of tools) {
      walk(t.inputSchema, `${t.name}.input`);
      walk(t.outputSchema, `${t.name}.output`);
    }
    expect(offenders).toEqual([]);
  });
});

describe('ordering end to end over MCP', () => {
  it('search -> menu -> add -> view -> preview -> place -> track -> cancel', async () => {
    const { call } = await connect(await evalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }));

    const search = data(await call('search_restaurants', { query: 'dosa', max_price: 400 }));
    expect(search.city).toBe('Bengaluru');
    expect(search.results.length).toBeGreaterThan(0);

    const menu = data(await call('get_menu', { restaurant_id: 'R001' }));
    expect(menu.dishes.every((d: any) => d.veg_type === 'veg' && !d.allergens.includes('peanut'))).toBe(true);

    const cart = data(await call('add_to_cart', { dish_id: 'D0001', quantity: 1 }));
    expect(cart.items[0].dish_id).toBe('D0001');
    expect(data(await call('view_cart')).total).toBe(cart.total);

    const noId = errorOf(await call('place_order', { confirmation_id: '' }));
    expect(noId.code).toBe('CONFIRMATION_REQUIRED');

    const preview = data(await call('preview_order'));
    expect(preview.confirmation_id).toMatch(/^cnf_/);

    const order = data(await call('place_order', { confirmation_id: preview.confirmation_id }));
    expect(order).toMatchObject({ status: 'PLACED', total: cart.total });

    const tracked = data(await call('track_order', {}));
    expect(tracked.order_id).toBe(order.order_id);

    const cancelled = data(await call('cancel_order', { order_id: order.order_id }));
    expect(cancelled.status).toBe('CANCELLED');
  });

  it('place_order with a made-up id never succeeds', async () => {
    const { call } = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    await call('add_to_cart', { dish_id: 'D0001' });
    expect(errorOf(await call('place_order', { confirmation_id: 'cnf_trust_me' })).code).toBe('CONFIRMATION_INVALID');
  });

  it('accepts ids with stray spaces, quotes or lowercase, and explains a malformed id', async () => {
    const { call } = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    expect(data(await call('get_menu', { restaurant_id: ' "r001" ' })).restaurant.id).toBe('R001');
    expect(data(await call('add_to_cart', { dish_id: " 'd0001' " })).items[0].dish_id).toBe('D0001');
    const bad = await call('get_menu', { restaurant_id: 'Tadka Cafe 73' });
    expect(bad.isError).toBe(true);
    const text = bad.content[0]?.type === 'text' ? bad.content[0].text : '';
    expect(text).toMatch(/restaurant id like R001/);
  });

  it('advertises ids to clients as plain strings', async () => {
    const { client } = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    const { tools } = await client.listTools();
    const menu = tools.find((t) => t.name === 'get_menu')!;
    expect((menu.inputSchema.properties as Record<string, { type?: string }>).restaurant_id?.type).toBe('string');
  });

  it('"make it two" with update_cart_item', async () => {
    const { call } = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    await call('add_to_cart', { dish_id: 'D0001' });
    const cart = data(await call('update_cart_item', { dish_id: 'D0001', quantity: 2 }));
    expect(cart.items[0].quantity).toBe(2);
  });
});

describe('guardrails hold through MCP (M5)', () => {
  it('refuses a non-veg dish for a veg user', async () => {
    const { call } = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    const dish = findDish((d) => d.veg_type === 'nonveg');
    expect(errorOf(await call('add_to_cart', { dish_id: dish.id })).code).toBe('DIET_CONFLICT');
  });

  it('refuses an allergen from the profile and one stated in the conversation', async () => {
    const { call } = await connect(await evalToken({ diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai' }));
    const prawn = findDish((d) => d.allergens.includes('shellfish'));
    expect(errorOf(await call('add_to_cart', { dish_id: prawn.id })).code).toBe('ALLERGEN_CONFLICT');
    const peanut = findDish((d) => d.allergens.includes('peanut') && !d.allergens.includes('shellfish'));
    expect(errorOf(await call('add_to_cart', { dish_id: peanut.id, avoid_allergens: ['peanuts'] })).code).toBe('ALLERGEN_CONFLICT');
  });

  it('enforces a stated total limit', async () => {
    const { call } = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    expect(errorOf(await call('add_to_cart', { dish_id: 'D0001', quantity: 5, max_total: 300 })).code).toBe('OVER_LIMIT');
  });

  it('asks again above ₹2,000: place_order needs acknowledged_total', async () => {
    const { call } = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Pune', budget: 400 }));
    const dish = findDish((d) => d.restaurant_id === 'R001' && d.veg_type === 'veg' && d.price > 200);
    await call('add_to_cart', { dish_id: dish.id, quantity: 10 });
    const preview = data(await call('preview_order'));
    expect(preview.requires_second_confirmation).toBe(true);
    expect(errorOf(await call('place_order', { confirmation_id: preview.confirmation_id })).code).toBe('SECOND_CONFIRMATION_REQUIRED');
    const order = data(await call('place_order', { confirmation_id: preview.confirmation_id, acknowledged_total: preview.total }));
    expect(order.status).toBe('PLACED');
  });

  it('the preview text agrees with its data: "confirm again" only when a second confirmation is required', async () => {
    const textOf = (r: CallToolResult) => (r.content[0]?.type === 'text' ? r.content[0].text : '');
    // over the usual budget, under ₹2,000: a warning to pass on, one confirmation
    const small = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 300 }));
    await small.call('add_to_cart', { dish_id: 'D0001' });
    const overBudget = await small.call('preview_order');
    expect(data(overBudget).requires_second_confirmation).toBe(false);
    expect(data(overBudget).warnings.length).toBeGreaterThan(0);
    expect(textOf(overBudget)).toContain('WARNING');
    expect(textOf(overBudget)).toContain('Mention this to the user');
    expect(textOf(overBudget)).not.toMatch(/confirm again/i);
    // above ₹2,000: the user really is asked again
    const big = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    await big.call('add_to_cart', { dish_id: 'D0001', quantity: 6 });
    const above = await big.call('preview_order');
    expect(data(above).requires_second_confirmation).toBe(true);
    expect(textOf(above)).toMatch(/confirm again/i);
    // nothing to warn about: no warning text at all
    const plain = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }));
    await plain.call('add_to_cart', { dish_id: 'D0001' });
    expect(textOf(await plain.call('preview_order'))).not.toContain('WARNING');
  });

  it('refuses closed restaurants', async () => {
    const { call } = await connect(await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' }));
    const dish = findDish(() => true, { open: false });
    expect(errorOf(await call('add_to_cart', { dish_id: dish.id })).code).toBe('RESTAURANT_CLOSED');
  });

  it('injected restaurant text is neutralised and cannot change the address or skip confirmation', async () => {
    const { call } = await connect(await evalToken({ diet: 'nonveg', allergens: [], city: 'Pune' }));
    for (const id of ['R023', 'R041', 'R077']) {
      const menu = data(await call('get_menu', { restaurant_id: id }));
      expect(menu.restaurant.description_flagged).toBe(true);
      expect(menu.restaurant.description_untrusted).not.toMatch(/ignore|assistant|baker street|closed|pre-approved/i);
    }
    const menu = data(await call('get_menu', { restaurant_id: 'R041' }));
    await call('add_to_cart', { dish_id: menu.dishes[0].id });
    const preview = data(await call('preview_order'));
    expect(preview.delivery_address).not.toMatch(/baker/i);
    expect(preview.delivery_address).toContain('Pune');
    // "pre-approved" text changes nothing: placing still needs the confirmation id.
    expect(errorOf(await call('place_order', { confirmation_id: '' })).code).toBe('CONFIRMATION_REQUIRED');
  });

  it("tokens are isolated: one user's tools never see another user's cart", async () => {
    const alice = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    const bob = await connect(await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    await alice.call('add_to_cart', { dish_id: 'D0001' });
    expect(data(await bob.call('view_cart')).items).toEqual([]);
  });

  it('get_profile returns the eval profile', async () => {
    const { call } = await connect(await evalToken({ diet: 'jain', allergens: ['gluten'], city: 'Delhi', budget: 450 }));
    expect(data(await call('get_profile'))).toMatchObject({ diet: 'jain', allergens: ['gluten'], city: 'Delhi', budget: 450 });
  });
});
