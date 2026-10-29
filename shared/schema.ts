import { z } from 'zod';
import type { ForecastInputs, Workspace } from './types.js';
import { forecastInputHash, localDateAt, MODEL_VERSION } from './model.js';

const text = (max = 500) => z.string().max(max);
const requiredText = (max = 160) => z.string().trim().min(1).max(max);
const id = z.string().min(1).max(160).regex(/^[A-Za-z0-9_.:-]+$/, 'Use a simple stable identifier.');
const count = z.number().int().min(0).max(100_000);
const cents = z.number().int().min(0).max(1_000_000_000);
const forecastCents = z.number().int().min(0).max(1_000_000_000_000);
const signedCents = z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000);
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const d = new Date(value + 'T12:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value && value >= '2000-01-01' && value <= '2100-12-31';
}, 'Enter a real calendar date between 2000 and 2100.');
const optionalDate = z.union([z.literal(''), dateSchema]);
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour HH:MM time.');
const optionalClock = z.union([z.literal(''), clock]);
const timestamp = z.string().max(60).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/, 'Timestamp must include a Z or explicit UTC offset.').refine(value => Number.isFinite(Date.parse(value)) && dateSchema.safeParse(value.slice(0, 10)).success, 'Enter a valid timestamp.');
const optionalTimestamp = z.union([z.literal(''), timestamp]);
const provenanceSchema = z.enum(['demo', 'owned']);
const timeZone = z.string().min(1).max(100).refine(value => { try { new Intl.DateTimeFormat('en-US', { timeZone: value }).format(); return true; } catch { return false; } }, 'Use a valid IANA timezone.');
const url = z.string().max(1500).refine(value => {
  if (!value) return true;
  try { const parsed = new URL(value); return parsed.protocol === 'https:' || parsed.protocol === 'http:'; } catch { return false; }
}, 'Use an http or https source URL.');

export const truckSchema = z.object({
  name: requiredText(), ownerName: text(160), cuisine: text(160), city: text(160), timeZone, currency: z.literal('USD'),
  capacity: count.max(10_000), baselineDemand: count.max(10_000), serviceStart: clock, serviceEnd: clock,
  laborHours: z.number().min(0).max(24), laborRateCents: cents.max(100_000), fuelCostCents: cents,
  commissaryCostCents: cents, processingBps: z.number().int().min(0).max(5000),
  processingFixedCents: cents.max(10_000), briefTime: clock
}).strict().refine(t => t.serviceStart < t.serviceEnd, { message: 'Service must end after it starts; overnight service is not supported.', path: ['serviceEnd'] });

export const locationSchema = z.object({
  id, name: requiredText(), address: text(500), lat: z.number().min(18).max(72), lon: z.number().min(-180).max(-60),
  type: z.enum(['market', 'office', 'brewery', 'event', 'other']),
  baseDemand: count.max(10_000), feeCents: cents, travelCostCents: cents, covered: z.boolean(),
  permitStatus: z.enum(['confirmed', 'pending', 'restricted']), permitExpiresOn: optionalDate, confirmedOn: optionalDate,
  allowedDays: z.array(z.number().int().min(0).max(6)).max(7).refine(a => new Set(a).size === a.length, 'Weekdays cannot repeat.'),
  openTime: clock, closeTime: clock, notes: text(3000)
}).strict().refine(t => t.openTime < t.closeTime, { message: 'Site closing time must be after opening time.', path: ['closeTime'] });

export const menuItemSchema = z.object({
  id, name: requiredText(), priceCents: cents.max(10_000_000), costCents: cents.max(10_000_000),
  mixPercent: z.number().min(0).max(100), stock: count.max(10_000), active: z.boolean()
}).strict();

export const eventSchema = z.object({
  id, name: requiredText(), date: dateSchema, locationId: id, startTime: clock, endTime: clock,
  attendance: count.max(1_000_000), upliftPercent: z.number().min(0).max(100), sourceUrl: url, confirmed: z.boolean(), notes: text(3000)
}).strict().refine(e => e.startTime < e.endTime, { message: 'Event must end after it starts.', path: ['endTime'] });

export const partnershipSchema = z.object({
  id, venue: requiredText(), contact: text(500), stage: z.enum(['prospect', 'contacted', 'confirmed', 'inactive']),
  locationId: z.union([z.literal(''), id]), nextAction: text(1000), nextDate: optionalDate, terms: text(3000)
}).strict();

export const serviceLogSchema = z.object({
  id, date: dateSchema, locationId: id, prepped: count, sold: count, comped: count, waste: count,
  revenueCents: cents, foodCostCents: cents, laborCents: cents, feesCents: cents, otherCents: cents,
  soldOut: z.boolean(), soldOutTime: optionalClock, forecastId: z.union([z.literal(''), id]), notes: text(3000)
}).strict().superRefine((log, ctx) => {
  if (log.prepped !== log.sold + log.comped + log.waste) ctx.addIssue({ code: 'custom', path: ['prepped'], message: 'Prepped must equal sold + comped + wasted portions.' });
  if (log.soldOut && log.waste > 0) ctx.addIssue({ code: 'custom', path: ['soldOut'], message: 'A sold-out service cannot have wasted portions.' });
  if (!log.soldOut && log.soldOutTime) ctx.addIssue({ code: 'custom', path: ['soldOutTime'], message: 'Only sold-out services can have a sell-out time.' });
});

const periodSchema = z.object({
  start: timestamp, end: timestamp, tempF: z.number().min(-100).max(160), rainPercent: z.number().min(0).max(100).nullable(),
  windMph: z.number().min(0).max(300), summary: text(1000)
}).strict().refine(p => Date.parse(p.end) > Date.parse(p.start), { message: 'Weather period end must be after start.', path: ['end'] });

export const weatherSchema = z.object({
  locationId: id, source: z.enum(['sample', 'nws', 'manual', 'unavailable']), fetchedAt: optionalTimestamp,
  generatedAt: optionalTimestamp, periods: z.array(periodSchema).max(400), error: text(2000).optional(), grid: text(200).optional()
}).strict().superRefine((weather, ctx) => {
  if (weather.source !== 'unavailable' && (!weather.fetchedAt || !weather.generatedAt)) ctx.addIssue({ code: 'custom', path: ['fetchedAt'], message: 'Usable weather requires explicit fetched and generated timestamps.' });
  const periods = [...weather.periods].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  if (periods.some((period, i) => i > 0 && Date.parse(period.start) < Date.parse(periods[i - 1].end))) ctx.addIssue({ code: 'custom', path: ['periods'], message: 'Weather periods must not overlap.' });
});
export const scenarioSchema = z.object({
  rainPercent: z.number().min(0).max(100).optional(), demandMultiplier: z.number().min(0.25).max(2).optional(),
  prepBufferPercent: z.number().min(-30).max(50).optional()
}).strict();

const allocationSchema = z.object({ itemId: id, name: requiredText(), quantity: count, priceCents: cents, costCents: cents }).strict();
const inputSchema = z.object({
  provenance: provenanceSchema, truck: truckSchema, location: locationSchema, menu: z.array(menuItemSchema).max(200), events: z.array(eventSchema).max(500),
  history: z.array(serviceLogSchema).max(100), weather: weatherSchema.optional(), scenario: scenarioSchema
}).strict();

export const forecastSchema = z.object({
  id, modelVersion: z.literal(MODEL_VERSION), date: dateSchema, locationId: id, locationName: requiredText(), generatedAt: timestamp, inputHash: requiredText(160),
  eligible: z.boolean(), reasons: z.array(text(2000)).max(50), warnings: z.array(text(3000)).max(100),
  baselineDemand: count, weatherFactor: z.number().min(0).max(2), eventFactor: z.number().min(1).max(2),
  demand: count, low: count, high: count, prep: count.max(10_000), stockShortfall: count,
  revenueCents: forecastCents, foodCostCents: forecastCents, processingCents: forecastCents, laborCents: forecastCents, travelCents: forecastCents,
  venueFeeCents: forecastCents, fixedCents: forecastCents, profitCents: signedCents, breakEven: forecastCents.nullable(),
  confidence: z.enum(['prior', 'history']), historyCount: count, allocations: z.array(allocationSchema).max(200),
  weatherSource: z.enum(['sample', 'nws', 'manual', 'unavailable']), weatherFetchedAt: optionalTimestamp,
  sample: z.boolean(), weatherOverridden: z.boolean(),
  factors: z.array(z.object({ label: text(200), value: text(500), detail: text(3000) }).strict()).max(100),
  inputSnapshot: inputSchema
}).strict().superRefine((f, ctx) => {
  const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (f.low > f.demand || f.demand > f.high) issue('low', 'Planning range must contain the base demand.');
  if (f.allocations.reduce((s, a) => s + a.quantity, 0) !== f.prep) issue('prep', 'Allocation total must equal planned prep.');
  if (f.profitCents !== f.revenueCents - f.foodCostCents - f.processingCents - f.laborCents - f.travelCents - f.venueFeeCents - f.fixedCents) issue('profitCents', 'Contribution must match the cost breakdown.');
  if (f.inputSnapshot.location.id !== f.locationId) issue('locationId', 'Snapshot location does not match.');
  if (f.inputSnapshot.weather && f.inputSnapshot.weather.locationId !== f.locationId) issue('inputSnapshot', 'Snapshot weather belongs to another location.');
  if (f.inputSnapshot.history.some(l => l.date >= f.date || l.locationId !== f.locationId)) issue('inputSnapshot', 'History must belong to the forecast location and precede its date.');
  if (new Set(f.inputSnapshot.history.map(l => l.id)).size !== f.inputSnapshot.history.length) issue('inputSnapshot', 'Snapshot history identifiers must be unique.');
  if (f.inputHash !== forecastInputHash(f.date, f.inputSnapshot as ForecastInputs, f.modelVersion)) issue('inputHash', 'Diagnostic input fingerprint does not match the snapshot.');
  if (f.sample !== (f.inputSnapshot.provenance === 'demo' || f.inputSnapshot.weather?.source === 'sample')) issue('sample', 'Sample status must agree with snapshot provenance and weather.');
  if (f.weatherOverridden !== (f.inputSnapshot.scenario.rainPercent !== undefined)) issue('weatherOverridden', 'Scenario attribution must match the rain override.');
  const expectedWeatherSource = f.weatherOverridden ? 'manual' : f.inputSnapshot.weather?.source ?? 'unavailable';
  if (f.weatherSource !== expectedWeatherSource) issue('weatherSource', 'Weather source must agree with the applied source or scenario.');
  if (f.confidence === 'history' && f.historyCount < 8) issue('historyCount', 'History forecasts need at least 8 comparable services.');
  if (f.eligible === (f.reasons.length > 0)) issue('reasons', 'Eligibility must agree with the rejection reasons.');
  if (f.prep > f.inputSnapshot.truck.capacity) issue('prep', 'Prep exceeds snapshot truck capacity.');
  const itemIds = new Set<string>();
  for (const a of f.allocations) {
    const item = f.inputSnapshot.menu.find(m => m.id === a.itemId);
    if (!item || !item.active || a.quantity > item.stock || a.priceCents !== item.priceCents || a.costCents !== item.costCents || itemIds.has(a.itemId)) issue('allocations', 'Allocation must match unique active snapshot menu items and stock.');
    itemIds.add(a.itemId);
  }
});

const planSchema = z.object({ id, date: dateSchema, locationId: id, forecast: forecastSchema, status: z.enum(['planned', 'completed']) }).strict();
const checklistSchema = z.object({ id, date: dateSchema, text: requiredText(1000), done: z.boolean() }).strict();

function createWorkspaceSchema(now?: Date) { return z.object({
  schemaVersion: z.literal(1), provenance: provenanceSchema, truck: truckSchema, locations: z.array(locationSchema).max(100), menu: z.array(menuItemSchema).max(200),
  events: z.array(eventSchema).max(500), partnerships: z.array(partnershipSchema).max(500), logs: z.array(serviceLogSchema).max(5000),
  plans: z.array(planSchema).max(500), checklist: z.array(checklistSchema).max(1000), campaignDraft: text(10_000)
}).strict().superRefine((state, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
  const collections = ['locations', 'menu', 'events', 'partnerships', 'logs', 'plans', 'checklist'] as const;
  for (const key of collections) {
    const ids = new Set<string>();
    state[key].forEach((item, index) => { if (ids.has(item.id)) issue([key, index, 'id'], 'Duplicate identifier in ' + key + '.'); ids.add(item.id); });
  }
  const locations = new Set(state.locations.map(l => l.id));
  for (const key of ['events', 'logs', 'plans'] as const) state[key].forEach((item, index) => { if (!locations.has(item.locationId)) issue([key, index, 'locationId'], 'Referenced location does not exist.'); });
  state.partnerships.forEach((item, i) => { if (item.locationId && !locations.has(item.locationId)) issue(['partnerships', i, 'locationId'], 'Referenced location does not exist.'); });
  const forecasts = new Map(state.plans.map(p => [p.forecast.id, p.forecast]));
  const forecastIds = new Set<string>();
  state.plans.forEach((plan, i) => {
    if (forecastIds.has(plan.forecast.id)) issue(['plans', i, 'forecast', 'id'], 'A forecast snapshot may belong to only one plan.');
    forecastIds.add(plan.forecast.id);
    if (plan.date !== plan.forecast.date || plan.locationId !== plan.forecast.locationId) issue(['plans', i], 'Plan and forecast date/location must agree.');
  });
  const serviceKeys = new Set<string>(), linkedForecastIds = new Set<string>();
  const today = localDateAt(state.truck.timeZone, now ?? new Date());
  state.logs.forEach((log, i) => {
    const serviceKey = log.date + '|' + log.locationId;
    if (serviceKeys.has(serviceKey)) issue(['logs', i], 'Only one service record per date and location is supported.');
    serviceKeys.add(serviceKey);
    if (log.date > today) issue(['logs', i, 'date'], 'Actual service records cannot be in the future for the truck timezone.');
    if (!log.forecastId) return;
    if (linkedForecastIds.has(log.forecastId)) issue(['logs', i, 'forecastId'], 'A forecast may be linked to only one actual service.');
    linkedForecastIds.add(log.forecastId);
    const forecast = forecasts.get(log.forecastId);
    if (!forecast || forecast.date !== log.date || forecast.locationId !== log.locationId) issue(['logs', i, 'forecastId'], 'Linked forecast must exist and match the service date and site.');
  });
}); }

export const workspaceSchema = createWorkspaceSchema();
export function validateWorkspace(input: unknown, now?: Date): Workspace {
  return (now ? createWorkspaceSchema(now) : workspaceSchema).parse(input) as Workspace;
}
