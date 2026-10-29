import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWeather, validWeatherUrl, validUSCoordinates, clearWeatherCacheForTests } from '../server/weather.js';

const now = Date.parse('2026-10-28T14:00:00Z');
function json(value: unknown, status = 200) { return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/geo+json' } }); }
function hourly() { return { properties: { updateTime: '2026-10-28T13:00:00Z', periods: [{
  startTime: '2026-10-28T11:00:00-07:00', endTime: '2026-10-28T12:00:00-07:00',
  temperature: 65, temperatureUnit: 'F', probabilityOfPrecipitation: { value: 70 }, windSpeed: '5 to 10 mph', shortForecast: 'Rain',
}] } }; }
function provider() {
  return vi.fn<typeof fetch>().mockResolvedValueOnce(json({ properties: { forecastHourly: 'https://api.weather.gov/gridpoints/MTR/85,105/forecast/hourly', gridId: 'MTR', gridX: 85, gridY: 105 } })).mockResolvedValueOnce(json(hourly()));
}
afterEach(clearWeatherCacheForTests);
describe('fixed-host NWS weather', () => {
  it('rejects SSRF, embedded credentials, ports and redirects to foreign hosts', () => {
    for (const raw of ['http://api.weather.gov/points/1,2', 'https://evil.example/forecast', 'https://api.weather.gov@evil.example/', 'https://a:pw@api.weather.gov/', 'https://api.weather.gov:444/']) expect(() => validWeatherUrl(raw)).toThrow();
    expect(validWeatherUrl('https://api.weather.gov/gridpoints/MTR/85,105/forecast/hourly').hostname).toBe('api.weather.gov');
    expect(validUSCoordinates(NaN, -122)).toBe(false);
    expect(validUSCoordinates(37.8, -122.2)).toBe(true);
  });
  it('normalizes hourly data, preserves provenance and caches by rounded coordinates', async () => {
    const fetcher = provider();
    const snapshot = await getWeather('l1', 37.8, -122.2, fetcher, now);
    expect(snapshot.source).toBe('nws');
    expect(snapshot.grid).toBe('MTR/85/105');
    expect(snapshot.generatedAt).toBe('2026-10-28T13:00:00Z');
    expect(snapshot.periods[0]).toMatchObject({ tempF: 65, rainPercent: 70, windMph: 10 });
    const cached = await getWeather('l2', 37.8, -122.2, fetcher, now + 5000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(cached.locationId).toBe('l2');
    expect(String(fetcher.mock.calls[0]?.[0])).toBe('https://api.weather.gov/points/37.8,-122.2');
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
    expect(fetcher.mock.calls[0]?.[1]?.headers).toHaveProperty('User-Agent');
  });
  it('never follows a malicious forecast URL or fabricates sunshine after a failure', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({ properties: { forecastHourly: 'https://127.0.0.1/internal' } }));
    const snapshot = await getWeather('l1', 37.8, -122.2, fetcher, now);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(snapshot.source).toBe('unavailable');
    expect(snapshot.periods).toEqual([]);
  });
  it('labels stale cached data after failed refresh, and expires it after six hours', async () => {
    const fetcher = provider();
    await getWeather('l1', 37.8, -122.2, fetcher, now);
    fetcher.mockRejectedValue(new Error('provider offline'));
    const stale = await getWeather('l1', 37.8, -122.2, fetcher, now + 11 * 60 * 1000);
    expect(stale.source).toBe('nws');
    expect(stale.error).toMatch(/cached/);
    expect(stale.fetchedAt).toBe(new Date(now).toISOString());
    const expired = await getWeather('l1', 37.8, -122.2, fetcher, now + 7 * 60 * 60 * 1000);
    expect(expired.source).toBe('unavailable');
  });
  it('re-resolves points after a failed cached hourly endpoint', async () => {
    const fetcher = provider();
    await getWeather('l1', 37.8, -122.2, fetcher, now);
    fetcher.mockRejectedValueOnce(new Error('old grid unavailable'));
    await getWeather('l1', 37.8, -122.2, fetcher, now + 11 * 60 * 1000);
    fetcher.mockResolvedValueOnce(json({ properties: { forecastHourly: 'https://api.weather.gov/gridpoints/MTR/86,105/forecast/hourly', gridId: 'MTR', gridX: 86, gridY: 105 } })).mockResolvedValueOnce(json(hourly()));
    const refreshed = await getWeather('l1', 37.8, -122.2, fetcher, now + 12 * 60 * 1000);
    expect(String(fetcher.mock.calls[3]?.[0])).toBe('https://api.weather.gov/points/37.8,-122.2');
    expect(refreshed.grid).toBe('MTR/86/105');
  });
  it('rejects oversized and malformed provider data', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { headers: { 'Content-Length': '4000000' } }));
    expect((await getWeather('l1', 37.8, -122.2, fetcher, now)).source).toBe('unavailable');
  });
});
