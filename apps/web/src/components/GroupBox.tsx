import { useEffect, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useCart } from '../lib/cart';
import type { GroupView } from '../lib/types';
import { Icon } from './Icon';

/** In the host's cart: start a group order, share the link, see who added what (bonus). */
export function GroupBox() {
  const { cart, refresh, panelOpen } = useCart();
  const [group, setGroup] = useState<GroupView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!panelOpen) return;
    const load = () => api<{ group: GroupView | null }>('/groups/active').then((r) => setGroup(r.group)).catch(() => undefined);
    void load();
    return undefined;
  }, [panelOpen]);

  // While a group is open, keep the host's cart in step with what friends add.
  useEffect(() => {
    if (!group?.open) return;
    const t = setInterval(() => {
      api<{ group: GroupView | null }>('/groups/active').then((r) => setGroup(r.group)).catch(() => undefined);
      void refresh();
    }, 5000);
    return () => clearInterval(t);
  }, [group?.open, refresh]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const start = () => run(async () => setGroup(await api<GroupView>('/groups', { method: 'POST', body: {} })));
  const end = () => run(async () => { await api('/groups/active', { method: 'DELETE' }); setGroup(null); });

  const link = group ? `${location.origin}/g/${group.code}` : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* select manually */ }
  };
  const share = group ? `https://wa.me/?text=${encodeURIComponent(`Join my Twiggy order from ${group.restaurant.name}: add what you'd like here ${link}`)}` : '';

  if (!cart?.restaurant) return null;
  if (!group) {
    return (
      <div className="grp">
        <button className="btn ghost sm grp-start" type="button" disabled={busy} onClick={start}><Icon name="user" />Order with friends</button>
        {error && <p className="form-error small" role="alert">{error}</p>}
      </div>
    );
  }
  return (
    <div className="grp grp-on">
      <div className="grp-head"><Icon name="user" /><b>Group order is open</b><button className="linkbtn" type="button" disabled={busy} onClick={end}>End</button></div>
      <p className="grp-sub">Friends can add dishes from {group.restaurant.name}. Your diet and allergies apply to everything.</p>
      <div className="grp-link">
        <input readOnly value={link} aria-label="Group order link" onFocus={(e) => e.currentTarget.select()} />
        <button className="btn ghost sm" type="button" onClick={copy}><Icon name={copied ? 'check' : 'copy'} />{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <a className="btn sm grp-wa" href={share} target="_blank" rel="noreferrer">Share on WhatsApp</a>
      {group.items.length > 0 && (
        <ul className="grp-items">
          {group.items.map((i) => <li key={i.id}><b>{i.name}</b><span>{i.quantity} × {i.dish}</span></li>)}
        </ul>
      )}
      {error && <p className="form-error small" role="alert">{error}</p>}
    </div>
  );
}
