import { useEffect, useState, type FormEvent } from 'react';
import { DEFAULT_BUDGET } from '@twiggy/shared';
import { api, ApiError, errorMessage } from '../lib/api';
import type { Meta, User } from '../lib/types';

export interface ProfileValues {
  name: string;
  city: string;
  area: string;
  address: string;
  diet: string;
  allergens: string[];
  budget: number;
}

export const emptyProfile = (): ProfileValues => ({ name: '', city: 'Bengaluru', area: '', address: '', diet: 'veg', allergens: [], budget: DEFAULT_BUDGET });
export const fromUser = (u: User): ProfileValues => ({ name: u.name, city: u.city, area: u.area, address: u.address, diet: u.diet, allergens: u.allergens, budget: u.budget });

/** Profile fields shared by sign-up and the profile page. Field errors come from the server's validation. */
export function ProfileFields({ value, onChange, errors }: { value: ProfileValues; onChange: (v: ProfileValues) => void; errors: Record<string, string> }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  useEffect(() => { api<Meta>('/meta').then(setMeta).catch(() => undefined); }, []);
  const areas = meta?.cities.find((c) => c.name === value.city)?.areas ?? [];
  const set = (patch: Partial<ProfileValues>) => onChange({ ...value, ...patch });
  useEffect(() => {
    if (areas.length && !areas.includes(value.area)) set({ area: areas[0]! });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.city, areas.length]);

  return (
    <>
      <Field id="name" label="Your name" error={errors.name}><input id="name" autoComplete="name" value={value.name} onChange={(e) => set({ name: e.target.value })} required /></Field>
      <div className="row2">
        <Field id="city" label="City" error={errors.city}>
          <select id="city" value={value.city} onChange={(e) => set({ city: e.target.value })}>{meta?.cities.map((c) => <option key={c.name}>{c.name}</option>)}</select>
        </Field>
        <Field id="area" label="Area" error={errors.area}>
          <select id="area" value={value.area} onChange={(e) => set({ area: e.target.value })}>{areas.map((a) => <option key={a}>{a}</option>)}</select>
        </Field>
      </div>
      <Field id="address" label="Delivery address" error={errors.address}><input id="address" autoComplete="street-address" placeholder="Flat, building, street" value={value.address} onChange={(e) => set({ address: e.target.value })} required /></Field>
      <fieldset className="pills-field">
        <legend>Diet</legend>
        <div className="pills">{meta?.diets.map((d) => (
          <label key={d.value} className={`pill-opt${value.diet === d.value ? ' on' : ''}`}><input type="radio" name="diet" value={d.value} checked={value.diet === d.value} onChange={() => set({ diet: d.value })} />{d.label}</label>
        ))}</div>
        {errors.diet && <p className="field-error">{errors.diet}</p>}
      </fieldset>
      <fieldset className="pills-field">
        <legend>Allergies <span className="muted">(Genie will never add these)</span></legend>
        <div className="pills">{meta?.allergens.map((a) => {
          const on = value.allergens.includes(a.value);
          return <label key={a.value} className={`pill-opt${on ? ' on warn' : ''}`}><input type="checkbox" checked={on} onChange={() => set({ allergens: on ? value.allergens.filter((x) => x !== a.value) : [...value.allergens, a.value] })} />{a.label}</label>;
        })}</div>
      </fieldset>
      <Field id="budget" label="Usual budget per order (₹)" error={errors.budget}><input id="budget" type="number" min={50} max={100000} step={10} value={value.budget} onChange={(e) => set({ budget: Number(e.target.value) })} /></Field>
    </>
  );
}

export function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: React.ReactNode }) {
  return <div className="field"><label htmlFor={id}>{label}</label>{children}{error && <p className="field-error" id={`${id}-error`}>{error}</p>}</div>;
}

/** Turns a server VALIDATION_ERROR into { field: message }. */
export function fieldErrors(e: unknown): Record<string, string> {
  if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
    const issues = (e.details as { issues?: Array<{ path: string; message: string }> } | undefined)?.issues ?? [];
    return Object.fromEntries(issues.map((i) => [i.path || 'form', i.message]));
  }
  return { form: errorMessage(e) };
}

export type SubmitHandler = (e: FormEvent) => void;
