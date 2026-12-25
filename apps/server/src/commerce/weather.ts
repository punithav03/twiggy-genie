import { cityCentre, type City } from '@twiggy/shared';
import { isTest } from '../config/env';

/**
 * Weather-based suggestions (bonus). Current weather for the user's city from Open-Meteo
 * (free, no key). Only the city centre is sent, never the user's address. Cached 20 minutes
 * per city; any failure simply means no weather suggestion.
 */
export interface CityWeather {
  city: string;
  temp_c: number;
  condition: 'rain' | 'storm' | 'hot' | 'cold' | 'clear' | 'cloudy' | 'fog';
  description: string;
  /** A request for Genie. It names a kind of food, not dishes, since menus differ by city. */
  suggestion: { text: string; icon: 'rain' | 'sun' | 'cold' | 'cloud' } | null;
}

const TTL_MS = 20 * 60_000;
const cache = new Map<string, { at: number; value: CityWeather | null }>();

function describe(code: number, temp: number): Pick<CityWeather, 'condition' | 'description'> {
  if (code >= 95) return { condition: 'storm', description: 'thunderstorms' };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { condition: 'rain', description: code <= 57 ? 'drizzle' : 'rain' };
  if (code === 45 || code === 48) return { condition: 'fog', description: 'fog' };
  if (temp >= 33) return { condition: 'hot', description: `hot (${Math.round(temp)}°C)` };
  if (temp <= 18) return { condition: 'cold', description: `cool (${Math.round(temp)}°C)` };
  return code <= 1 ? { condition: 'clear', description: 'clear skies' } : { condition: 'cloudy', description: 'cloudy' };
}

function suggest(w: Pick<CityWeather, 'condition' | 'city' | 'temp_c'>): CityWeather['suggestion'] {
  switch (w.condition) {
    case 'rain':
    case 'storm': return { text: `It's raining in ${w.city}: something hot and comforting`, icon: 'rain' };
    case 'hot': return { text: `It's ${Math.round(w.temp_c)}° in ${w.city}: something light and cooling`, icon: 'sun' };
    case 'cold':
    case 'fog': return { text: `It's cool in ${w.city}: something warm and filling`, icon: 'cold' };
    default: return null;
  }
}

export async function cityWeather(city: string, fetcher?: typeof fetch): Promise<CityWeather | null> {
  if (!fetcher && isTest) return null; // automated tests never call the internet
  const get = fetcher ?? fetch;
  const hit = cache.get(city);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  let value: CityWeather | null = null;
  try {
    const c = cityCentre(city as City);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lng}&current=temperature_2m,weather_code&timezone=Asia%2FKolkata`;
    const res = await get(url, { signal: AbortSignal.timeout(2500) });
    if (res.ok) {
      const cur = ((await res.json()) as { current?: { temperature_2m?: number; weather_code?: number } }).current;
      if (cur && typeof cur.temperature_2m === 'number' && typeof cur.weather_code === 'number') {
        const d = describe(cur.weather_code, cur.temperature_2m);
        value = { city, temp_c: Math.round(cur.temperature_2m), ...d, suggestion: null };
        value.suggestion = suggest(value);
      }
    }
  } catch { value = null; }
  // A failed lookup is retried after two minutes, not held for the full twenty.
  cache.set(city, { at: value ? Date.now() : Date.now() - TTL_MS + 2 * 60_000, value });
  return value;
}

/** For tests. */
export function clearWeatherCache() { cache.clear(); }
