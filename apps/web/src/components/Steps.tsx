import { useId, useState } from 'react';
import { ALLERGEN_LABELS, type Allergen } from '@twiggy/shared';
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

/**
 * Genie's working steps for one reply, as a single line: a spinner with plain words while it works,
 * then a summary you can open to see each step, what it looked for and what it found.
 */
export function Steps({ steps, active }: { steps: Step[]; active: boolean }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const running = steps.find((s) => s.result === undefined);
  const busy = Boolean(running) || active;
  const held = steps.some((s) => s.held);
  const failed = steps.some((s) => s.ok === false && !s.held);
  const done = [...new Set(steps.map((s) => (s.held ? 'Waiting for you' : DONE[s.name] ?? s.name)))];

  const headline = running ? `${doing(running)}…` : busy ? 'Thinking…' : done.join(' · ');
  return (
    <div className={`steps enter${busy ? ' busy' : ''}${open ? ' open' : ''}${held ? ' held' : ''}${failed ? ' failed' : ''}`}>
      <button className="steps-head" type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
        <span className="steps-ic" aria-hidden="true">{busy ? <span className="steps-spin" /> : <Icon name={held ? 'clock' : failed ? 'close' : 'check'} />}</span>
        <span className={`steps-text${busy ? ' shimmer' : ''}`}>{headline}</span>
        {steps.length > 1 && <span className="steps-count">{steps.length} steps</span>}
        <span className="steps-chev" aria-hidden="true"><Icon name="back" /></span>
        <span className="sr">{open ? 'Hide details' : 'Show details'}</span>
      </button>
      {open && (
        <ol className="steps-list" id={panelId}>
          {steps.map((s) => {
            const rows = details(s);
            const res = s.result === undefined ? null : outcome(s);
            return (
              <li key={s.id} className={s.result === undefined ? 'run' : s.held ? 'held' : s.ok === false ? 'bad' : 'ok'}>
                <span className="sl-ic" aria-hidden="true"><Icon name={ICON[s.name] ?? 'spark'} /></span>
                <div className="sl-body">
                  <b>{s.result === undefined ? doing(s) : s.held ? (DOING[s.name] ?? s.name) : DONE[s.name] ?? s.name}</b>
                  {rows.length > 0 && <div className="sl-args">{rows.map(([k, v]) => <span key={k}><i>{k}</i>{v}</span>)}</div>}
                  {res && <p className={`sl-res${/^No restaurants/.test(res) ? ' none' : ''}`}>{res}</p>}
                  <code className="sl-tech">{s.name}{s.ms !== undefined && !s.held ? ` · ${s.ms} ms` : ''}</code>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
