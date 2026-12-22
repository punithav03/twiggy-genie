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
  const submit = (e: FormEvent) => { e.preventDefault(); void go(() => login(email, password)); };

  return (
    <main className="auth-page">
      <div className="signin">
        <section className="hero">
          <span className="rise"><Brand /></span>
          <h1 className="rise" style={{ '--d': '.08s' } as React.CSSProperties}>Your favourite restaurant, <em>just by asking.</em></h1>
          <p className="lead rise" style={{ '--d': '.16s' } as React.CSSProperties}>Type or speak. Genie finds it, checks your diet and allergies, and orders only when you say yes.</p>
          <div className="hero-media rise" style={{ '--d': '.24s' } as React.CSSProperties}>
            <div className="hero-photo"><img src="/dishes/veg-thali.webp" alt="A colourful Indian thali" /></div>
            <div className="hero-tile t1"><img src="/dishes/paneer-butter-masala.webp" alt="" /></div>
            <div className="hero-tile t2"><img src="/dishes/pani-puri.webp" alt="" /></div>
            <div className="hero-float f1"><img src="/dishes/masala-dosa.webp" alt="" /><span><b>Masala Dosa</b>₹180 · 25 min</span></div>
            <div className="hero-float f2"><span className="hf-ic">✓</span><span><b>Peanut-free</b>checked for you</span></div>
          </div>
          <ul className="points rise" style={{ '--d': '.32s' } as React.CSSProperties}>
            <li><Icon name="shield" />Allergy-safe, always</li><li><Icon name="check" />Preview before every order</li><li><Icon name="spark" />Works in Claude and ChatGPT</li>
          </ul>
        </section>
        <section className="auth">
          <form className="card rise" style={{ '--d': '.2s' } as React.CSSProperties} onSubmit={submit} noValidate>
            <h2>Welcome back</h2>
            <label htmlFor="email">Email</label>
            <input id="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <label htmlFor="password">Password</label>
            <input id="password" type="password" autoComplete="current-password" placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="btn primary" type="submit" disabled={busy}>{busy ? <span className="spinner light" aria-hidden="true" /> : null}Sign in</button>
            <p className="muted small">New to Twiggy? <Link to="/signup">Create an account</Link></p>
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
      </div>
    </main>
  );
}
