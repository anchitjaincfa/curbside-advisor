import type { Forecast, ForecastInputs } from './types.js';

export const MODEL_VERSION = 'curbside-1.0.0';

/** Diagnostic input fingerprint only. This is not a signature, security check, or proof of origin. */
export function fingerprint(value: unknown): string {
  function canonical(input: unknown): unknown {
    if (Array.isArray(input)) return input.map(canonical);
    if (input && typeof input === 'object') return Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => [key, canonical(v)]));
    return input;
  }
  const text = JSON.stringify(canonical(value));
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function forecastInputHash(date: string, inputSnapshot: ForecastInputs, modelVersion = MODEL_VERSION): string {
  return fingerprint({ date, inputSnapshot, modelVersion });
}

export function localDateAt(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const value = (name: string) => parts.find(p => p.type === name)?.value || '';
  return value('year') + '-' + value('month') + '-' + value('day');
}

/** Resolve a wall-clock service start without assuming a fixed UTC offset across DST. */
export function serviceStartInstant(date: string, time: string, timeZone: string): number | null {
  const target = Date.parse(date + 'T' + time + ':00Z');
  if (!Number.isFinite(target)) return null;
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const localAsUtc = (instant: number) => {
    const parts = formatter.formatToParts(new Date(instant));
    const value = (name: string) => parts.find(p => p.type === name)?.value || '00';
    return Date.parse(value('year') + '-' + value('month') + '-' + value('day') + 'T' + value('hour') + ':' + value('minute') + ':' + value('second') + 'Z');
  };
  let guess = target;
  for (let i = 0; i < 4; i++) guess += target - localAsUtc(guess);
  return localAsUtc(guess) === target ? guess : null;
}

export function gradeableForecast(forecast: Forecast): boolean {
  if (forecast.sample) return false;
  const start = serviceStartInstant(forecast.date, forecast.inputSnapshot.truck.serviceStart, forecast.inputSnapshot.truck.timeZone);
  const generated = Date.parse(forecast.generatedAt);
  if (start === null || !Number.isFinite(generated) || generated >= start) return false;
  const weather = forecast.inputSnapshot.weather;
  if (weather && weather.source !== 'unavailable') {
    const fetched = Date.parse(weather.fetchedAt), weatherGenerated = Date.parse(weather.generatedAt);
    if (!Number.isFinite(fetched) || !Number.isFinite(weatherGenerated) || fetched > generated || weatherGenerated > generated || fetched >= start || weatherGenerated >= start) return false;
  }
  return true;
}
