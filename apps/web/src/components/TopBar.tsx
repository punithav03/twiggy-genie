import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { DIET_LABELS, ALLERGEN_LABELS, type Allergen } from '@twiggy/shared';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { Brand } from './Brand';
import { Icon } from './Icon';

export function TopBar({ onCart }: { onCart?: () => void }) {
  const { user, logout } = useAuth();
  const { cart, pulse } = useCart();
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
        <NavLink to="/" end>Genie</NavLink>
        <NavLink to="/orders">Orders</NavLink>
        <NavLink to="/connect">Connect AI</NavLink>
        <button className="iconbtn" type="button" aria-label={`Cart, ${cart?.item_count ?? 0} items`} onClick={onCart ?? (() => navigate('/'))}>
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
