import { afterEach, describe, expect, it } from 'vitest';
import { cityWeather, clearWeatherCache } from '../src/commerce/weather';

const fake = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;
afterEach(() => clearWeatherCache());

describe('weather suggestions (bonus)', () => {
  it('rain suggests something hot', async () => {
    const w = await cityWeather('Mumbai', fake({ current: { temperature_2m: 26.4, weather_code: 63 } }));
    expect(w).toMatchObject({ city: 'Mumbai', temp_c: 26, condition: 'rain' });
    expect(w!.suggestion!.text).toMatch(/raining in Mumbai: something hot/);
  });
  it('heat suggests something light', async () => {
    const w = await cityWeather('Chennai', fake({ current: { temperature_2m: 35.2, weather_code: 0 } }));
    expect(w).toMatchObject({ condition: 'hot', temp_c: 35 });
    expect(w!.suggestion!.text).toMatch(/35° in Chennai: something light/);
  });
  it('cool weather suggests something warm; pleasant weather suggests nothing', async () => {
    expect((await cityWeather('Delhi', fake({ current: { temperature_2m: 12, weather_code: 2 } })))!.suggestion!.text).toMatch(/cool in Delhi: something warm/);
    expect((await cityWeather('Pune', fake({ current: { temperature_2m: 25, weather_code: 1 } })))!.suggestion).toBeNull();
  });
  it('an outage means no suggestion, not an error, and only the city centre is sent', async () => {
    let url = '';
    const spy = (async (u: string) => { url = u; return { ok: false, json: async () => ({}) }; }) as unknown as typeof fetch;
    expect(await cityWeather('Bengaluru', spy)).toBeNull();
    expect(url).toContain('latitude=12.9756&longitude=77.6066'); // Bengaluru city centre, not a user's address
  });
  it('never calls the internet in tests unless a fetcher is given', async () => {
    expect(await cityWeather('Mumbai')).toBeNull();
  });
});
