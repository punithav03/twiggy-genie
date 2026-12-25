import { useId, useState } from 'react';
import { ALLERGEN_LABELS, type Allergen } from '@twiggy/shared';
import { DishImage } from './DishCard';
import { Icon, type IconName } from './Icon';

/** One step Genie took (an MCP tool call), as the chat stores it. */
export interface Step {
  id: string;
  name: string;
  summary: string;
  args?: Record<string, unknown>;
  result?: string;
  ms?: number;
  ok?: boolean;
  held?: boolean;
  /** A few dishes this step found, for the photo strip. */
  found?: Array<{ name: string; restaurant: string; price: number; image_url: string }>;
  foundTotal?: number;
}

const ICON: Record<string, IconName> = {
  search_restaurants: 'search', get_menu: 'store', add_to_cart: 'cart', update_cart_item: 'cart', view_cart: 'cart', clear_cart: 'cart',
  preview_order: 'receipt', place_order: 'receipt', track_order: 'bag', cancel_order: 'bag', get_profile: 'user',
};
const DOING: Record<string, string> = {
  search_restaurants: 'Searching restaurants', get_menu: 'Reading the menu', add_to_cart: 'Adding to your cart', update_cart_item: 'Updating your cart',
  view_cart: 'Checking your cart', clear_cart: 'Clearing your cart', preview_order: 'Preparing your preview', place_order: 'Placing your order',
  track_order: 'Checking your order', cancel_order: 'Cancelling your order', get_profile: 'Checking your profile',
};
const DONE: Record<string, string> = {
  search_restaurants: 'Searched restaurants', get_menu: 'Read the menu', add_to_cart: 'Added to your cart', update_cart_item: 'Updated your cart',
  view_cart: 'Checked your cart', clear_cart: 'Cleared your cart', preview_order: 'Prepared your preview', place_order: 'Placed your order',
  track_order: 'Checked your order', cancel_order: 'Cancelled your order', get_profile: 'Checked your profile',
};

/** Plain-word labels for what a step looked for. */
const FIELD: Record<string, string> = {
  query: 'Looking for', cuisine: 'Cuisine', veg_only: 'Veg only', max_price: 'Dish price up to', max_total: 'Order total up to',
  spice_min: 'Spice at least', spice_max: 'Spice at most', max_eta_minutes: 'Delivered within', min_rating: 'Rating at least',
  exclude_allergens: 'Avoiding', avoid_allergens: 'Avoiding', restaurant_id: 'Restaurant', dish_id: 'Dish', quantity: 'Quantity',
  city: 'City', open_only: 'Open now', replace_cart: 'Start a new cart', order_id: 'Order',
};
const HIDDEN = new Set(['limit']);

function value(key: string, v: unknown): string {
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (Array.isArray(v)) return v.map((x) => ALLERGEN_LABELS[x as Allergen]?.toLowerCase() ?? String(x)).join(', ');
  if (key === 'max_price' || key === 'max_total') return `₹${v}`;
  if (key === 'max_eta_minutes') return `${v} min`;
  if (key === 'spice_min' || key === 'spice_max') return `${v} of 5`;
  if (key === 'min_rating') return `${v}★`;
  return String(v);
}

function details(step: Step): Array<[string, string]> {
  return Object.entries(step.args ?? {})
    .filter(([k]) => !HIDDEN.has(k))
    .map(([k, v]) => [FIELD[k] ?? k.replace(/_/g, ' '), value(k, v)] as [string, string]);
}

/** "Searching restaurants for “Thali”" while running. */
function doing(step: Step): string {
  const base = DOING[step.name] ?? 'Working';
  const q = step.args?.query ?? step.args?.cuisine;
  return q && (step.name === 'search_restaurants' || step.name === 'get_menu') ? `${base} for “${String(q)}”` : base;
}

/** A finished step's plain result, e.g. "No restaurants matched" or "4 restaurants found". */
function outcome(step: Step): string {
  if (step.held) return 'Waiting for you';
  const r = step.result ?? '';
  const m = /^(\d+) restaurant\(s\)/.exec(r);
  if (m) return m[1] === '0' ? 'No restaurants matched' : `${m[1]} restaurant${m[1] === '1' ? '' : 's'} found`;
  return r.replace(/\s*\(R\d+\)/g, '');
}

/** Short chips for what a step is filtering by: "spicy", "under ₹300", "veg only". */
function chips(step: Step): string[] {
  const a = step.args ?? {};
  const out: string[] = [];
  if (a.query) out.push(`“${String(a.query)}”`);
  if (a.cuisine) out.push(String(a.cuisine));
  if (a.max_price !== undefined) out.push(`under ₹${a.max_price}`);
  if (a.max_total !== undefined && a.max_price === undefined) out.push(`total under ₹${a.max_total}`);
  if (a.max_eta_minutes !== undefined) out.push(`within ${a.max_eta_minutes} min`);
  if (a.spice_min !== undefined) out.push(`spice ${a.spice_min}+`);
  if (a.spice_max !== undefined) out.push(`spice up to ${a.spice_max}`);
  if (a.veg_only === true) out.push('veg only');
  if (a.min_rating !== undefined) out.push(`${a.min_rating}★ and up`);
  const avoid = (a.exclude_allergens ?? a.avoid_allergens) as string[] | undefined;
  if (avoid?.length) out.push(`no ${value('exclude_allergens', avoid)}`);
  if (a.quantity !== undefined && Number(a.quantity) > 1) out.push(`× ${a.quantity}`);
  return out;
}

/** The call as an AI client would write it: search_restaurants({ query: "spicy", max_price: 300 }). */
function callArgs(step: Step): string {
  const entries = Object.entries(step.args ?? {});
  if (!entries.length) return '';
  return `{ ${entries.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')} }`;
}

/** Before the first step: Genie is reading the message. */
export function Thinking() {
  return <div className="steps busy" role="status"><span className="steps-line"><span className="steps-text shimmer">Thinking…</span></span></div>;
}

/**
 * What Genie did for one reply, kept quiet like other AI apps: one line of plain words while it
 * works, one line when done. Clicking the line shows every step: what it looked for, what it
 * found, and the exact tool call.
 */
export function Steps({ steps, active }: { steps: Step[]; active: boolean }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const running = steps.find((s) => s.result === undefined);
  const busy = Boolean(running) || active;
  const held = steps.some((s) => s.held);
  const failed = steps.some((s) => s.ok === false && !s.held);
  const done = [...new Set(steps.map((s) => (s.held ? 'Waiting for you' : DONE[s.name] ?? s.name)))];
  const last = steps[steps.length - 1]!;
  const totalMs = steps.reduce((n, s) => n + (s.held ? 0 : s.ms ?? 0), 0);

  // While working: say what is happening now, in plain words.
  const nowText = running ? `${doing(running)}…`
    : last.found?.length ? `Found ${last.foundTotal} ${last.name === 'get_menu' ? 'dishes' : last.foundTotal === 1 ? 'restaurant' : 'restaurants'}, choosing the best for you…`
      : 'Putting it together…';
  // When done: what was done, and the headline result.
  const lastFound = [...steps].reverse().find((s) => s.foundTotal !== undefined);
  const summary = `${done.join(', ')}${lastFound ? ` · ${lastFound.foundTotal} found` : ''}`;

  return (
    <div className={`steps${busy ? ' busy' : ''}${open ? ' open' : ''}${held ? ' held' : ''}${failed ? ' failed' : ''}`}>
      <button className="steps-line" type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
        {!busy && <span className="steps-ic" aria-hidden="true"><Icon name={held ? 'clock' : failed ? 'close' : 'check'} /></span>}
        <span className={`steps-text${busy ? ' shimmer' : ''}`} role={busy ? 'status' : undefined}>{busy ? nowText : summary}</span>
        <span className="steps-chev" aria-hidden="true"><Icon name="chevronDown" /></span>
        <span className="sr">{open ? 'Hide what Genie did' : 'Show what Genie did'}</span>
      </button>
      {open && (
        <div className="steps-panel" id={panelId}>
          <ol className="steps-list">
            {steps.map((s, n) => {
              const tags = chips(s);
              const rest = details(s).filter(([k]) => ['Restaurant', 'Dish', 'Order', 'City'].includes(k));
              const res = s.result === undefined ? null : outcome(s);
              return (
                <li key={s.id} className={s.result === undefined ? 'run' : s.held ? 'held' : s.ok === false ? 'bad' : 'ok'}>
                  <span className="sl-n" aria-hidden="true">{n + 1}</span>
                  <div className="sl-body">
                    <div className="sl-top"><b>{s.result === undefined ? doing(s) : s.held ? (DOING[s.name] ?? s.name) : DONE[s.name] ?? s.name}</b>{s.ms !== undefined && !s.held && <span className="sl-ms">{s.ms < 1000 ? `${s.ms} ms` : `${(s.ms / 1000).toFixed(1)} s`}</span>}</div>
                    {(tags.length > 0 || rest.length > 0) && (
                      <p className="sl-row"><i>Looked for</i>{[...tags, ...rest.map(([k, v]) => `${k} ${v}`)].join(' · ')}</p>
                    )}
                    {res && <p className={`sl-row sl-res${/^No restaurants/.test(res) ? ' none' : ''}`}><i>Result</i>{res}</p>}
                    {s.found && s.found.length > 0 && (
                      <ul className="sl-found">
                        {s.found.map((f) => (
                          <li key={f.name + f.restaurant}><DishImage name={f.name} src={f.image_url} /><span><b>{f.name}</b><small>{f.restaurant} · ₹{f.price}</small></span></li>
                        ))}
                        {(s.foundTotal ?? 0) > s.found.length && <li className="more">and {(s.foundTotal ?? 0) - s.found.length} more</li>}
                      </ul>
                    )}
                    <p className="sl-row sl-call"><i>Tool call</i><code>{s.name}({callArgs(s)})</code></p>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="steps-foot">{steps.length} MCP tool call{steps.length > 1 ? 's' : ''}{totalMs ? ` in ${totalMs < 1000 ? `${totalMs} ms` : `${(totalMs / 1000).toFixed(1)} s`}` : ''}. Results are filtered for your diet and allergies before Genie sees them.</p>
        </div>
      )}
    </div>
  );
}
