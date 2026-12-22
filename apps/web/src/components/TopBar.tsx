import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { DIET_LABELS, ALLERGEN_LABELS, type Allergen } from '@twiggy/shared';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { STATUS_SHORT, useTracker } from '../lib/tracker';
import { Brand } from './Brand';
import { Icon } from './Icon';

export function TopBar() {
  const { user, logout } = useAuth();
  const { cart, pulse, panelOpen, togglePanel } = useCart();
  const { live, open } = useTracker();
  const [menu, setMenu] = useState(false);
  const badge = useRef<HTMLSpanElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!pulse || !badge.current) return;
    badge.current.classList.remove('bump');
    void badge.current.offsetWidth;
    badge.current.classList.add('bump');
  }, [pulse]);

  if (!user) return null;
  return (
    <header className="topbar">
      <Link to="/" className="brand-link" aria-label="Twiggy Genie home"><Brand /></Link>
      <div className="chips" aria-label="Your profile">
        <span className="chip">{user.city}</span>
        <span className="chip">{DIET_LABELS[user.diet]}</span>
        {user.allergens.map((a) => <span key={a} className="chip warn">No {ALLERGEN_LABELS[a as Allergen]?.toLowerCase() ?? a}</span>)}
      </div>
      <nav className="nav" aria-label="Main">
        {live && (
          <button className="live-pill" type="button" onClick={() => open(live)} aria-label={`Track order: ${STATUS_SHORT[live.status]}, about ${live.minutes_remaining} minutes`}>
            <i /><span className="lp-status">{STATUS_SHORT[live.status]}</span><span className="lp-min">{live.minutes_remaining} min</span>
          </button>
        )}
        <NavLink to="/" end aria-label="Genie"><Icon name="spark" /><span className="nav-lbl">Genie</span></NavLink>
        <NavLink to="/restaurants" aria-label="Restaurants"><Icon name="store" /><span className="nav-lbl">Restaurants</span></NavLink>
        <NavLink to="/orders" aria-label="Orders"><Icon name="bag" /><span className="nav-lbl">Orders</span></NavLink>
        <NavLink to="/connect" aria-label="Connect AI"><Icon name="plug" /><span className="nav-lbl">Connect AI</span></NavLink>
        <button className={`iconbtn cart-btn${panelOpen ? ' on' : ''}`} type="button" aria-label={`Cart, ${cart?.item_count ?? 0} items`} aria-expanded={panelOpen} onClick={togglePanel}>
          <Icon name="cart" />
          <span className="badge-n" ref={badge}>{cart && cart.item_count > 0 ? cart.item_count : ''}</span>
        </button>
        <div className="menu-wrap">
          <button className="iconbtn" type="button" aria-label="Account menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><Icon name="user" /></button>
          {menu && (
            <div className="menu" role="menu" onMouseLeave={() => setMenu(false)}>
              <p className="menu-name">{user.name}<span>{user.email}</span></p>
              <Link role="menuitem" to="/profile" onClick={() => setMenu(false)}>Profile and allergies</Link>
              <button role="menuitem" type="button" onClick={() => logout().then(() => navigate('/signin'))}><Icon name="logout" />Sign out</button>
            </div>
          )}
        </div>
      </nav>
    </header>
  );
}
