import type { WeatherSnapshot, WeatherPeriod } from '../shared/types.js';

const HOST = 'api.weather.gov';
const TTL = 10 * 60 * 1000;
const MAX_STALE = 6 * 60 * 60 * 1000;
const MAX_BYTES = 2 * 1024 * 1024;
const cache = new Map<string, { snapshot: WeatherSnapshot; savedAt: number; hourlyUrl: string }>();

export function validWeatherUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.hostname !== HOST || url.port || url.username || url.password || url.hash) throw new Error('Invalid weather provider URL');
  return url;
}
export function validUSCoordinates(lat: number, lon: number): boolean {
  // /points is the authoritative coverage check after this coarse US pilot bounds check.
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= 18 && lat <= 72 && lon >= -180 && lon <= -64;
}
async function providerJSON(raw: string, fetcher: typeof fetch): Promise<Record<string, unknown>> {
  const url = validWeatherUrl(raw);
  const response = await fetcher(url, {
    redirect: 'error',
    headers: {
      'User-Agent': 'CurbsideAdvisor (https://curbside-advisor.vercel.app)',
      Accept: 'application/geo+json',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Weather provider unavailable');
  }
  if (Number(response.headers.get('content-length') || 0) > MAX_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Weather response too large');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Weather response is empty');
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_BYTES) { await reader.cancel(); throw new Error('Weather response too large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid weather response');
  return parsed as Record<string, unknown>;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid weather properties');
  return value as Record<string, unknown>;
}
function iso(value: unknown): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('Invalid weather timestamp');
  return value;
}
function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid weather number');
  return value;
}
function parsePeriods(raw: unknown): WeatherPeriod[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 300) throw new Error('No hourly forecast is available');
  return raw.map((entry) => {
    const p = object(entry);
    const precip = object(p.probabilityOfPrecipitation ?? { value: null }).value;
    const rainPercent = precip === null || precip === undefined ? null : number(precip);
    if (rainPercent !== null && (rainPercent < 0 || rainPercent > 100)) throw new Error('Invalid precipitation');
    let temperature = number(p.temperature);
    if (p.temperatureUnit === 'C') temperature = temperature * 9 / 5 + 32;
    else if (p.temperatureUnit !== 'F') throw new Error('Invalid weather units');
    const winds = String(p.windSpeed ?? '').match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    const start = iso(p.startTime), end = iso(p.endTime);
    if (Date.parse(end) <= Date.parse(start) || temperature < -150 || temperature > 160) throw new Error('Invalid hourly forecast');
    return { start, end, tempF: Math.round(temperature), rainPercent, windMph: Math.max(0, ...winds), summary: String(p.shortForecast ?? '').slice(0, 200) };
  });
}

export async function getWeather(
  locationId: string, lat: number, lon: number, fetcher: typeof fetch = fetch, now = Date.now(),
): Promise<WeatherSnapshot> {
  if (!validUSCoordinates(lat, lon)) throw new Error('Coordinates are outside the US pilot bounds');
  const key = lat.toFixed(4) + ',' + lon.toFixed(4);
  const pointsCoordinates = String(Number(lat.toFixed(4))) + ',' + String(Number(lon.toFixed(4)));
  const prior = cache.get(key);
  if (prior && now - prior.savedAt < TTL) return { ...structuredClone(prior.snapshot), locationId };
  try {
    let hourlyUrl = prior?.hourlyUrl;
    let grid = prior?.snapshot.grid;
    if (!hourlyUrl) {
      const points = object((await providerJSON('https://' + HOST + '/points/' + pointsCoordinates, fetcher)).properties);
      hourlyUrl = String(points.forecastHourly ?? '');
      validWeatherUrl(hourlyUrl);
      grid = [points.gridId, points.gridX, points.gridY].join('/');
    }
    const hourly = object((await providerJSON(hourlyUrl, fetcher)).properties);
    const periods = parsePeriods(hourly.periods);
    const generatedAt = iso(hourly.updateTime ?? hourly.generatedAt);
    if (Date.parse(generatedAt) > now + 60 * 60 * 1000) throw new Error('Invalid forecast issue time');
    const snapshot: WeatherSnapshot = {
      locationId, source: 'nws', fetchedAt: new Date(now).toISOString(), generatedAt, periods, grid,
    };
    if (now - Date.parse(generatedAt) > MAX_STALE) snapshot.error = 'NWS forecast issue time is more than six hours old. Treat as stale.';
    if (cache.size >= 256 && !cache.has(key)) cache.delete(cache.keys().next().value!);
    cache.set(key, { snapshot: structuredClone(snapshot), savedAt: now, hourlyUrl });
    return snapshot;
  } catch {
    if (prior) prior.hourlyUrl = ''; // Re-resolve /points after a failed hourly endpoint.
    if (prior && now - prior.savedAt <= MAX_STALE) return {
      ...structuredClone(prior.snapshot), locationId,
      error: 'Live weather refresh failed. Showing a cached NWS forecast; check its fetched and issue times.',
    };
    return {
      locationId, source: 'unavailable', fetchedAt: new Date(now).toISOString(), generatedAt: '',
      periods: [], error: 'NWS hourly weather is unavailable for these coordinates. Retry later; no sample weather is used.',
    };
  }
}
export function clearWeatherCacheForTests(): void { cache.clear(); }
