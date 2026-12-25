import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Brand } from '../components/Brand';
import { Icon } from '../components/Icon';
import { errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';

const DEMOS = [
  { account: 'veg', tag: 'veg', label: 'Veg', name: 'Asha', who: 'Vegetarian · no peanut · Bengaluru' },
  { account: 'jain', tag: 'jain', label: 'Jain', name: 'Ravi', who: 'Jain · no gluten · Mumbai' },
  { account: 'nonveg', tag: 'nv', label: 'Non-veg', name: 'Karthik', who: 'Non-veg · no shellfish · Chennai' },
] as const;

/** The photo wall: three columns of real dishes from the menu. */
const WALL = [
  ['masala-dosa', 'pav-bhaji', 'gulab-jamun', 'veg-hakka-noodles'],
  ['paneer-butter-masala', 'hyderabadi-chicken-biryani', 'medu-vada', 'kadai-paneer'],
  ['chole-bhature', 'idli-sambar', 'pani-puri', 'rogan-josh'],
];

/** What the left side plays: a craving, what the customer says, and the dish Genie finds. */
const SCENES = [
  { craving: 'something spicy', ask: 'something spicy, under ₹300', dish: 'Chilli Paneer', slug: 'chilli-paneer', note: 'Fits your diet · about 25 min' },
  { craving: 'something sweet', ask: 'kuch meetha chahiye', dish: 'Gulab Jamun', slug: 'gulab-jamun', note: 'No peanuts · about 30 min' },
  { craving: 'biryani tonight', ask: 'biryani for two, not too spicy', dish: 'Veg Dum Biryani', slug: 'veg-dum-biryani', note: 'Serves two · about 35 min' },
  { craving: 'your usual', ask: 'my usual, please', dish: 'Masala Dosa', slug: 'masala-dosa', note: 'Ordered 4 times · about 20 min' },
] as const;

/** Plays the scenes in a loop: message, Genie looking, dish found, added. Still when motion is reduced. */
function useScene() {
  const [scene, setScene] = useState(0);
  const [step, setStep] = useState(0); // 0 message · 1 looking · 2 dish · 3 added
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setStep(3); return undefined; }
    const waits = [1000, 900, 1500, 1500];
    const t = setTimeout(() => {
      if (step < 3) setStep(step + 1);
      else { setStep(0); setScene((n) => (n + 1) % SCENES.length); }
    }, waits[step]);
    return () => clearTimeout(t);
  }, [scene, step]);
  return { scene: SCENES[scene]!, step };
}

export function SignIn() {
  const { scene, step } = useScene();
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
      <section className="lg-side" aria-label="About Twiggy Genie">
        <div className="lg-wall" aria-hidden="true">
          {WALL.map((col, i) => <div key={i} className="lg-col">{[...col, ...col].map((d, k) => <img key={k} src={`/dishes/${d}.webp`} alt="" />)}</div>)}
        </div>
        <div className="lg-top"><Brand /></div>
        <div className="lg-pitch">
          <div className="lg-chat" aria-hidden="true">
            <p key={`you-${scene.slug}`} className="lg-you">{scene.ask}</p>
            {step === 1 && <p className="lg-looking"><i /><i /><i />Genie is looking</p>}
            {step >= 2 && (
              <div key={`dish-${scene.slug}`} className={`lg-genie${step === 3 ? ' added' : ''}`}>
                <img src={`/dishes/${scene.slug}.webp`} alt="" />
                <span><b>{scene.dish}</b><small>{scene.note}</small></span>
                <i>{step === 3 ? <><Icon name="check" />Added</> : <><Icon name="plus" />Add</>}</i>
              </div>
            )}
          </div>
          <h1 aria-label="Craving something? Just ask.">
            <span aria-hidden="true">Craving</span>
            <em key={scene.craving} aria-hidden="true">{scene.craving}?</em>
            <span aria-hidden="true">Just ask.</span>
          </h1>
          <p className="lg-lead">Genie finds dishes that fit your diet and allergies, and places the order only when you say yes.</p>
        </div>
      </section>
      <section className="lg-main">
        <form className="lg-form" onSubmit={submit} noValidate>
          <div className="lg-form-brand"><Brand /></div>
          <h2>Welcome back</h2>
          <p className="lg-sub">Start in one tap with a demo profile, or sign in.</p>
          <div className="lg-demos" role="group" aria-label="Demo accounts">
            {DEMOS.map((d) => (
              <button key={d.account} className="lg-demo" type="button" disabled={busy} onClick={() => go(() => demo(d.account))} aria-label={`${d.name} · ${d.who}`}>
                <span className={`lg-av ${d.tag}`} aria-hidden="true">{d.name[0]}</span>
                <span className="lg-who"><b>{d.name}</b><small>{d.who}</small></span>
                <Icon name="send" />
              </button>
            ))}
          </div>
          <div className="divider"><span>or sign in with email</span></div>
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="current-password" placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn primary" type="submit" disabled={busy}>{busy ? <span className="spinner light" aria-hidden="true" /> : null}Sign in</button>
          <p className="muted small lg-new">New to Twiggy? <Link to="/signup">Create an account</Link></p>
        </form>
      </section>
    </main>
  );
}
