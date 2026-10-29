import type { ServiceLog, Workspace } from './types.js';
import { serviceLogSchema } from './schema.js';
import { localDateAt } from './model.js';

const fields: (keyof ServiceLog)[] = ['id', 'date', 'locationId', 'prepped', 'sold', 'comped', 'waste', 'revenueCents', 'foodCostCents', 'laborCents', 'feesCents', 'otherCents', 'soldOut', 'soldOutTime', 'forecastId', 'notes'];
const numeric = new Set<keyof ServiceLog>(['prepped', 'sold', 'comped', 'waste', 'revenueCents', 'foodCostCents', 'laborCents', 'feesCents', 'otherCents']);
const required = fields.filter(f => !['soldOutTime', 'forecastId', 'notes'].includes(f));
const unprotect = (value: string) => /^'(?:'|[ \t\r\n]*[\t\r\n]|[ \t\r\n]*[=+@-])/.test(value) ? value.slice(1) : value;
const protect = (value: string) => /^(?:'|[ \t\r\n]*[\t\r\n]|[ \t\r\n]*[=+@-])/.test(value) ? "'" + value : value;
const quote = (value: unknown) => {
  const s = typeof value === 'string' ? protect(value) : String(value);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

function readRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else field += c;
    } else if (c === '"') {
      if (field || closed) throw new Error('Unexpected quote in an unquoted field.');
      quoted = true;
    } else if (c === ',') { row.push(field); field = ''; closed = false; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); if (row.some(v => v.trim())) rows.push(row);
      row = []; field = ''; closed = false;
    } else {
      if (closed) throw new Error('Unexpected text after a closing quote.');
      field += c;
    }
  }
  if (quoted) throw new Error('Unclosed quoted field.');
  row.push(field); if (row.some(v => v.trim())) rows.push(row);
  return rows;
}

const signature = (row: ServiceLog) => [row.date, row.locationId].join('|');
const formatMarker = ['#curbside-history', 'v1'];

export function parseHistoryCSV(text: string, state: Workspace, now: Date = new Date()): { rows: ServiceLog[]; errors: string[] } {
  if (text.length > 2_000_000) return { rows: [], errors: ['CSV exceeds the 2 MB import limit. Split it into smaller files.'] };
  let parsed: string[][];
  try { parsed = readRows(text.replace(/^\uFEFF/, '')); } catch (error) { return { rows: [], errors: [error instanceof Error ? error.message : 'Invalid CSV.'] }; }
  if (!parsed.length) return { rows: [], errors: ['CSV is empty. Download the history template first.'] };
  if (parsed[0].length !== 3 || parsed[0][0] !== formatMarker[0] || parsed[0][1] !== formatMarker[1] || !['demo', 'owned'].includes(parsed[0][2])) return { rows: [], errors: ['Unsupported history CSV format or missing provenance. Download the version 1 template (#curbside-history,v1,owned).'] };
  if (parsed[0][2] === 'demo' && state.provenance === 'owned') return { rows: [], errors: ['Demo history cannot be imported into an owned cloud workspace. Use your own service records.'] };
  if (parsed.length < 2) return { rows: [], errors: ['CSV is missing its column headers.'] };
  const header = parsed[1].map(h => h.trim());
  const duplicates = header.filter((h, i) => header.indexOf(h) !== i);
  const missing = required.filter(f => !header.includes(f));
  const unknown = header.filter(h => !fields.includes(h as keyof ServiceLog));
  if (duplicates.length || missing.length || unknown.length) return { rows: [], errors: [
    ...(duplicates.length ? ['Duplicate headers: ' + duplicates.join(', ')] : []),
    ...(missing.length ? ['Missing headers: ' + missing.join(', ')] : []),
    ...(unknown.length ? ['Unknown headers: ' + unknown.join(', ') + '. Monetary columns must be integer cents.'] : [])
  ] };
  if (parsed.length - 2 + state.logs.length > 5000) return { rows: [], errors: ['Import would exceed 5,000 service records.'] };
  const locations = new Set(state.locations.map(l => l.id));
  const ids = new Set(state.logs.map(l => l.id));
  const signatures = new Set(state.logs.map(signature));
  const forecasts = new Map(state.plans.map(p => [p.forecast.id, p.forecast]));
  const linkedForecastIds = new Set(state.logs.filter(l => l.forecastId).map(l => l.forecastId));
  const today = localDateAt(state.truck.timeZone, now);
  const rows: ServiceLog[] = [], errors: string[] = [];
  for (let i = 2; i < parsed.length; i++) {
    if (errors.length >= 99) { errors.push('Stopped after 99 row errors. Fix these rows and import again.'); break; }
    const label = 'Row ' + (i + 1) + ': ';
    if (parsed[i].length !== header.length) { errors.push(label + 'Column count does not match the header.'); continue; }
    const raw: Record<string, unknown> = { soldOutTime: '', forecastId: '', notes: '' };
    let numericError = '';
    header.forEach((key, column) => {
      const field = key as keyof ServiceLog;
      const value = parsed[i][column];
      if (numeric.has(field)) {
        if (!/^\d+$/.test(value.trim())) numericError = field + ' must be a nonnegative whole number (money in cents).';
        raw[field] = Number(value.trim());
      } else if (field === 'soldOut') {
        const v = value.trim().toLowerCase();
        if (!['true', 'false', '1', '0'].includes(v)) numericError = 'soldOut must be true or false.';
        raw[field] = v === 'true' || v === '1';
      } else raw[field] = unprotect(value);
    });
    if (numericError) { errors.push(label + numericError); continue; }
    const result = serviceLogSchema.safeParse(raw);
    if (!result.success) { errors.push(label + result.error.issues.map(e => e.path.join('.') + ': ' + e.message).join('; ')); continue; }
    const log = result.data as ServiceLog;
    if (log.date > today) { errors.push(label + 'Actual service records cannot be in the future for the truck timezone.'); continue; }
    if (!locations.has(log.locationId)) { errors.push(label + 'Unknown locationId "' + log.locationId + '". Add that location first.'); continue; }
    if (ids.has(log.id) || signatures.has(signature(log))) { errors.push(label + 'Duplicate service record or identifier.'); continue; }
    if (log.forecastId) {
      if (linkedForecastIds.has(log.forecastId)) { errors.push(label + 'A forecast may be linked to only one actual service.'); continue; }
      const forecast = forecasts.get(log.forecastId);
      if (!forecast || forecast.date !== log.date || forecast.locationId !== log.locationId) { errors.push(label + 'Linked forecast does not match an existing plan.'); continue; }
    }
    ids.add(log.id); signatures.add(signature(log)); if (log.forecastId) linkedForecastIds.add(log.forecastId); rows.push(log);
  }
  if (parsed.length === 2) errors.push('Template contains no service records yet.');
  return { rows: errors.length ? [] : rows, errors };
}

export function exportHistoryCSV(logs: ServiceLog[], provenance?: Workspace['provenance']): string {
  const source = provenance ?? (logs.some(log => /^(demo|sample|seed)-/.test(log.id)) ? 'demo' : 'owned');
  return [...formatMarker, source].join(',') + '\r\n' + fields.join(',') + '\r\n' + logs.map(log => fields.map(field => quote(log[field])).join(',')).join('\r\n') + (logs.length ? '\r\n' : '');
}

export function historyCSVTemplate(): string { return [...formatMarker, 'owned'].join(',') + '\r\n' + fields.join(',') + '\r\n'; }
