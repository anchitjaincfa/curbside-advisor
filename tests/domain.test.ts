import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addDays, allocatePrep, analyze, buildBrief, eligibility, generateForecast, getLocalDate, rankLocations, serviceProfit } from '../shared/engine.js';
import { seedWorkspace, sampleWeather } from '../shared/seed.js';
import { forecastSchema, validateWorkspace, weatherSchema } from '../shared/schema.js';
import { forecastInputHash, gradeableForecast, serviceStartInstant } from '../shared/model.js';
import { exportHistoryCSV, historyCSVTemplate, parseHistoryCSV } from '../shared/csv.js';
import type { ServiceLog, WeatherSnapshot, Workspace } from '../shared/types.js';

const now = new Date('2026-10-28T16:00:00Z');
const date = '2026-10-28';
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now); });
afterAll(() => { vi.useRealTimers(); });
function base(): Workspace {
  const s = seedWorkspace(true, now);
  s.provenance = 'owned';
  s.logs = []; s.plans = []; s.events = []; s.partnerships = []; s.checklist = [];
  s.locations.forEach(l => { l.baseDemand = 100; });
  return s;
}
function log(id: string, serviceDate: string, locationId = 'lakeside', sold = 80): ServiceLog {
  return { id, date: serviceDate, locationId, prepped: sold + 10, sold, comped: 0, waste: 10, revenueCents: sold * 1300, foodCostCents: (sold + 10) * 350, laborCents: 8000, feesCents: 1000, otherCents: 2000, soldOut: false, soldOutTime: '', forecastId: '', notes: '' };
}

describe('workspace contract and representative seeds', () => {
  it('validates both the populated demonstration and a genuinely empty real workspace', () => {
    expect(validateWorkspace(seedWorkspace(true, now)).logs).toHaveLength(42);
    const empty = validateWorkspace(seedWorkspace(false, now));
    expect(empty.locations).toEqual([]); expect(empty.logs).toEqual([]); expect(empty.plans).toEqual([]);
    expect(empty.truck.ownerName).toBe('');
  });
  it('has four demo locations eligible on every weekday, with sample weather labelled', () => {
    const s = seedWorkspace(true, now);
    for (let d = 0; d < 7; d++) expect(rankLocations(s, addDays(date, d)).filter(f => f.eligible)).toHaveLength(4);
    expect(Object.values(sampleWeather(s, date)).every(w => w.source === 'sample')).toBe(true);
  });
  it('rejects fractional cents, impossible dates and unexpected document properties', () => {
    const s = base();
    expect(() => validateWorkspace({ ...s, truck: { ...s.truck, laborRateCents: 123.5 } })).toThrow();
    expect(() => validateWorkspace({ ...s, logs: [log('x', '2026-02-30')] })).toThrow();
    expect(() => validateWorkspace({ ...s, ownerId: 'untrusted-owner' })).toThrow();
  });
  it('rejects broken references, duplicate ids and inconsistent service counts', () => {
    const s = base();
    expect(() => validateWorkspace({ ...s, logs: [log('x', date, 'missing')] })).toThrow();
    expect(() => validateWorkspace({ ...s, menu: [...s.menu, s.menu[0]] })).toThrow();
    expect(() => validateWorkspace({ ...s, logs: [{ ...log('x', date), waste: 99 }] })).toThrow();
  });
  it('permits individually edited menu weights without requiring a total of 100', () => {
    const s = base(); s.menu[0].mixPercent = 10;
    expect(validateWorkspace(s).menu[0].mixPercent).toBe(10);
  });
});

describe('calendar and eligibility constraints', () => {
  it('derives a truck-local date instead of the server date', () => {
    expect(getLocalDate('America/Los_Angeles', new Date('2026-10-29T06:30:00Z'))).toBe('2026-10-28');
    expect(getLocalDate('Pacific/Honolulu', new Date('2026-10-29T06:30:00Z'))).toBe('2026-10-28');
  });
  it('adds local calendar days across DST and rejects impossible dates', () => {
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02');
    expect(addDays('2026-03-08', -1)).toBe('2026-03-07');
    expect(() => addDays('2026-02-30', 1)).toThrow();
  });
  it('requires active attestations, valid permit date, weekday and complete service window', () => {
    const s = base(), l = s.locations[0];
    expect(eligibility(s, l, date)).toEqual([]);
    expect(eligibility(s, { ...l, permitExpiresOn: '2026-10-27' }, date).join()).toContain('expired');
    expect(eligibility(s, { ...l, confirmedOn: '' }, date).length).toBeGreaterThan(0);
    expect(eligibility(s, { ...l, allowedDays: [] }, date).length).toBeGreaterThan(0);
    expect(eligibility(s, { ...l, closeTime: '13:00' }, date).length).toBeGreaterThan(0);
  });
  it('never recommends an all-ineligible catalog', () => {
    const s = base(); s.locations.forEach(l => { l.permitStatus = 'restricted'; });
    const ranked = rankLocations(s, date);
    expect(ranked.every(f => !f.eligible && f.prep === 0)).toBe(true);
    expect(buildBrief(s, ranked[0])).toContain('No operating recommendation');
  });
});

describe('deterministic accounting, prep and honest demand assumptions', () => {
  it('uses priors until eight comparable uncensored earlier services exist', () => {
    const s = base();
    for (let i = 1; i <= 7; i++) s.logs.push(log('l' + i, addDays(date, -i * 7)));
    expect(generateForecast(s, 'lakeside', date).confidence).toBe('prior');
    s.logs.push(log('l8', addDays(date, -56)));
    const f = generateForecast(s, 'lakeside', date);
    expect(f.confidence).toBe('history'); expect(f.historyCount).toBe(8); expect(f.baselineDemand).toBe(85);
  });
  it('does not fit to sell-outs, comped services, or future records', () => {
    const s = base();
    s.logs = [
      { ...log('soldout', addDays(date, -1), 'lakeside', 500), prepped: 500, waste: 0, soldOut: true },
      { ...log('comp', addDays(date, -2), 'lakeside', 500), prepped: 513, comped: 3 },
      log('future', addDays(date, 1), 'lakeside', 900)
    ];
    const f = generateForecast(s, 'lakeside', date);
    expect(f.historyCount).toBe(0); expect(f.baselineDemand).toBe(100);
    expect(f.inputSnapshot.history.map(l => l.id)).not.toContain('future');
    expect(f.warnings.join()).toContain('lower bounds');
  });
  it('rain never increases same-location demand across all rain assumptions', () => {
    const s = base(); let previous = Number.POSITIVE_INFINITY;
    for (let rain = 0; rain <= 100; rain += 5) {
      const f = generateForecast(s, 'lakeside', date, undefined, { rainPercent: rain });
      expect(f.demand).toBeLessThanOrEqual(previous); previous = f.demand;
      expect(f.low).toBeLessThanOrEqual(f.demand); expect(f.high).toBeGreaterThanOrEqual(f.demand);
    }
  });
  it('ignores events that are unconfirmed, on another date or outside service hours', () => {
    const s = base();
    const event = seedWorkspace(true, now).events[0];
    s.events = [{ ...event, confirmed: false }, { ...event, id: 'late', startTime: '17:00', endTime: '19:00' }, { ...event, id: 'tomorrow', date: addDays(date, 1) }];
    expect(generateForecast(s, 'lakeside', date).eventFactor).toBe(1);
    s.events.push({ ...event, id: 'confirmed' });
    expect(generateForecast(s, 'lakeside', date).eventFactor).toBe(1.22);
  });
  it('caps prep at both per-item stock and truck capacity with whole nonnegative quantities', () => {
    const s = base(); s.truck.capacity = 25; s.menu[0].stock = 3; s.menu[1].stock = 7; s.menu[2].stock = 8;
    const f = generateForecast(s, 'lakeside', date);
    expect(f.prep).toBe(18); expect(f.stockShortfall).toBeGreaterThan(0);
    for (const a of f.allocations) { expect(a.quantity).toBeLessThanOrEqual(s.menu.find(m => m.id === a.itemId)!.stock); expect(Number.isInteger(a.quantity)).toBe(true); expect(a.quantity).toBeGreaterThanOrEqual(0); }
    expect(allocatePrep(s.menu, 0).reduce((sum, a) => sum + a.quantity, 0)).toBe(0);
  });
  it('counts every prepped food portion once and preserves exact cents reconciliation', () => {
    const s = base(), f = generateForecast(s, 'lakeside', date);
    expect(f.foodCostCents).toBe(f.allocations.reduce((sum, a) => sum + a.quantity * a.costCents, 0));
    expect(f.profitCents).toBe(f.revenueCents - f.foodCostCents - f.processingCents - f.laborCents - f.travelCents - f.venueFeeCents - f.fixedCents);
    expect([f.profitCents, f.revenueCents, f.processingCents].every(Number.isInteger)).toBe(true);
    const raisedFee = { ...s, locations: s.locations.map(l => l.id === 'lakeside' ? { ...l, feeCents: l.feeCents + 1000 } : l) };
    expect(generateForecast(raisedFee, 'lakeside', date).profitCents).toBe(f.profitCents - 1000);
  });
  it('keeps immutable input snapshots, stable input fingerprints and distinct snapshot IDs', () => {
    const s = base(), a = generateForecast(s, 'lakeside', date), b = generateForecast(s, 'lakeside', date);
    expect(a.inputHash).toBe(b.inputHash); expect(a.id).not.toBe(b.id);
    s.truck.name = 'changed'; s.locations[0].name = 'changed'; s.menu[0].stock = 0;
    expect(a.inputSnapshot.truck.name).toBe('Sol Taco'); expect(a.inputSnapshot.location.name).toBe('Lakeside Market');
    expect(a.inputSnapshot.menu[0].stock).toBe(85);
  });
  it('gives deterministic tie order independent of incoming location order', () => {
    const s = base();
    const a = { ...s.locations[0], id: 'a' }, b = { ...s.locations[0], id: 'b' };
    s.locations = [b, a]; expect(rankLocations(s, date).map(f => f.locationId)).toEqual(['a', 'b']);
  });
});

describe('service-window weather', () => {
  function weather(): WeatherSnapshot {
    return { locationId: 'lakeside', source: 'manual', fetchedAt: date + 'T16:00:00Z', generatedAt: date + 'T16:00:00Z', periods: [18, 19, 20, 21].map(hour => ({ start: date + 'T' + hour + ':00:00Z', end: date + 'T' + (hour + 1) + ':00:00Z', tempF: 65, rainPercent: hour === 21 ? 100 : 0, windMph: 5, summary: 'Manual fixture' })) };
  }
  it('uses only hours overlapping the local service window', () => {
    const s = base();
    expect(generateForecast(s, 'lakeside', date, weather()).weatherFactor).toBe(1);
    const rainy = weather(); rainy.periods.forEach(p => { p.rainPercent = 100; });
    expect(generateForecast(s, 'lakeside', date, rainy).weatherFactor).toBeLessThan(1);
  });
  it('rejects weather for another location without preserving a mismatched snapshot', () => {
    const s = base(), wrong = weather(); wrong.locationId = 'spark';
    const f = generateForecast(s, 'lakeside', date, wrong);
    expect(f.weatherSource).toBe('unavailable'); expect(f.inputSnapshot.weather).toBeUndefined();
  });
  it('keeps missing and incomplete weather unknown instead of inventing sun', () => {
    const s = base(), missing = generateForecast(s, 'lakeside', date);
    expect(missing.weatherSource).toBe('unavailable'); expect(missing.factors.find(f => f.label === 'Weather')!.value).toBe('Unknown');
    const incomplete = weather(); incomplete.periods = incomplete.periods.slice(0, 1);
    const f = generateForecast(s, 'lakeside', date, incomplete);
    expect(f.weatherFactor).toBe(1); expect(f.warnings.join()).toContain('does not cover');
  });
});

describe('closed-loop analytics and CSV safety', () => {
  it('reports filtered demand accuracy, observed-sales error, and excluded counts separately', () => {
    const s = base();
    for (let i = 1; i <= 7; i++) {
      const serviceDate = addDays(date, -i), f = generateForecast({ ...s, logs: [] }, 'lakeside', serviceDate);
      f.generatedAt = serviceDate + 'T16:00:00Z';
      s.plans.push({ id: 'p' + i, date: serviceDate, locationId: 'lakeside', forecast: f, status: 'completed' });
      const actual = log('x' + i, serviceDate, 'lakeside', i <= 5 ? 90 : i === 6 ? 80 : 70);
      actual.forecastId = f.id;
      if (i === 6) { actual.soldOut = true; actual.prepped = 80; actual.waste = 0; }
      if (i === 7) { actual.comped = 5; actual.prepped = 85; }
      s.logs.push(actual);
    }
    const a = analyze(s);
    expect(a.wape).toBeCloseTo(50 / 450); expect(a.bias).toBeCloseTo(50 / 450);
    expect(a.observedWape).toBeCloseTo(100 / 600); expect(a.excluded).toBe(2); expect(a.matched).toBe(7);
    expect(serviceProfit(s.logs[0])).toBe(s.logs[0].revenueCents - s.logs[0].foodCostCents - s.logs[0].feesCents - s.logs[0].laborCents - s.logs[0].otherCents);
    expect(analyze({ ...s, logs: s.logs.slice(0, 4) }).wape).toBeNull();
  });
  it('round-trips CSV with quotes, multiline notes and spreadsheet formula protection', () => {
    const s = base(), record = log('csv-record', date);
    record.notes = '=HYPERLINK("https://example.com", "sample")\nSecond line, with comma';
    const csv = exportHistoryCSV([record]);
    expect(csv).toContain("'=HYPERLINK");
    const result = parseHistoryCSV(csv, s);
    expect(result.errors).toEqual([]); expect(result.rows).toEqual([record]);
    expect(historyCSVTemplate()).toContain('revenueCents');
  });
  it('rejects duplicate imports, malformed counts and unknown locations without mutating state', () => {
    const s = base(), record = log('import-one', date);
    s.logs = [record];
    expect(parseHistoryCSV(exportHistoryCSV([record]), s).errors.join()).toContain('Duplicate');
    expect(parseHistoryCSV(exportHistoryCSV([{ ...record, id: 'other', locationId: 'missing' }]), base()).errors.join()).toContain('Unknown locationId');
    expect(parseHistoryCSV(exportHistoryCSV([{ ...record, prepped: 1 }]), base()).errors.join()).toContain('Prepped');
    expect(s.logs).toEqual([record]);
  });
  it('rejects unclosed quotes and malicious extra headers', () => {
    expect(parseHistoryCSV('id,date\n"unterminated', base()).errors.join()).toContain('Unclosed');
    expect(parseHistoryCSV(historyCSVTemplate().trim() + ',ownerId\n', base()).errors.join()).toContain('Unknown headers');
  });
});

describe('review regressions: provenance, honest accuracy and strict imports', () => {
  it('never grades illustrative samples or retrospective plans', () => {
    const sample = seedWorkspace(true, now), a = analyze(sample);
    expect(a.wape).toBeNull(); expect(a.observedWape).toBeNull(); expect(a.sampleExcluded).toBe(8);
    const s = base(), f = generateForecast(s, 'lakeside', addDays(date, -1));
    expect(f.sample).toBe(false); expect(gradeableForecast(f)).toBe(false);
    expect(f.warnings.join()).toContain('Retrospective plan');
  });
  it('excludes post-service weather and uses timezone-aware pre-service cutoff across DST', () => {
    expect(serviceStartInstant('2026-11-01', '11:00', 'America/Los_Angeles')).toBe(Date.parse('2026-11-01T19:00:00Z'));
    const s = base(), f = generateForecast(s, 'lakeside', date);
    f.generatedAt = date + 'T17:59:59Z'; expect(gradeableForecast(f)).toBe(true);
    f.generatedAt = date + 'T18:00:00Z'; expect(gradeableForecast(f)).toBe(false);
    const weather: WeatherSnapshot = { locationId: 'lakeside', source: 'manual', fetchedAt: date + 'T19:00:00Z', generatedAt: date + 'T17:00:00Z', periods: [] };
    const retrospective = generateForecast(s, 'lakeside', date, weather);
    expect(gradeableForecast(retrospective)).toBe(false);
    expect(retrospective.warnings.join()).toContain('Retrospective weather');
  });
  it('keeps manual rain scenarios broadly uncertain and attributes the brief correctly', () => {
    const s = base();
    for (let i = 1; i <= 8; i++) s.logs.push(log('past-' + i, addDays(date, -i)));
    const f = generateForecast(s, 'lakeside', date, undefined, { rainPercent: 25 });
    expect(f.weatherOverridden).toBe(true); expect(f.weatherSource).toBe('manual');
    expect(f.low).toBe(Math.floor(f.demand * 0.55)); expect(f.high).toBe(Math.ceil(f.demand * 1.45));
    expect(buildBrief(s, f)).toContain('manual rain scenario'); expect(buildBrief(s, f)).not.toContain('Weather is unknown');
  });
  it('rejects overlapping periods rather than double-counting hourly coverage', () => {
    const weather = sampleWeather(base(), date).lakeside;
    weather.periods.push({ ...weather.periods[0] });
    expect(weatherSchema.safeParse(weather).success).toBe(false);
    const f = generateForecast(base(), 'lakeside', date, weather);
    expect(f.factors.find(factor => factor.label === 'Weather')!.value).toBe('Unknown');
    expect(f.warnings.join()).toContain('overlap');
  });
  it('requires explicit timestamp offsets and a supported model with matching diagnostic fingerprint', () => {
    const s = base(), f = generateForecast(s, 'lakeside', date);
    expect(f.inputHash).toBe(forecastInputHash(f.date, f.inputSnapshot));
    expect(forecastSchema.safeParse({ ...f, modelVersion: 'imaginary-model' }).success).toBe(false);
    expect(forecastSchema.safeParse({ ...f, inputHash: 'bad-hash' }).success).toBe(false);
    expect(forecastSchema.safeParse({ ...f, generatedAt: '2026-10-28T16:00:00' }).success).toBe(false);
    expect(forecastSchema.safeParse({ ...f, sample: true }).success).toBe(false);
    expect(forecastSchema.safeParse(f).success).toBe(true);
  });
  it('keeps zero demand as zero and rejects snapshot history from another location', () => {
    const s = base(); s.locations[0].baseDemand = 0;
    const f = generateForecast(s, 'lakeside', date);
    expect(f.baselineDemand).toBe(0); expect(f.demand).toBe(0); expect(f.high).toBe(0);
    const invalid = structuredClone(f); invalid.inputSnapshot.history = [log('wrong-site', addDays(date, -1), 'spark')];
    invalid.inputHash = forecastInputHash(invalid.date, invalid.inputSnapshot);
    expect(forecastSchema.safeParse(invalid).success).toBe(false);
  });
  it('rejects future actuals using the truck local date and enforces service uniqueness', () => {
    const s = base(), future = log('future-actual', addDays(date, 1));
    expect(() => validateWorkspace({ ...s, logs: [future] }, now)).toThrow();
    expect(parseHistoryCSV(exportHistoryCSV([future]), s, now).rows).toEqual([]);
    const first = log('first', date), duplicate = { ...first, id: 'second', sold: 79, prepped: 89 };
    expect(() => validateWorkspace({ ...s, logs: [first, duplicate] }, now)).toThrow();
    expect(parseHistoryCSV(exportHistoryCSV([first, duplicate]), s, now).rows).toEqual([]);
  });
  it('returns no valid rows when any CSV row is invalid, and caps the error report at 100', () => {
    const s = base(), valid = log('valid', date), bad = { ...log('bad', addDays(date, -1)), prepped: -1 };
    expect(parseHistoryCSV(exportHistoryCSV([valid, bad]), s, now).rows).toEqual([]);
    const badRow = exportHistoryCSV([bad]).split('\r\n')[2];
    const many = parseHistoryCSV(historyCSVTemplate() + Array.from({ length: 150 }, () => badRow).join('\r\n'), s, now);
    expect(many.errors.length).toBeLessThanOrEqual(100); expect(many.rows).toEqual([]);
  });
  it('versions the CSV format and round-trips leading control characters safely', () => {
    const s = base(), record = log('control-notes', date); record.notes = '\tordinary text\rnext line';
    const csv = exportHistoryCSV([record]);
    expect(csv.startsWith('#curbside-history,v1,owned\r\n')).toBe(true); expect(csv).toContain("'\tordinary");
    expect(parseHistoryCSV(csv, s, now).rows).toEqual([record]);
    expect(parseHistoryCSV(csv.replace('#curbside-history,v1', '#curbside-history,v2'), s, now).errors.join()).toContain('Unsupported');
  });
});

describe('forecast output bounds', () => {
  it('keeps extreme valid historical demand and prep shortfalls within the schema contract', () => {
    const s = base(); s.locations[0].baseDemand = 10_000;
    for (let i = 1; i <= 8; i++) s.logs.push({ ...log('large-' + i, addDays(date, -i * 7), 'lakeside', 100_000), prepped: 100_000, waste: 0 });
    const f = generateForecast(s, 'lakeside', date, undefined, { rainPercent: 0, demandMultiplier: 2, prepBufferPercent: 50 });
    expect(f.demand).toBeLessThanOrEqual(100_000); expect(f.high).toBeLessThanOrEqual(100_000);
    expect(f.stockShortfall).toBeLessThanOrEqual(100_000); expect(forecastSchema.safeParse(f).success).toBe(true);
  });
});

describe('explicit workspace and transfer provenance', () => {
  it('requires demo or owned provenance and gives blank real workspaces owned provenance', () => {
    expect(seedWorkspace(true, now).provenance).toBe('demo');
    expect(seedWorkspace(false, now).provenance).toBe('owned');
    const missing: Record<string, unknown> = { ...base() }; delete missing.provenance;
    expect(() => validateWorkspace(missing, now)).toThrow();
    expect(() => validateWorkspace({ ...base(), provenance: 'unknown' }, now)).toThrow();
  });
  it('marks every demo forecast as sample even when no sample weather is supplied', () => {
    const demo = seedWorkspace(true, now);
    const forecast = generateForecast(demo, 'lakeside', date);
    expect(forecast.sample).toBe(true); expect(forecast.inputSnapshot.provenance).toBe('demo');
    expect(forecast.inputSnapshot.weather).toBeUndefined(); expect(forecastSchema.safeParse(forecast).success).toBe(true);
    const owned = generateForecast(base(), 'lakeside', date);
    expect(owned.sample).toBe(false); expect(owned.inputSnapshot.provenance).toBe('owned');
  });
  it('labels CSV source explicitly and rejects demo transfers into owned workspaces', () => {
    const record = log('real-looking-id', date), owned = base(), demo = { ...base(), provenance: 'demo' as const };
    const demoCSV = exportHistoryCSV([record], 'demo'), ownedCSV = exportHistoryCSV([record], 'owned');
    expect(demoCSV.startsWith('#curbside-history,v1,demo\r\n')).toBe(true);
    expect(ownedCSV.startsWith('#curbside-history,v1,owned\r\n')).toBe(true);
    const blocked = parseHistoryCSV(demoCSV, owned, now);
    expect(blocked.rows).toEqual([]); expect(blocked.errors.join()).toContain('Demo history cannot be imported');
    expect(parseHistoryCSV(ownedCSV, owned, now).rows).toEqual([record]);
    expect(parseHistoryCSV(demoCSV, demo, now).rows).toEqual([record]);
    expect(parseHistoryCSV(ownedCSV, demo, now).rows).toEqual([record]);
    expect(historyCSVTemplate().startsWith('#curbside-history,v1,owned\r\n')).toBe(true);
    expect(parseHistoryCSV(ownedCSV.replace(',v1,owned', ',v1'), owned, now).errors.join()).toContain('missing provenance');
  });
});
