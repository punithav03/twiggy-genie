import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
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
  const { pathname } = useLocation();
  useEffect(() => { setMenu(false); }, [pathname]);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

  useEffect(() => {
    if (!pulse || !badge.current) return;
    badge.current.classList.remove('bump');
    void badge.current.offsetWidth;
    badge.current.classList.add('bump');
  }, [pulse]);

  // Already on Genie? The logo and the Genie tab start a fresh home screen. From another page they
  // just come back, with the chat as you left it.
  const goHome = () => { if (location.pathname === '/') window.dispatchEvent(new Event('twiggy:home')); };

  if (!user) return null;
  const foodProfile = `${DIET_LABELS[user.diet]}${user.allergens.length ? ` · no ${user.allergens.map((x) => ALLERGEN_LABELS[x as Allergen]?.toLowerCase() ?? x).join(', ')}` : ''}`;
  const accountMenu = (
    <div className="menu" role="menu">
      <p className="menu-name">{user.name}<span>{user.email}</span></p>
      <Link role="menuitem" to="/profile" onClick={() => setMenu(false)}><Icon name="user" />Profile and allergies</Link>
      <Link role="menuitem" to="/connect" onClick={() => setMenu(false)}><Icon name="plug" />Connect AI apps</Link>
      <button role="menuitem" type="button" onClick={() => logout().then(() => navigate('/signin'))}><Icon name="logout" />Sign out</button>
    </div>
  );
  return (
    <>
    <header className="topbar">
      <Link to="/" className="brand-link" aria-label="Twiggy Genie home" onClick={goHome}><Brand /></Link>
      {/* The home page docks its Ask Genie box here as you scroll. */}
      <div className="tb-mid"><div id="tb-slot" className="tb-slot" /></div>
      <nav className="nav" aria-label="Main">
        {live && (
          <button className="live-pill" type="button" onClick={() => open(live)} aria-label={`Track order: ${STATUS_SHORT[live.status]}, about ${live.minutes_remaining} minutes`}>
            <i /><span className="lp-status">{STATUS_SHORT[live.status]}</span><span className="lp-min">{live.minutes_remaining} min</span>
          </button>
        )}
        <NavLink to="/" end aria-label="Genie" onClick={goHome}><Icon name="spark" /><span className="nav-lbl">Genie</span></NavLink>
        <NavLink to="/restaurants" aria-label="Restaurants"><Icon name="store" /><span className="nav-lbl">Restaurants</span></NavLink>
        <NavLink to="/orders" aria-label="Orders"><Icon name="bag" /><span className="nav-lbl">Orders</span></NavLink>
        <NavLink to="/connect" aria-label="Connect AI"><Icon name="plug" /><span className="nav-lbl">Connect AI</span></NavLink>
        {/* Your food profile, in one place: what every search and order is checked against. */}
        <Link to="/profile" className="diet-chip" aria-label={`Your food profile: ${foodProfile}. Checked on every order. Edit`} title="Checked on every order · tap to edit">
          <Icon name="shield" /><span>{foodProfile}</span>
        </Link>
        <button className={`iconbtn cart-btn${panelOpen ? ' on' : ''}`} type="button" aria-label={`Cart, ${cart?.item_count ?? 0} items`} aria-expanded={panelOpen} onClick={togglePanel}>
          <Icon name="cart" />
          <span className="badge-n" ref={badge}>{cart && cart.item_count > 0 ? cart.item_count : ''}</span>
        </button>
        <div className="menu-wrap">
          <button className="iconbtn acct-btn" type="button" aria-label="Account menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><Icon name="user" /></button>
          {menu && accountMenu}
        </div>
      </nav>
    </header>
    {/* Phone: app-style tabs at the bottom; the top bar keeps only the logo, live order and cart. */}
    <nav className="tabbar" aria-label="Main">
      <NavLink to="/" end><Icon name="spark" /><span>Genie</span></NavLink>
      <NavLink to="/restaurants"><Icon name="store" /><span>Restaurants</span></NavLink>
      <NavLink to="/orders"><Icon name="bag" /><span>Orders</span></NavLink>
      <button type="button" className={menu || /^\/(profile|connect)/.test(pathname) ? 'active' : ''} aria-expanded={menu} onClick={() => setMenu((m) => !m)}><Icon name="user" /><span>Account</span></button>
    </nav>
    {menu && <button className="menu-scrim" type="button" aria-label="Close menu" onClick={() => setMenu(false)} />}
    </>
  );
}
