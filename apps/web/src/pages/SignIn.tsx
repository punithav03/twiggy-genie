import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Brand } from '../components/Brand';
import { Icon } from '../components/Icon';
import { errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';

const DEMOS = [
  { account: 'veg', tag: 'veg', label: 'Veg', who: 'Asha · peanut-free · Bengaluru' },
  { account: 'jain', tag: 'jain', label: 'Jain', who: 'Ravi · gluten-free · Mumbai' },
  { account: 'nonveg', tag: 'nv', label: 'Non-veg', who: 'Karthik · no shellfish · Chennai' },
] as const;

export function SignIn() {
  const { login, demo } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const go = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await fn(); navigate('/'); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) { setError('Enter your email and password, or try a demo account below.'); return; }
    void go(() => login(email.trim(), password));
  };

  return (
    <main className="login">
      <section className="login-side" aria-label="About Twiggy Genie">
        <Brand />
        <div className="ls-copy">
          <h1>Your favourite restaurant, <em>just by asking.</em></h1>
          <p className="ls-lead">Tell Genie what you feel like. It finds food that fits your diet and allergies, and orders only when you say yes.</p>
        </div>
        <ul className="ls-points">
          <li><span className="ls-ic"><Icon name="shield" /></span><span><b>Allergy-safe, always</b>Only food that fits your diet and allergies.</span></li>
          <li><span className="ls-ic"><Icon name="receipt" /></span><span><b>Preview before every order</b>Nothing is ordered until you say yes.</span></li>
          <li><span className="ls-ic"><Icon name="spark" /></span><span><b>Works in Claude and ChatGPT</b>Connect your AI app with one link.</span></li>
        </ul>
        <div className="ls-dishes" aria-hidden="true">
          {['masala-dosa', 'paneer-butter-masala', 'hyderabadi-chicken-biryani', 'pani-puri', 'gulab-jamun'].map((d) => <img key={d} src={`/dishes/${d}.webp`} alt="" />)}
          <span>Real dishes from restaurants in 6 cities</span>
        </div>
      </section>
      <section className="login-main">
        <form className="login-card" onSubmit={submit} noValidate>
          <div className="lc-brand"><Brand /></div>
          <h2>Welcome back</h2>
          <p className="lc-sub">Sign in, or try a demo account below.</p>
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="current-password" placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn primary" type="submit" disabled={busy}>{busy ? <span className="spinner light" aria-hidden="true" /> : null}Sign in</button>
          <p className="muted small lc-new">New to Twiggy? <Link to="/signup">Create an account</Link></p>
          <div className="divider"><span>or try a demo account</span></div>
          <div className="demos">
            {DEMOS.map((d) => (
              <button key={d.account} className="btn demo" type="button" disabled={busy} onClick={() => go(() => demo(d.account))}>
                <span className={`tag ${d.tag}`}>{d.label}</span>{d.who}
              </button>
            ))}
          </div>
        </form>
      </section>
    </main>
  );
}
