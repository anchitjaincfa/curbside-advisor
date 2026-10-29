import { createServer, request as nodeRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Workspace, WorkspaceResponse } from '../shared/types.js';
import { validateWorkspace } from '../shared/schema.js';
import { seedWorkspace } from '../shared/seed.js';
import { generateForecast, getLocalDate } from '../shared/engine.js';
import { handler } from '../server/handler.js';
import { migrate } from '../server/migrate.js';
import { closePool, getPool } from '../server/db.js';
import { resetAuthForTests } from '../server/auth.js';

const candidate = process.env.DATABASE_URL || '';
const connection = process.env.TEST_DATABASE_URL || (/localhost|127\.0\.0\.1/.test(candidate) ? candidate : '');
describe.skipIf(!connection)('authenticated API against ephemeral PostgreSQL', () => {
  let server: Server, origin: string;
  let a = '', b = '', ownerA = '', ownerB = '';
  const password = 'Curbside-test-password-42!';
  const emailA = 'a-' + crypto.randomUUID() + '@example.test';
  const emailB = 'b-' + crypto.randomUUID() + '@example.test';
  function cookie(response: Response) { return response.headers.getSetCookie().map((v) => v.split(';')[0]).join('; '); }
  async function request(path: string, method = 'GET', body?: unknown, authCookie = '', originValue: string | null = origin) {
    const headers: Record<string, string> = {};
    if (authCookie) headers.Cookie = authCookie;
    if (originValue !== null) headers.Origin = originValue;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(origin + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }
  async function workspace(authCookie = a): Promise<WorkspaceResponse> {
    const result = await request('/api/workspace', 'GET', undefined, authCookie);
    expect(result.status).toBe(200);
    return result.json() as Promise<WorkspaceResponse>;
  }
  beforeAll(async () => {
    process.env.DATABASE_URL = connection;
    process.env.BETTER_AUTH_SECRET = 'ci-only-not-production-7ded3ec92e9a49ffbf67c994';
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    resetAuthForTests();
    server = createServer((req, res) => { void handler(req, res); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    process.env.APP_ORIGIN = origin;
    await migrate();
    // This suite only targets an ephemeral/local database. Reset shared IP counters for reruns.
    await getPool().query('TRUNCATE TABLE "rateLimit"');
    for (const email of [emailA, emailB]) {
      const response = await request('/api/auth/sign-up/email', 'POST', { name: email === emailA ? 'Owner A' : 'Owner B', email, password });
      expect(response.status, await response.clone().text()).toBe(200);
      const data = await response.json();
      if (email === emailA) { a = cookie(response); ownerA = data.user.id; }
      else { b = cookie(response); ownerB = data.user.id; }
    }
  }, 60000);
  afterAll(async () => {
    if (ownerA || ownerB) await getPool().query('DELETE FROM "user" WHERE id = ANY($1::text[])', [[ownerA, ownerB].filter(Boolean)]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    resetAuthForTests();
    await closePool();
  });

  it('requires session and exact Origin; health exposes only truthful capabilities', async () => {
    expect((await request('/api/workspace')).status).toBe(401);
    expect((await request('/api/advisor', 'POST', { forecastId: 'missing', requestId: crypto.randomUUID() })).status).toBe(401);
    const health = await (await request('/api/health')).json();
    expect(health.capabilities).toEqual({ database: true, auth: true, weather: true, sms: false, ai: false });
    const state = await workspace();
    expect((await request('/api/advisor', 'POST', { forecastId: 'missing', requestId: crypto.randomUUID() }, a, 'https://foreign.example')).status).toBe(403);
    expect((await request('/api/advisor', 'POST', { forecastId: 'missing', requestId: crypto.randomUUID(), prompt: 'Do not accept client prose' }, a)).status).toBe(400);
    for (const originValue of ['https://foreign.example', null]) expect((await request('/api/workspace', 'PUT', state, a, originValue)).status).toBe(403);
    expect((await request('/api/account', 'DELETE', { confirmation: 'DELETE' }, a, 'https://foreign.example')).status).toBe(403);
  });
  it('isolates all owner-facing routes and rejects client owner IDs', async () => {
    const initial = await workspace();
    initial.workspace.truck.name = 'A confidential truck';
    initial.workspace.locations.push({ ...seedWorkspace(true).locations[0]!, id: 'owner-a-only' });
    const saved = await request('/api/workspace', 'PUT', initial, a);
    expect(saved.status, await saved.clone().text()).toBe(200);
    const other = await workspace(b);
    expect(other.workspace.truck.name).not.toBe('A confidential truck');
    const exported = await (await request('/api/account/export', 'GET', undefined, b)).json() as Workspace;
    expect(exported.truck.name).not.toBe('A confidential truck');
    expect((await request('/api/workspace', 'PUT', { ...other, ownerId: ownerA }, b)).status).toBe(400);
    const ownLocation = (await workspace()).workspace.locations.find((location) => location.id === 'owner-a-only')!;
    expect(ownLocation).toBeDefined();
    expect((await request('/api/weather?locationId=owner-a-only&lat=' + ownLocation.lat + '&lon=' + ownLocation.lon, 'GET', undefined, b)).status).toBe(404);
  });
  it('detects concurrent writes, preserves pending edits, and restores the previous revision', async () => {
    const current = await workspace();
    const first = structuredClone(current), second = structuredClone(current);
    first.workspace.truck.name = 'First concurrent edit';
    second.workspace.truck.name = 'Second concurrent edit';
    const results = await Promise.all([request('/api/workspace', 'PUT', first, a), request('/api/workspace', 'PUT', second, a)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const conflict = await results.find((r) => r.status === 409)!.json();
    expect(conflict.code).toBe('REVISION_CONFLICT');
    const after = await workspace();
    expect(after.revision).toBe(current.revision + 1);
    const restored = await request('/api/workspace/restore', 'POST', { revision: after.revision }, a);
    expect(restored.status).toBe(200);
    expect((await restored.json()).workspace.truck.name).toBe(current.workspace.truck.name);
  });
  it('validates the complete document and does not mutate on invalid input', async () => {
    const current = await workspace();
    const bad = structuredClone(current);
    bad.workspace.truck.capacity = -5;
    expect((await request('/api/workspace', 'PUT', bad, a)).status).toBe(400);
    expect((await workspace()).revision).toBe(current.revision);
    const demo = await request('/api/workspace', 'PUT', { workspace: seedWorkspace(true), revision: current.revision }, a);
    expect(demo.status).toBe(400);
    expect((await demo.json()).error).toContain('Sample workspace');
    expect((await workspace()).revision).toBe(current.revision);
    expect((await request('/api/workspace/reset', 'POST', { revision: current.revision, confirmation: 'oops' }, a)).status).toBe(400);
    expect((await request('/api/workspace', 'PUT', { ...current, replace: true }, a)).status).toBe(400);
  });
  it('rejects malformed JSON and bounds chunked auth bodies before library parsing', async () => {
    const malformed = await fetch(origin + '/api/workspace', { method: 'PUT', headers: { Origin: origin, Cookie: a, 'Content-Type': 'application/json' }, body: '{broken' });
    expect(malformed.status).toBe(400);
    const chunked = await new Promise<number>((resolve, reject) => {
      const request = nodeRequest(origin + '/api/auth/sign-in/email', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' } }, (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode || 0));
      });
      request.on('error', reject);
      request.write('{"email":"');
      request.write('a'.repeat(17000));
      request.end('","password":"test"}');
    });
    expect(chunked).toBe(413);
  });
  it('keeps forecast IDs immutable across removal, reset and replacement', async () => {
    const sample = Object.assign(seedWorkspace(true), { provenance: 'owned' as const });
    const date = getLocalDate(sample.truck.timeZone);
    const forecast = generateForecast(sample, sample.locations[0]!.id, date);
    sample.logs.forEach((log) => { log.forecastId = ''; });
    sample.plans = [{ id: 'immutable-plan', date, locationId: forecast.locationId, forecast, status: 'planned' }];
    validateWorkspace(sample);
    const current = await workspace();
    const saved = await request('/api/workspace', 'PUT', { workspace: sample, revision: current.revision, replace: true, confirmation: 'REPLACE' }, a);
    expect(saved.status, await saved.clone().text()).toBe(200);
    const stored = await workspace();
    const withoutPlans = structuredClone(stored);
    withoutPlans.workspace.plans = [];
    withoutPlans.workspace.logs.forEach((log) => { log.forecastId = ''; });
    validateWorkspace(withoutPlans.workspace);
    expect((await request('/api/workspace', 'PUT', withoutPlans, a)).status).toBe(200);
    const removed = await workspace();
    const restore = await request('/api/workspace/restore', 'POST', { revision: removed.revision }, a);
    expect(restore.status).toBe(200);
    expect((await restore.json()).workspace.plans[0].forecast.id).toBe(forecast.id);
    const now = await workspace();
    now.workspace.plans[0]!.forecast.profitCents += 1;
    now.workspace.plans[0]!.forecast.revenueCents += 1;
    validateWorkspace(now.workspace);
    const rejected = await request('/api/workspace', 'PUT', now, a);
    expect(rejected.status).toBe(409);
    expect((await rejected.json()).code).toBe('SNAPSHOT_IMMUTABLE');
    const reset = await request('/api/workspace/reset', 'POST', { revision: now.revision, confirmation: 'RESET' }, a);
    expect(reset.status).toBe(200);
    const revision = (await reset.json()).revision;
    expect((await request('/api/workspace', 'PUT', { workspace: now.workspace, revision, replace: true, confirmation: 'REPLACE' }, a)).status).toBe(409);
  });
  it('revokes every older session on password change even when the client requests false', async () => {
    const login = await request('/api/auth/sign-in/email', 'POST', { email: emailA, password });
    expect(login.status).toBe(200);
    const secondSession = cookie(login);
    const changed = await request('/api/auth/change-password', 'POST', { currentPassword: password, newPassword: 'Changed-ci-password-43!', revokeOtherSessions: false }, a);
    expect(changed.status, await changed.clone().text()).toBe(200);
    const newCookie = cookie(changed);
    expect((await request('/api/workspace', 'GET', undefined, secondSession)).status).toBe(401);
    expect((await request('/api/workspace', 'GET', undefined, a)).status).toBe(401);
    expect((await request('/api/workspace', 'GET', undefined, newCookie)).status).toBe(200);
    a = newCookie;
    const signedOut = await request('/api/auth/sign-out', 'POST', {}, a);
    expect(signedOut.status).toBe(200);
    expect((await request('/api/workspace', 'GET', undefined, a)).status).toBe(401);
  });
  it('bounds the append-only archive under the owner write lock', async () => {
    await getPool().query("INSERT INTO curbside_forecast_snapshot(owner_id, forecast_id, document) SELECT $1, 'cap-' || n::text, '{}'::jsonb FROM generate_series(1,2000) AS n", [ownerB]);
    const current = await workspace(b);
    const sample = Object.assign(seedWorkspace(true), { provenance: 'owned' as const });
    const date = getLocalDate(sample.truck.timeZone);
    const forecast = generateForecast(sample, sample.locations[0]!.id, date);
    sample.logs.forEach((log) => { log.forecastId = ''; });
    sample.plans = [{ id: 'cap-plan', date, locationId: forecast.locationId, forecast, status: 'planned' }];
    validateWorkspace(sample);
    const response = await request('/api/workspace', 'PUT', { workspace: sample, revision: current.revision }, b);
    expect(response.status, await response.clone().text()).toBe(413);
    expect((await response.json()).code).toBe('SNAPSHOT_LIMIT');
    expect((await workspace(b)).revision).toBe(current.revision);
  });
  it('deletes only the signed-in account with cascades and invalidates sessions', async () => {
    for (const path of ['/api/auth/delete-user', '/api/auth/%64elete-user', '/api/auth/delete-user%2F', '/api/auth//delete-user', '/api/auth/request-password-reset']) expect((await request(path, 'POST', {}, b)).status).toBe(404);
    expect((await request('/api/account', 'DELETE', { confirmation: 'DELETE' }, b)).status).toBe(400);
    expect((await request('/api/account', 'DELETE', { confirmation: 'DELETE', password: 'Incorrect-delete-password!' }, b)).status).toBe(400);
    const oldCookie = b;
    const state = await workspace(b);
    expect((await request('/api/workspace', 'PUT', state, b)).status).toBe(200);
    const deleted = await request('/api/account', 'DELETE', { confirmation: 'DELETE', password }, b);
    expect(deleted.status, await deleted.clone().text()).toBe(200);
    expect((await request('/api/workspace', 'GET', undefined, oldCookie)).status).toBe(401);
    for (const table of ['curbside_workspace', 'curbside_forecast_snapshot', 'curbside_request_limit', 'curbside_ai_request', 'curbside_ai_owner_daily']) {
      const result = await getPool().query('SELECT count(*) AS count FROM ' + table + ' WHERE owner_id = $1', [ownerB]);
      expect(Number(result.rows[0].count)).toBe(0);
    }
    expect(Number((await getPool().query('SELECT count(*) AS count FROM "user" WHERE id = $1', [ownerA])).rows[0].count)).toBe(1);
  });
  it('uses durable auth rate limits rather than instance-local memory', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) statuses.push((await request('/api/auth/sign-in/email', 'POST', { email: emailA, password: 'Wrong-password-44!' })).status);
    expect(statuses).toContain(429);
    const result = await getPool().query('SELECT count(*) AS count FROM "rateLimit"');
    expect(Number(result.rows[0].count)).toBeGreaterThan(0);
  });
});
