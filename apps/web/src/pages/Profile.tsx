import { useState, type FormEvent } from 'react';
import { ProfileFields, fieldErrors, fromUser } from '../components/ProfileForm';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import type { User } from '../lib/types';

export function Profile() {
  const { user, setUser } = useAuth();
  const { refresh } = useCart();
  const [value, setValue] = useState(() => fromUser(user!));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setSaved('');
    try {
      const r = await api<{ user: User; removed_from_cart: string[] }>('/me', { method: 'PUT', body: value });
      setUser(r.user);
      await refresh();
      setSaved(r.removed_from_cart.length ? `Saved. Removed from your cart because they no longer fit: ${r.removed_from_cart.join(', ')}.` : 'Saved.');
    } catch (err) { setErrors(fieldErrors(err)); } finally { setBusy(false); }
  };

  return (
    <main className="page">
      <form className="card wide-card" onSubmit={submit} noValidate>
        <h1 className="page-title">Profile and allergies</h1>
        <p className="muted">Genie and every connected AI app follow these on every order. Changing them re-checks your cart.</p>
        <ProfileFields value={value} onChange={setValue} errors={errors} />
        {errors.form && <p className="form-error" role="alert">{errors.form}</p>}
        {saved && <p className="form-ok" role="status">{saved}</p>}
        <button className="btn primary" type="submit" disabled={busy}>Save</button>
      </form>
    </main>
  );
}
