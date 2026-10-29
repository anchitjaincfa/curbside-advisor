import type { ServiceLog, Workspace } from './types.js';
import { serviceLogSchema } from './schema.js';

const fields: (keyof ServiceLog)[] = ['id', 'date', 'locationId', 'prepped', 'sold', 'comped', 'waste', 'revenueCents', 'foodCostCents', 'laborCents', 'feesCents', 'otherCents', 'soldOut', 'soldOutTime', 'forecastId', 'notes'];
const numeric = new Set<keyof ServiceLog>(['prepped', 'sold', 'comped', 'waste', 'revenueCents', 'foodCostCents', 'laborCents', 'feesCents', 'otherCents']);
const required = fields.filter(f => !['soldOutTime', 'forecastId', 'notes'].includes(f));
const unprotect = (value: string) => /^'(?:'|[ \t\r\n]*[=+@-])/.test(value) ? value.slice(1) : value;
const protect = (value: string) => /^(?:'|[ \t\r\n]*[=+@-])/.test(value) ? "'" + value : value;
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

const signature = (row: ServiceLog) => [row.date, row.locationId, row.prepped, row.sold, row.revenueCents].join('|');

export function parseHistoryCSV(text: string, state: Workspace): { rows: ServiceLog[]; errors: string[] } {
  if (text.length > 2_000_000) return { rows: [], errors: ['CSV exceeds the 2 MB import limit. Split it into smaller files.'] };
  let parsed: string[][];
  try { parsed = readRows(text.replace(/^\uFEFF/, '')); } catch (error) { return { rows: [], errors: [error instanceof Error ? error.message : 'Invalid CSV.'] }; }
  if (!parsed.length) return { rows: [], errors: ['CSV is empty. Download the history template first.'] };
  const header = parsed[0].map(h => h.trim());
  const duplicates = header.filter((h, i) => header.indexOf(h) !== i);
  const missing = required.filter(f => !header.includes(f));
  const unknown = header.filter(h => !fields.includes(h as keyof ServiceLog));
  if (duplicates.length || missing.length || unknown.length) return { rows: [], errors: [
    ...(duplicates.length ? ['Duplicate headers: ' + duplicates.join(', ')] : []),
    ...(missing.length ? ['Missing headers: ' + missing.join(', ')] : []),
    ...(unknown.length ? ['Unknown headers: ' + unknown.join(', ') + '. Monetary columns must be integer cents.'] : [])
  ] };
  if (parsed.length - 1 + state.logs.length > 5000) return { rows: [], errors: ['Import would exceed 5,000 service records.'] };
  const locations = new Set(state.locations.map(l => l.id));
  const ids = new Set(state.logs.map(l => l.id));
  const signatures = new Set(state.logs.map(signature));
  const forecasts = new Map(state.plans.map(p => [p.forecast.id, p.forecast]));
  const rows: ServiceLog[] = [], errors: string[] = [];
  for (let i = 1; i < parsed.length; i++) {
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
    if (!locations.has(log.locationId)) { errors.push(label + 'Unknown locationId "' + log.locationId + '". Add that location first.'); continue; }
    if (ids.has(log.id) || signatures.has(signature(log))) { errors.push(label + 'Duplicate service record or identifier.'); continue; }
    if (log.forecastId) {
      const forecast = forecasts.get(log.forecastId);
      if (!forecast || forecast.date !== log.date || forecast.locationId !== log.locationId) { errors.push(label + 'Linked forecast does not match an existing plan.'); continue; }
    }
    ids.add(log.id); signatures.add(signature(log)); rows.push(log);
    if (errors.length >= 100) { errors.push('Stopped after 100 errors. Fix these rows and import again.'); break; }
  }
  if (parsed.length === 1) errors.push('Template contains no service records yet.');
  return { rows, errors };
}

export function exportHistoryCSV(logs: ServiceLog[]): string {
  return fields.join(',') + '\r\n' + logs.map(log => fields.map(field => quote(log[field])).join(',')).join('\r\n') + (logs.length ? '\r\n' : '');
}

export function historyCSVTemplate(): string { return fields.join(',') + '\r\n'; }
