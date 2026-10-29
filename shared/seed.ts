import type { Location, WeatherSnapshot, Workspace } from './types.js';
import { addDays, generateForecast, getLocalDate } from './engine.js';

export function seedWorkspace(demo = false, now: Date = new Date()): Workspace {
  const date = getLocalDate('America/Los_Angeles', now);
  const state: Workspace = {
    schemaVersion: 1, provenance: demo ? 'demo' : 'owned',
    truck: { name: demo ? 'Sol Taco' : 'My food truck', ownerName: demo ? 'Maya' : '', cuisine: demo ? 'California tacos' : '', city: demo ? 'Oakland, CA' : '', timeZone: 'America/Los_Angeles', currency: 'USD', capacity: 180, baselineDemand: 100, serviceStart: '11:00', serviceEnd: '14:00', laborHours: 4, laborRateCents: 2200, fuelCostCents: 1800, commissaryCostCents: 2500, processingBps: 290, processingFixedCents: 30, briefTime: '07:00' },
    locations: [], menu: [], events: [], partnerships: [], logs: [], plans: [], checklist: [], campaignDraft: ''
  };
  if (!demo) return state;
  const makeLocation = (id: string, name: string, address: string, lat: number, lon: number, type: Location['type'], baseDemand: number, feeCents: number, covered: boolean): Location => ({
    id, name, address, lat, lon, type, baseDemand, feeCents, travelCostCents: 900, covered,
    permitStatus: 'confirmed', permitExpiresOn: addDays(date, 120), confirmedOn: addDays(date, -14), allowedDays: [0, 1, 2, 3, 4, 5, 6], openTime: '09:00', closeTime: '21:00',
    notes: 'Illustrative demo location. Operator access and permit details are sample attestations, not verified permissions.'
  });
  state.locations = [
    makeLocation('lakeside', 'Lakeside Market', 'Lakeside Drive, Oakland, CA · sample site', 37.8079, -122.2601, 'market', 138, 3500, true),
    makeLocation('spark', 'Spark Social', 'Mission Bay, San Francisco, CA · sample site', 37.7705, -122.3911, 'market', 152, 7500, true),
    makeLocation('mission', 'Mission Bay Hub', 'Third Street, San Francisco, CA · sample site', 37.7726, -122.3884, 'office', 126, 2200, false),
    makeLocation('brewery', 'West Oakland Brewing', 'West Oakland, CA · sample venue', 37.8122, -122.2861, 'brewery', 118, 1500, true),
    { ...makeLocation('civic', 'Civic Center Plaza', 'Downtown Oakland, CA · sample prospect', 37.8051, -122.272, 'event', 165, 5000, false), permitStatus: 'pending', confirmedOn: '', permitExpiresOn: '', notes: 'Sample prospect; do not operate before confirming access and permits.' }
  ];
  state.menu = [
    { id: 'demo-carnitas', name: 'Slow-cooked carnitas', priceCents: 1400, costCents: 390, mixPercent: 45, stock: 85, active: true },
    { id: 'demo-mushroom', name: 'Crispy mushroom', priceCents: 1300, costCents: 330, mixPercent: 35, stock: 70, active: true },
    { id: 'demo-chicken', name: 'Citrus chicken', priceCents: 1350, costCents: 360, mixPercent: 20, stock: 50, active: true }
  ];
  state.events = [
    { id: 'demo-market-today', name: 'Lakeside lunchtime market', date, locationId: 'lakeside', startTime: '11:00', endTime: '15:00', attendance: 600, upliftPercent: 22, sourceUrl: 'https://example.com/demo/lakeside-market', confirmed: true, notes: 'Entirely illustrative event and attendance assumption.' },
    { id: 'demo-brewery-friday', name: 'Makers & music afternoon', date: addDays(date, 2), locationId: 'brewery', startTime: '12:00', endTime: '18:00', attendance: 350, upliftPercent: 18, sourceUrl: 'https://example.com/demo/makers-market', confirmed: true, notes: 'Sample partnership event; uplift is an assumption, not measured.' },
    { id: 'demo-civic-next', name: 'Community lunch pop-up', date: addDays(date, 4), locationId: 'civic', startTime: '11:00', endTime: '14:00', attendance: 800, upliftPercent: 35, sourceUrl: '', confirmed: false, notes: 'Prospect only. Excluded from the forecast until confirmed.' }
  ];
  state.partnerships = [
    { id: 'demo-partner-market', venue: 'Lakeside Market Collective', contact: 'Sample market coordinator', stage: 'confirmed', locationId: 'lakeside', nextAction: 'Confirm covered bay for next week', nextDate: addDays(date, 1), terms: '$35 daily site fee; illustrative terms.' },
    { id: 'demo-partner-brewery', venue: 'West Oakland Brewing', contact: 'Sample taproom manager', stage: 'contacted', locationId: 'brewery', nextAction: 'Review a recurring Friday lunch', nextDate: addDays(date, 2), terms: 'Proposed $15 site fee; no outreach has been sent.' },
    { id: 'demo-partner-office', venue: 'Mission Bay workspaces', contact: 'Sample community team', stage: 'prospect', locationId: 'mission', nextAction: 'Draft a lunch partnership proposal', nextDate: addDays(date, 3), terms: 'Potential weekday anchor venue; sample lead.' }
  ];
  const eligibleIds = ['lakeside', 'spark', 'mission', 'brewery'];
  for (let i = 42; i >= 1; i--) {
    const serviceDate = addDays(date, -i);
    const locationId = eligibleIds[i % 4];
    const base = state.locations.find(l => l.id === locationId)!.baseDemand;
    const sold = Math.max(45, Math.round(base * (0.73 + ((i * 17) % 29) / 100)));
    const soldOut = i % 13 === 0;
    const comped = !soldOut && i % 10 === 0 ? 3 : 0;
    const waste = soldOut ? 0 : 6 + i % 9;
    const prepped = sold + comped + waste;
    state.logs.push({
      id: 'demo-log-' + serviceDate, date: serviceDate, locationId, prepped, sold, comped, waste,
      revenueCents: sold * 1355, foodCostCents: prepped * 364, laborCents: 8800,
      feesCents: Math.round(sold * 1355 * 0.029) + sold * 30 + state.locations.find(l => l.id === locationId)!.feeCents,
      otherCents: 5200, soldOut, soldOutTime: soldOut ? '13:15' : '', forecastId: '',
      notes: 'Illustrative sample service. ' + (soldOut ? 'Sold out early; observed sales are a demand lower bound.' : 'End-of-service actuals captured.')
    });
  }
  // Sample snapshots are visibly sample forecasts; never presented as measured model accuracy.
  for (const log of state.logs.slice(-8)) {
    const priorEligible = state.locations.map(l => ({ ...l, confirmedOn: addDays(log.date, -14) }));
    const pastState = { ...state, locations: priorEligible };
    const forecast = generateForecast(pastState, log.locationId, log.date, sampleWeather(pastState, log.date)[log.locationId]);
    forecast.id = 'sample-fc-' + log.date + '-' + log.locationId;
    forecast.generatedAt = log.date + 'T13:00:00.000Z';
    state.plans.push({ id: 'demo-plan-' + log.date, date: log.date, locationId: log.locationId, forecast, status: 'completed' });
    log.forecastId = forecast.id;
  }
  state.checklist = [
    { id: 'demo-check-permit', date, text: 'Confirm today’s site access and permit', done: true },
    { id: 'demo-check-stock', date, text: 'Count menu stock before the first batch', done: true },
    { id: 'demo-check-weather', date, text: 'Check the hourly rain window', done: false },
    { id: 'demo-check-pack', date, text: 'Pack canopy, utensils and payment terminal', done: false },
    { id: 'demo-check-actuals', date, text: 'Log sales and waste after service', done: false }
  ];
  state.campaignDraft = 'Lunch is on at Lakeside! Fresh California tacos from 11–2. Stop by for slow-cooked carnitas, crispy mushroom and citrus chicken. Draft only — confirm your location before sharing.';
  return state;
}

export function sampleWeather(state: Workspace, date: string): Record<string, WeatherSnapshot> {
  const anchor = Date.parse(date + 'T00:00:00Z');
  const localHour = (d: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: state.truck.timeZone, hour: '2-digit', hourCycle: 'h23' }).format(d));
  return Object.fromEntries(state.locations.map((location, index) => [location.id, {
    locationId: location.id, source: 'sample' as const, fetchedAt: date + 'T13:00:00.000Z', generatedAt: date + 'T12:00:00.000Z', grid: 'illustrative-bay-area',
    periods: Array.from({ length: 48 }, (_, hour) => {
      const start = new Date(anchor + hour * 3600_000);
      const clock = localHour(start);
      const rain = clock >= 13 && clock < 19 ? 65 : clock >= 11 && clock < 13 ? 25 : 10;
      return { start: start.toISOString(), end: new Date(start.getTime() + 3600_000).toISOString(), tempF: Math.round(59 + Math.sin((clock - 6) / 24 * Math.PI * 2) * 6 + index), rainPercent: rain, windMph: 8 + index * 2, summary: rain >= 60 ? 'Sample: afternoon showers' : rain >= 20 ? 'Sample: chance of showers' : 'Sample: partly cloudy' };
    })
  }]));
}
