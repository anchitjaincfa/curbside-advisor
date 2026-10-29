export type Provenance = 'demo' | 'owned';
export type Stage = 'prospect' | 'contacted' | 'confirmed' | 'inactive';
export interface Truck {
  name: string; ownerName: string; cuisine: string; city: string; timeZone: string; currency: 'USD';
  capacity: number; baselineDemand: number; serviceStart: string; serviceEnd: string;
  laborHours: number; laborRateCents: number; fuelCostCents: number; commissaryCostCents: number;
  processingBps: number; processingFixedCents: number; briefTime: string;
}
export interface Location {
  id: string; name: string; address: string; lat: number; lon: number;
  type: 'market' | 'office' | 'brewery' | 'event' | 'other';
  baseDemand: number; feeCents: number; travelCostCents: number; covered: boolean;
  permitStatus: 'confirmed' | 'pending' | 'restricted'; permitExpiresOn: string; confirmedOn: string;
  allowedDays: number[]; openTime: string; closeTime: string; notes: string;
}
export interface MenuItem { id: string; name: string; priceCents: number; costCents: number; mixPercent: number; stock: number; active: boolean; }
export interface TruckEvent {
  id: string; name: string; date: string; locationId: string; startTime: string; endTime: string;
  attendance: number; upliftPercent: number; sourceUrl: string; confirmed: boolean; notes: string;
}
export interface Partnership { id: string; venue: string; contact: string; stage: Stage; locationId: string; nextAction: string; nextDate: string; terms: string; }
export interface ServiceLog {
  id: string; date: string; locationId: string; prepped: number; sold: number; comped: number; waste: number;
  revenueCents: number; foodCostCents: number; laborCents: number; feesCents: number; otherCents: number;
  soldOut: boolean; soldOutTime: string; forecastId: string; notes: string;
}
export interface WeatherPeriod { start: string; end: string; tempF: number; rainPercent: number | null; windMph: number; summary: string; }
export interface WeatherSnapshot {
  locationId: string; source: 'sample' | 'nws' | 'manual' | 'unavailable'; fetchedAt: string;
  generatedAt: string; periods: WeatherPeriod[]; error?: string; grid?: string;
}
export interface Scenario { rainPercent?: number; demandMultiplier?: number; prepBufferPercent?: number; }
export interface Allocation { itemId: string; name: string; quantity: number; priceCents: number; costCents: number; }
export interface ForecastInputs { provenance: Provenance; truck: Truck; location: Location; menu: MenuItem[]; events: TruckEvent[]; history: ServiceLog[]; weather?: WeatherSnapshot; scenario: Scenario; }
export interface Forecast {
  id: string; modelVersion: string; date: string; locationId: string; locationName: string; generatedAt: string; inputHash: string;
  eligible: boolean; reasons: string[]; warnings: string[]; baselineDemand: number; weatherFactor: number; eventFactor: number;
  demand: number; low: number; high: number; prep: number; stockShortfall: number; revenueCents: number;
  foodCostCents: number; processingCents: number; laborCents: number; travelCents: number; venueFeeCents: number; fixedCents: number;
  profitCents: number; breakEven: number | null; confidence: 'prior' | 'history'; historyCount: number;
  allocations: Allocation[]; weatherSource: WeatherSnapshot['source']; weatherFetchedAt: string; sample: boolean; weatherOverridden: boolean;
  factors: { label: string; value: string; detail: string }[]; inputSnapshot: ForecastInputs;
}
export interface Plan { id: string; date: string; locationId: string; forecast: Forecast; status: 'planned' | 'completed'; }
export interface ChecklistItem { id: string; date: string; text: string; done: boolean; }
export interface Workspace {
  schemaVersion: 1; provenance: Provenance; truck: Truck; locations: Location[]; menu: MenuItem[]; events: TruckEvent[];
  partnerships: Partnership[]; logs: ServiceLog[]; plans: Plan[]; checklist: ChecklistItem[]; campaignDraft: string;
}
export interface Analytics {
  revenueCents: number; profitCents: number; waste: number; sold: number; services: number;
  wape: number | null; bias: number | null; observedWape: number | null; excluded: number; matched: number; ineligibleForAccuracy?: number; sampleExcluded?: number;
  locations: { id: string; name: string; services: number; revenueCents: number; profitCents: number; sold: number }[];
}
export interface WorkspaceResponse { workspace: Workspace; revision: number; }
