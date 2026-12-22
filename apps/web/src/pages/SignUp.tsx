import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Brand } from '../components/Brand';
import { Field, ProfileFields, emptyProfile, fieldErrors } from '../components/ProfileForm';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { User } from '../lib/types';

export function SignUp() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [profile, setProfile] = useState(emptyProfile);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const r = await api<{ user: User }>('/auth/signup', { body: { ...profile, email, password } });
      setUser(r.user);
      navigate('/');
    } catch (err) { setErrors(fieldErrors(err)); } finally { setBusy(false); }
  };

  return (
    <main className="auth-page narrow">
      <form className="card wide-card rise" onSubmit={submit} noValidate>
        <Link to="/signin" className="brand-link"><Brand /></Link>
        <h2>Create your account</h2>
        <p className="muted">Genie uses your diet and allergies on every order, in this app and in any AI assistant you connect.</p>
        <Field id="su-email" label="Email" error={errors.email}><input id="su-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field id="su-password" label="Password (at least 8 characters)" error={errors.password}><input id="su-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} /></Field>
        <ProfileFields value={profile} onChange={setProfile} errors={errors} />
        {errors.form && <p className="form-error" role="alert">{errors.form}</p>}
        <button className="btn primary" type="submit" disabled={busy}>{busy && <span className="spinner light" aria-hidden="true" />}Create account</button>
        <p className="muted small">Already have an account? <Link to="/signin">Sign in</Link></p>
      </form>
    </main>
  );
}
