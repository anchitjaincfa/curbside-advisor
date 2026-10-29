import type { Allocation, Analytics, Forecast, Location, MenuItem, Scenario, ServiceLog, WeatherSnapshot, Workspace } from './types.js';

import { forecastInputHash, gradeableForecast, localDateAt, MODEL_VERSION, serviceStartInstant } from './model.js';
export { MODEL_VERSION } from './model.js';
const dayMs = 86_400_000;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const dateNumber = (date: string) => Date.parse(date + 'T12:00:00Z') / dayMs;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(cents / 100);

export function getLocalDate(timeZone: string, now: Date = new Date()): string { return localDateAt(timeZone, now); }

export function addDays(date: string, days: number): string {
  if (!Number.isInteger(days) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('A valid date and whole number of days are required.');
  const d = new Date(date + 'T12:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) throw new Error('Invalid calendar date.');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function eligibility(state: Workspace, location: Location, date: string): string[] {
  const reasons: string[] = [];
  try { addDays(date, 0); } catch { return ['Invalid service date.']; }
  if (location.permitStatus !== 'confirmed') reasons.push(location.permitStatus === 'restricted' ? 'This site is restricted.' : 'Operator confirmation is pending.');
  if (!location.confirmedOn) reasons.push('A dated operator verification is required.');
  else if (location.confirmedOn > date) reasons.push('Operator verification is after the service date.');
  if (!location.permitExpiresOn) reasons.push('Permit expiry has not been recorded.');
  else if (location.permitExpiresOn < date) reasons.push('The recorded permit has expired.');
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
  if (!location.allowedDays.includes(weekday)) reasons.push('This site is unavailable on this weekday.');
  if (minutes(state.truck.serviceStart) < minutes(location.openTime) || minutes(state.truck.serviceEnd) > minutes(location.closeTime)) reasons.push('The service window is outside this site’s allowed hours.');
  return reasons;
}

/** Weighted allocation in whole menu portions, capped by each item's available stock. */
export function allocatePrep(menu: MenuItem[], servings: number): Allocation[] {
  const active = menu.filter(x => x.active && x.mixPercent > 0).map(x => ({ ...x, stock: Math.max(0, Math.floor(x.stock)) }));
  const out: Allocation[] = active.map(x => ({ itemId: x.id, name: x.name, quantity: 0, priceCents: x.priceCents, costCents: x.costCents }));
  const total = Math.min(Math.max(0, Math.floor(Number.isFinite(servings) ? servings : 0)), active.reduce((s, x) => s + x.stock, 0), 10_000);
  for (let unit = 0; unit < total; unit++) {
    let best = -1, bestScore = -1;
    for (let i = 0; i < active.length; i++) {
      if (out[i].quantity >= active[i].stock) continue;
      const score = active[i].mixPercent / (out[i].quantity + 1);
      if (score > bestScore) { best = i; bestScore = score; }
    }
    if (best < 0) break;
    out[best].quantity++;
  }
  return out;
}

function localPoint(iso: string, timeZone: string): { date: string; minute: number } {
  const d = new Date(iso);
  const p = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  return { date: getLocalDate(timeZone, d), minute: Number(p.find(x => x.type === 'hour')?.value) * 60 + Number(p.find(x => x.type === 'minute')?.value) };
}

function serviceWeather(state: Workspace, location: Location, date: string, weather: WeatherSnapshot | undefined, scenario: Scenario) {
  const warnings: string[] = [];
  if (scenario.rainPercent !== undefined) {
    const rain = clamp(scenario.rainPercent, 0, 100);
    return { factor: 1 - rain / 100 * (location.covered ? 0.18 : 0.5), rain, known: true, warnings: ['Rain is a manual scenario assumption, not a forecast.'], detail: 'Scenario rain probability: ' + rain + '%.' };
  }
  if (!weather || weather.source === 'unavailable' || weather.locationId !== location.id) {
    return { factor: 1, rain: null, known: false, warnings: ['Weather is unknown. No fair-weather uplift is assumed.'], detail: 'No usable service-window weather; baseline kept neutral.' };
  }
  const orderedPeriods = [...weather.periods].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  if (orderedPeriods.some((period, i) => i > 0 && Date.parse(period.start) < Date.parse(orderedPeriods[i - 1].end))) return { factor: 1, rain: null, known: false, warnings: ['Weather periods overlap. Refresh a valid hourly forecast before planning.'], detail: 'Overlapping periods cannot establish service-window coverage.' };
  const start = minutes(state.truck.serviceStart), end = minutes(state.truck.serviceEnd);
  const matched = weather.periods.flatMap(period => {
    if (!Number.isFinite(Date.parse(period.start)) || !Number.isFinite(Date.parse(period.end))) return [];
    const a = localPoint(period.start, state.truck.timeZone), b = localPoint(period.end, state.truck.timeZone);
    const aMinute = (dateNumber(a.date) - dateNumber(date)) * 1440 + a.minute;
    const bMinute = (dateNumber(b.date) - dateNumber(date)) * 1440 + b.minute;
    const overlap = Math.max(0, Math.min(end, bMinute) - Math.max(start, aMinute));
    return overlap > 0 ? [{ ...period, overlap }] : [];
  });
  const coveredMinutes = matched.reduce((s, p) => s + p.overlap, 0);
  const rainMinutes = matched.filter(p => p.rainPercent !== null).reduce((s, p) => s + p.overlap, 0);
  if (coveredMinutes < (end - start) * 0.75 || rainMinutes < (end - start) * 0.75) {
    return { factor: 1, rain: null, known: false, warnings: ['Weather does not cover enough of this service window. Demand remains a baseline assumption.'], detail: 'Incomplete or missing hourly precipitation data.' };
  }
  const rain = matched.reduce((s, p) => s + (p.rainPercent ?? 0) * p.overlap, 0) / rainMinutes;
  const temp = matched.reduce((s, p) => s + p.tempF * p.overlap, 0) / coveredMinutes;
  const wind = Math.max(...matched.map(p => p.windMph));
  const rainFactor = 1 - rain / 100 * (location.covered ? 0.18 : 0.5);
  const tempFactor = temp < 45 ? 0.8 : temp > 95 ? 0.82 : temp < 55 || temp > 85 ? 0.92 : 1;
  const windFactor = wind > 30 ? 0.7 : wind > 20 ? 0.88 : 1;
  if (weather.source !== 'sample' && (!Number.isFinite(Date.parse(weather.fetchedAt)) || Date.now() - Date.parse(weather.fetchedAt) > 6 * 3600_000)) warnings.push('Weather snapshot is over 6 hours old; refresh it before operating.');
  if (weather.source === 'sample') warnings.push('Illustrative sample weather; not a live forecast.');
  if (weather.source === 'manual') warnings.push('Manual weather assumption; not a live forecast.');
  return { factor: rainFactor * tempFactor * windFactor, rain, known: true, warnings, detail: Math.round(rain) + '% service-window rain probability; ' + Math.round(temp) + '°F; wind input ' + Math.round(wind) + ' mph.' };
}


export function generateForecast(state: Workspace, locationId: string, date: string, weather?: WeatherSnapshot, scenario: Scenario = {}): Forecast {
  const location = state.locations.find(x => x.id === locationId);
  if (!location) throw new Error('Choose a location that exists in this workspace.');
  addDays(date, 0);
  const reasons = eligibility(state, location, date);
  const eligible = reasons.length === 0;
  const history = state.logs.filter(l => l.locationId === locationId && l.date < date).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)).slice(0, 90);
  const uncensored = history.filter(l => !l.soldOut && l.comped === 0);
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
  const sameWeekday = uncensored.filter(l => new Date(l.date + 'T12:00:00Z').getUTCDay() === weekday);
  const comparable = (sameWeekday.length >= 8 ? sameWeekday : uncensored).slice(0, 28);
  const historyCount = comparable.length;
  const confidence = historyCount >= 8 ? 'history' as const : 'prior' as const;
  const prior = location.baseDemand;
  const baselineDemand = Math.max(0, Math.round(confidence === 'history' ? mean(comparable.map(l => l.sold)) * 0.75 + prior * 0.25 : prior));
  const matchingWeather = weather?.locationId === locationId ? weather : undefined;
  const w = serviceWeather(state, location, date, matchingWeather, scenario);
  const matchingEvents = state.events.filter(e => e.confirmed && e.locationId === locationId && e.date === date && minutes(e.startTime) < minutes(state.truck.serviceEnd) && minutes(e.endTime) > minutes(state.truck.serviceStart));
  const eventFactor = 1 + Math.min(100, matchingEvents.reduce((sum, e) => sum + Math.max(0, e.upliftPercent), 0)) / 100;
  const demand = Math.round(clamp(baselineDemand * w.factor * eventFactor * clamp(scenario.demandMultiplier ?? 1, 0.25, 2), 0, 100_000));
  const uncertainty = confidence === 'prior' || !w.known || scenario.rainPercent !== undefined ? 0.45 : 0.3;
  const low = Math.max(0, Math.floor(demand * (1 - uncertainty)));
  const high = Math.min(100_000, Math.ceil(demand * (1 + uncertainty)));
  const active = state.menu.filter(m => m.active && m.mixPercent > 0);
  const totalMix = active.reduce((s, m) => s + m.mixPercent, 0);
  const avgPrice = totalMix ? active.reduce((s, m) => s + m.priceCents * m.mixPercent, 0) / totalMix : 0;
  const avgCost = totalMix ? active.reduce((s, m) => s + m.costCents * m.mixPercent, 0) / totalMix : 0;
  const underage = Math.max(0, avgPrice * (1 - state.truck.processingBps / 10_000) - state.truck.processingFixedCents - avgCost);
  const criticalRatio = underage + avgCost > 0 ? underage / (underage + avgCost) : 0.5;
  const buffer = clamp(scenario.prepBufferPercent ?? 0, -30, 50);
  const policyBuffer = (criticalRatio - 0.5) * 0.2;
  const desiredPrep = Math.min(100_000, Math.max(0, Math.round(demand * (1 + policyBuffer + buffer / 100))));
  const capacityPrep = Math.min(state.truck.capacity, desiredPrep);
  const allocations = allocatePrep(state.menu, eligible ? capacityPrep : 0);
  const prep = allocations.reduce((s, a) => s + a.quantity, 0);
  const expectedSold = Math.min(demand, prep);
  const sales = allocatePrep(state.menu.map(m => ({ ...m, stock: allocations.find(a => a.itemId === m.id)?.quantity ?? 0 })), expectedSold);
  const revenueCents = sales.reduce((s, a) => s + a.quantity * a.priceCents, 0);
  const foodCostCents = allocations.reduce((s, a) => s + a.quantity * a.costCents, 0);
  const processingCents = eligible ? Math.round(revenueCents * state.truck.processingBps / 10_000) + expectedSold * state.truck.processingFixedCents : 0;
  const laborCents = eligible ? Math.round(state.truck.laborHours * state.truck.laborRateCents) : 0;
  const travelCents = eligible ? state.truck.fuelCostCents + location.travelCostCents : 0;
  const venueFeeCents = eligible ? location.feeCents : 0;
  const fixedCents = eligible ? state.truck.commissaryCostCents : 0;
  const profitCents = revenueCents - foodCostCents - processingCents - laborCents - travelCents - venueFeeCents - fixedCents;
  const perSaleNet = avgPrice * (1 - state.truck.processingBps / 10_000) - state.truck.processingFixedCents;
  const breakEven = eligible && perSaleNet > 0 ? Math.ceil((foodCostCents + laborCents + travelCents + venueFeeCents + fixedCents) / perSaleNet) : null;
  const warnings = [...w.warnings, 'Downside/base/upside ranges are uncalibrated planning scenarios, not statistical prediction intervals.'];
  if (confidence === 'prior') warnings.push('Cold start: fewer than 8 comparable uncensored services. Location demand is an operator assumption.');
  if (history.some(l => l.soldOut)) warnings.push(history.filter(l => l.soldOut).length + ' sold-out services are demand lower bounds and excluded from the baseline.');
  if (history.some(l => l.comped > 0)) warnings.push('Services with comped portions are excluded from the comparable baseline.');
  if (prep < desiredPrep && eligible) warnings.push('Prep is short by ' + (desiredPrep - prep) + ' portions because of capacity or available stock.');
  if (!active.length) warnings.push('Add an active menu item with a positive mix weight before planning prep.');
  if (location.confirmedOn && dateNumber(date) - dateNumber(location.confirmedOn) > 90) warnings.push('Operator site verification is over 90 days old. Confirm access again.');
  if (eligible && profitCents <= 0) warnings.push('This service is projected to make a loss after the costs entered.');
  const inputSnapshot = clone({ provenance: state.provenance, truck: state.truck, location, menu: state.menu, events: matchingEvents, history, ...(matchingWeather ? { weather: matchingWeather } : {}), scenario });
  const inputHash = forecastInputHash(date, inputSnapshot);
  const generatedAt = new Date().toISOString();
  const sample = state.provenance === 'demo' || matchingWeather?.source === 'sample';
  const weatherOverridden = scenario.rainPercent !== undefined;
  const startInstant = serviceStartInstant(date, state.truck.serviceStart, state.truck.timeZone);
  if (!sample && startInstant !== null && Date.parse(generatedAt) >= startInstant) warnings.push('Retrospective plan: generated after service began. Excluded from forecast accuracy.');
  if (matchingWeather && !sample && startInstant !== null && (Date.parse(matchingWeather.fetchedAt) >= startInstant || Date.parse(matchingWeather.generatedAt) >= startInstant)) warnings.push('Retrospective weather: fetched or generated after service began. Excluded from forecast accuracy.');
  const factors = [
    { label: confidence === 'history' ? 'History baseline' : 'Location prior', value: baselineDemand + ' portions', detail: confidence === 'history' ? '75% mean of ' + historyCount + ' comparable uncensored services + 25% operator prior; same weekday used when at least 8 exist.' : 'Operator-entered base demand. No learned forecast is claimed.' },
    { label: 'Weather', value: w.known ? '×' + w.factor.toFixed(2) : 'Unknown', detail: w.detail },
    { label: 'Confirmed events', value: '×' + eventFactor.toFixed(2), detail: matchingEvents.length ? matchingEvents.map(e => e.name + ' (assumed +' + e.upliftPercent + '%)').join('; ') : 'No confirmed event overlaps the service window.' },
    { label: 'Prep policy', value: (policyBuffer * 100 + buffer).toFixed(0) + '% buffer', detail: 'Illustrative underage/overage tradeoff (lost contribution versus food cost), plus your ' + buffer + '% scenario adjustment. Not a calibrated demand quantile. Portion-stock and capacity caps apply.' },
    { label: 'Accounting', value: 'Service contribution', detail: 'All prepped food is costed once, including waste/comps. One transaction per sold portion assumed. Includes entered labor, venue, fuel/travel and commissary; excludes tax, depreciation and unentered owner salary.' }
  ];
  return { id: 'fc-' + inputHash + '-' + globalThis.crypto.randomUUID(), modelVersion: MODEL_VERSION, date, locationId, locationName: location.name, generatedAt, inputHash, eligible, reasons, warnings, baselineDemand, weatherFactor: w.factor, eventFactor, demand, low, high, prep, stockShortfall: eligible ? Math.max(0, desiredPrep - prep) : 0, revenueCents, foodCostCents, processingCents, laborCents, travelCents, venueFeeCents, fixedCents, profitCents, breakEven, confidence, historyCount, allocations, weatherSource: weatherOverridden ? 'manual' : matchingWeather?.source ?? 'unavailable', weatherFetchedAt: matchingWeather?.fetchedAt ?? '', sample, weatherOverridden, factors, inputSnapshot };
}

export function rankLocations(state: Workspace, date: string, weatherByLocation: Record<string, WeatherSnapshot> = {}, scenario: Scenario = {}): Forecast[] {
  return state.locations.map(l => generateForecast(state, l.id, date, weatherByLocation[l.id], scenario)).sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.profitCents - a.profitCents || a.locationId.localeCompare(b.locationId));
}

export function buildBrief(state: Workspace, forecast: Forecast, backup?: Forecast): string {
  if (!forecast.eligible) return 'No operating recommendation for ' + forecast.date + '. ' + forecast.reasons.join(' ') + ' Confirm an eligible site before leaving.';
  const text = [
    state.truck.name + ' · ' + forecast.date,
    'Park at ' + forecast.locationName + ', ' + state.truck.serviceStart + '–' + state.truck.serviceEnd + '.',
    'Prep ' + forecast.prep + ' portions. Estimated demand: ' + forecast.demand + ' (uncalibrated planning range ' + forecast.low + '–' + forecast.high + ').',
    'Projected revenue ' + money(forecast.revenueCents) + '; service contribution ' + money(forecast.profitCents) + ' after entered costs.',
    forecast.weatherOverridden ? 'Weather uses your manual rain scenario, not an NWS forecast. Check conditions before travel.' : forecast.weatherSource === 'unavailable' ? 'Weather is unknown: check conditions before travel.' : 'Weather source: ' + (forecast.weatherSource === 'nws' ? 'National Weather Service' : forecast.weatherSource + ' assumptions') + '. Check the hourly window before departure.',
    'Check in halfway through service. If sales are under half the base pace, reduce the next batch and review closing early.',
  ];
  if (backup?.eligible && backup.locationId !== forecast.locationId) text.push('Backup: ' + backup.locationName + ' — confirm access before moving.');
  text.push('Deterministic advisor. Verify permits and operating conditions; no message has been sent.');
  return text.join('\n');
}

export function serviceProfit(log: ServiceLog): number {
  return log.revenueCents - log.foodCostCents - log.laborCents - log.feesCents - log.otherCents;
}

export function analyze(state: Workspace): Analytics {
  const forecasts = new Map(state.plans.map(p => [p.forecast.id, p.forecast]));
  const linked = state.logs.flatMap(log => {
    const forecast = forecasts.get(log.forecastId);
    return forecast && forecast.date === log.date && forecast.locationId === log.locationId ? [{ log, forecast }] : [];
  });
  const matched = linked.filter(x => gradeableForecast(x.forecast));
  const uncensored = matched.filter(x => !x.log.soldOut && x.log.comped === 0);
  const actualTotal = uncensored.reduce((s, x) => s + x.log.sold, 0);
  const allTotal = matched.reduce((s, x) => s + x.log.sold, 0);
  const enough = uncensored.length >= 5 && actualTotal > 0;
  return {
    revenueCents: state.logs.reduce((s, l) => s + l.revenueCents, 0),
    profitCents: state.logs.reduce((s, l) => s + serviceProfit(l), 0),
    waste: state.logs.reduce((s, l) => s + l.waste, 0),
    sold: state.logs.reduce((s, l) => s + l.sold, 0), services: state.logs.length,
    wape: enough ? uncensored.reduce((s, x) => s + Math.abs(x.log.sold - x.forecast.demand), 0) / actualTotal : null,
    bias: enough ? uncensored.reduce((s, x) => s + x.forecast.demand - x.log.sold, 0) / actualTotal : null,
    observedWape: matched.length >= 5 && allTotal > 0 ? matched.reduce((s, x) => s + Math.abs(x.log.sold - x.forecast.demand), 0) / allTotal : null,
    excluded: matched.length - uncensored.length, matched: matched.length,
    ineligibleForAccuracy: linked.length - matched.length, sampleExcluded: linked.filter(x => x.forecast.sample).length,
    locations: state.locations.map(location => {
      const logs = state.logs.filter(l => l.locationId === location.id);
      return { id: location.id, name: location.name, services: logs.length, revenueCents: logs.reduce((s, l) => s + l.revenueCents, 0), profitCents: logs.reduce((s, l) => s + serviceProfit(l), 0), sold: logs.reduce((s, l) => s + l.sold, 0) };
    }).sort((a, b) => b.profitCents - a.profitCents || a.id.localeCompare(b.id))
  };
}
