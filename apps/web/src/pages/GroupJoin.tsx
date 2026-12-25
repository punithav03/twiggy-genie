import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ALLERGEN_LABELS, type Allergen } from '@twiggy/shared';
import { Brand } from '../components/Brand';
import { DishImage, Spice, VegMark } from '../components/DishCard';
import { Icon } from '../components/Icon';
import { api, errorMessage } from '../lib/api';
import type { GroupView, MenuResult } from '../lib/types';

/** A friend's identity on this device: no account needed for group orders. */
function guestIdentity() {
  let id = localStorage.getItem('twiggy.guestId');
  // randomUUID exists only on https and localhost; a phone on plain http still needs an id.
  if (!id) { id = `g-${crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`}`; localStorage.setItem('twiggy.guestId', id); }
  return { id, name: localStorage.getItem('twiggy.guestName') ?? '' };
}

/** Join a group order from a shared link and add dishes to the host's cart (bonus). */
export function GroupJoin() {
  const { code = '' } = useParams();
  const me = useMemo(guestIdentity, []);
  const [name, setName] = useState(me.name);
  const [named, setNamed] = useState(Boolean(me.name));
  const [group, setGroup] = useState<GroupView | null>(null);
  const [menu, setMenu] = useState<MenuResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => api<GroupView>(`/groups/${code}?guest_id=${me.id}`).then(setGroup).catch((e) => setError(errorMessage(e))), [code, me.id]);
  useEffect(() => {
    void load();
    api<MenuResult>(`/groups/${code}/menu`).then(setMenu).catch(() => undefined);
    const t = setInterval(load, 5000); // see what friends add
    return () => clearInterval(t);
  }, [code, load]);

  const run = async (key: string, fn: () => Promise<GroupView>) => {
    setBusy(key);
    setError('');
    try { setGroup(await fn()); } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); }
  };
  const add = (dishId: string) => run(dishId, () => api<GroupView>(`/groups/${code}/items`, { body: { guest_id: me.id, name: name.trim(), dish_id: dishId, quantity: 1 } }));
  const remove = (itemId: number) => run(`rm${itemId}`, () => api<GroupView>(`/groups/${code}/items/${itemId}?guest_id=${me.id}`, { method: 'DELETE' }));
  const saveName = () => { if (!name.trim()) return; localStorage.setItem('twiggy.guestName', name.trim()); setNamed(true); };

  const mine = group?.items.filter((i) => i.mine) ?? [];
  const others = group?.items.filter((i) => !i.mine) ?? [];
  const total = (group?.items ?? []).reduce((s, i) => s + i.price * i.quantity, 0);

  return (
    <main className="group-page">
      <header className="gp-top"><Link to="/" className="brand-link" aria-label="Twiggy Genie"><Brand /></Link></header>
      {!group && !error && <div className="boot"><span className="spinner" /></div>}
      {error && !group && <div className="gp-card gp-error"><Icon name="close" /><p>{error}</p></div>}
      {group && (
        <>
          <section className="gp-hero">
            <span className="gp-badge"><Icon name="user" />Group order</span>
            <h1>Join {group.host}'s order from {group.restaurant.name}</h1>
            <p>Add what you'd like. {group.host} reviews everything and places the order.</p>
            <p className="gp-rules"><Icon name="shield" />Only dishes that fit {group.host}'s needs are shown: {group.rules}.</p>
            {!group.open && <p className="notice" role="status">This group order is closed. Ask {group.host} for a new link.</p>}
          </section>

          {group.open && !named && (
            <form className="gp-card gp-name" onSubmit={(e) => { e.preventDefault(); saveName(); }}>
              <label htmlFor="gname">Your name, so {group.host} knows who picked what</label>
              <div><input id="gname" value={name} maxLength={30} placeholder="e.g. Priya" onChange={(e) => setName(e.target.value)} autoFocus /><button className="btn primary" type="submit" disabled={!name.trim()}>Continue</button></div>
            </form>
          )}

          <section className="gp-card gp-picks" aria-label="What everyone added">
            <div className="gp-picks-head"><b>Everyone's picks</b><span>{group.items.length ? `₹${total}` : ''}</span></div>
            {group.items.length === 0 && <p className="muted small">Nothing yet. Be the first!</p>}
            <ul>
              {[...mine, ...others].map((i) => (
                <li key={i.id}>
                  <DishImage name={i.dish} className="thumb sm" />
                  <span className="gp-who">{i.mine ? 'You' : i.name}</span>
                  <span className="gp-dish">{i.quantity} × {i.dish}</span>
                  <b>₹{i.price * i.quantity}</b>
                  {i.mine && group.open && <button className="iconbtn gp-rm" type="button" aria-label={`Remove ${i.dish}`} disabled={busy === `rm${i.id}`} onClick={() => remove(i.id)}><Icon name="close" /></button>}
                </li>
              ))}
            </ul>
          </section>

          {error && <p className="form-error" role="alert">{error}</p>}

          {group.open && named && (
            <section aria-label="Menu">
              <div className="gp-menu-head"><h2>{group.restaurant.name} menu</h2><span className="muted small">Adding as <b>{name}</b> · <button type="button" className="linkbtn" onClick={() => setNamed(false)}>change</button></span></div>
              {!menu && <div className="grid-d">{Array.from({ length: 6 }, (_, k) => <div key={k} className="dish-card skeleton" />)}</div>}
              {menu && (
                <div className="grid-d">
                  {menu.dishes.map((d) => (
                    <article key={d.id} className="dish-card">
                      <div className="dc-photo"><DishImage name={d.name} src={d.image_url} /><span className="dc-rating"><Icon name="star" />{d.rating.toFixed(1)}</span></div>
                      <div className="dc-body">
                        <div className="dc-title"><VegMark type={d.veg_type} /><h3>{d.name}</h3></div>
                        <div className="dc-meta"><Spice level={d.spice_level} /><span><Icon name="clock" />{d.eta_minutes} min</span></div>
                        {d.allergens.length > 0 && <p className="dc-allergens">Contains {d.allergens.map((a) => ALLERGEN_LABELS[a as Allergen]?.toLowerCase() ?? a).join(', ')}</p>}
                        <div className="dc-foot"><b className="dc-price">₹{d.price}</b>
                          <button className="btn add" type="button" disabled={busy === d.id} onClick={() => add(d.id)} aria-label={`Add ${d.name}`}>{busy === d.id ? <span className="spinner" aria-hidden="true" /> : <Icon name="plus" />}Add</button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </main>
  );
}
