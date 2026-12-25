import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { DishImage } from '../components/DishCard';
import { Icon } from '../components/Icon';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { SearchResult } from '../lib/types';

const CUISINES = ['All', 'North Indian', 'South Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Desserts', 'Seafood'];

export function Restaurants() {
  const { user } = useAuth();
  const [cuisine, setCuisine] = useState('All');
  const [query, setQuery] = useState('');
  const [applied, setApplied] = useState('');
  const [openOnly, setOpenOnly] = useState(true);
  const [data, setData] = useState<SearchResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const q = new URLSearchParams({ limit: '50', open_only: String(openOnly) });
    if (cuisine !== 'All') q.set('cuisine', cuisine);
    if (applied) q.set('query', applied);
    setData(null);
    setError('');
    let current = true; // a slower, older request must not overwrite the newer one
    api<SearchResult>(`/restaurants?${q}`).then((d) => { if (current) setData(d); }).catch((e) => { if (current) setError(errorMessage(e)); });
    return () => { current = false; };
  }, [cuisine, applied, openOnly]);

  const submit = (e: FormEvent) => { e.preventDefault(); setApplied(query.trim()); };

  return (
    <main className="page wide">
      <div className="page-head">
        <div>
          <h1>Restaurants in {user?.city}</h1>
          <p className="muted">Only dishes that fit your diet and allergies are shown.</p>
        </div>
        <form className="search-box" onSubmit={submit} role="search">
          <Icon name="search" />
          <label className="sr" htmlFor="rq">Search dishes or restaurants</label>
          <input id="rq" placeholder="Search dosa, paneer, biryani…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {applied && <button type="button" className="iconbtn" aria-label="Clear search" onClick={() => { setQuery(''); setApplied(''); }}><Icon name="close" /></button>}
        </form>
      </div>
      <div className="filters" role="toolbar" aria-label="Filters">
        {CUISINES.map((c) => <button key={c} type="button" className={`pill${cuisine === c ? ' on' : ''}`} aria-pressed={cuisine === c} onClick={() => setCuisine(c)}>{c}</button>)}
        <label className="toggle"><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />Open now</label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!data && !error && <div className="grid-r">{Array.from({ length: 6 }, (_, i) => <div key={i} className="rest-card skeleton" />)}</div>}
      {data && data.results.length === 0 && <div className="empty"><Icon name="store" /><p>No restaurants match. Try another cuisine or search.</p></div>}
      {data && data.results.length > 0 && (
        <div className="grid-r">
          {data.results.map((r) => (
            <Link key={r.id} to={`/restaurants/${r.id}`} className={`rest-card${r.is_open ? '' : ' closed'}`}>
              <div className="rc-cover">
                <DishImage name={r.top_dishes[0]?.name ?? r.name} src={r.cover_url} />
                {!r.is_open && <span className="rc-closed">Closed now · opens {r.open_hours.split('-')[0]}</span>}
                <span className="rc-eta"><Icon name="clock" />{r.eta_minutes} min</span>
              </div>
              <div className="rc-body">
                <div className="rc-row"><h3>{r.name}</h3><span className="rating"><Icon name="star" />{r.rating.toFixed(1)}</span></div>
                <p className="muted small">{r.cuisine} · {'₹'.repeat(Math.max(1, r.price_band))} · {r.distance_km} km</p>
                <div className="rc-dishes">
                  {r.top_dishes.map((d) => <span key={d.id}><DishImage name={d.name} src={d.image_url} />{d.name}</span>)}
                </div>
                <p className="rc-count">{r.matching_dish_count} dishes for you</p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
