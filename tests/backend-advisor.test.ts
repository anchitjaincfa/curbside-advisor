import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getVercelOidcToken } from '@vercel/oidc';
vi.mock('@vercel/oidc', () => ({ getVercelOidcToken: vi.fn() }));
import { generateForecast, getLocalDate } from '../shared/engine.js';
import { sampleWeather, seedWorkspace } from '../shared/seed.js';
import { createAdvisorDraft, getAdvisorHealth, validAdvisorText, safeAdvisorFacts, AdvisorForecastMissing, ADVISOR_MODEL, clearAdvisorHealthCacheForTests } from '../server/advisor.js';
import { advisorServiceStatus, AdvisorRequestReuse } from '../server/advisor-repository.js';
import { exportAccount, getWorkspace, saveWorkspace } from '../server/repository.js';
import { migrate } from '../server/migrate.js';
import { closePool, getPool } from '../server/db.js';

const example = 'Use the saved market location and keep prep flexible. Review the calculated plan for quantities and check conditions before departure.';
const env = { VERCEL_ENV: 'production', AI_DRAFT_ENABLED: 'true', VERCEL_OIDC_TOKEN: 'mock-oidc-token-not-real' };
const testNow = new Date('2099-12-31T12:00:00Z');
function response(text = example) { return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: text } }] }), { headers: { 'Content-Type': 'application/json' } }); }
function fixture() {
  const state = Object.assign(seedWorkspace(true), { provenance: 'owned' as const });
  state.logs = [];
  state.plans = [];
  state.events = [];
  state.truck.ownerName = 'PRIVATE_OWNER';
  state.locations[0]!.name = 'PRIVATE_VENUE';
  state.locations[0]!.address = 'PRIVATE_ADDRESS';
  state.locations[0]!.notes = 'PRIVATE_NOTES person@example.test +14155550100';
  state.partnerships = [{ id: 'private-contact', venue: 'PRIVATE_CRM', contact: 'PRIVATE_CONTACT', stage: 'prospect', locationId: state.locations[0]!.id, nextAction: 'PRIVATE_ACTION', nextDate: '', terms: 'PRIVATE_TERMS' }];
  const date = getLocalDate(state.truck.timeZone);
  const weather = sampleWeather(state, date)[state.locations[0]!.id]!;
  const real = generateForecast(state, state.locations[0]!.id, date, { ...weather, source: 'nws' });
  const sample = generateForecast(state, state.locations[0]!.id, date, weather);
  state.plans = [
    { id: 'real-plan', date, locationId: real.locationId, forecast: real, status: 'planned' },
    { id: 'sample-plan', date, locationId: sample.locationId, forecast: sample, status: 'planned' },
  ];
  return { state, real, sample };
}

describe('AI prose guards', () => {
  it('accepts plain qualitative prose and rejects numeric, markup, amount and malformed replies', () => {
    expect(validAdvisorText(example)).toBe(true);
    expect(validAdvisorText('Use the recent weather update and the decent central location while keeping the accent on flexibility.')).toBe(true);
    for (const word of ['hundreds', 'thousands', 'dozens', 'tens', 'halves', 'doubled', 'tripled', 'doubling', 'twelfth', 'twentieth', 'bucks', 'grand', 'noon', 'midnight']) expect(validAdvisorText('Keep ' + word + ' in mind while reviewing the saved plan.')).toBe(false);
    for (const punctuation of ['*', '#', '_', '|', '~', '\\\\', '\u200b', '\u202e']) expect(validAdvisorText(example + punctuation)).toBe(false);
    for (const text of ['Prep 90 servings at the saved location.', 'Prep twenty portions at the saved location.', 'Revenue may be $400 at the saved location.', 'Use half your stock at the saved location.', 'Rain risk is ２０ percent at the saved location.', '<b>Use the saved location today.</b>', 'Use https://evil.example for your plan.', '', { text: example }]) expect(validAdvisorText(text)).toBe(false);
  });
  it('constructs categorical allowlisted facts with no user-authored names or PII', () => {
    const { real } = fixture();
    const facts = JSON.stringify(safeAdvisorFacts(real));
    for (const privateValue of ['PRIVATE_', 'person@example.test', '+14155550100', real.id, real.date]) expect(facts).not.toContain(privateValue);
    expect(safeAdvisorFacts(real)).toMatchObject({ locationType: 'market', covered: true, scenarios: 'uncalibrated_planning_ranges' });
  });
});

const candidate = process.env.DATABASE_URL || '';
const connection = process.env.TEST_DATABASE_URL || (/localhost|127\.0\.0\.1/.test(candidate) ? candidate : '');
describe.skipIf(!connection)('durable AI attempt quotas, isolation and idempotency', () => {
  const owner = 'advisor-a-' + crypto.randomUUID(), other = 'advisor-b-' + crypto.randomUUID();
  const { state, real, sample } = fixture();
  beforeAll(async () => {
    process.env.DATABASE_URL = connection;
    await migrate();
    for (const id of [owner, other]) await getPool().query('INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt") VALUES ($1,$2,$3,false,now(),now())', [id, 'Advisor test owner', id + '@example.test']);
    await saveWorkspace(owner, state, 0);
  }, 60000);
  afterEach(() => { vi.unstubAllEnvs(); });
  beforeEach(async () => {
    vi.mocked(getVercelOidcToken).mockReset();
    await getPool().query('DELETE FROM curbside_ai_request WHERE owner_id = ANY($1::text[])', [[owner, other]]);
    await getPool().query('DELETE FROM curbside_ai_owner_daily WHERE owner_id = ANY($1::text[])', [[owner, other]]);
    await getPool().query('DELETE FROM curbside_ai_global_daily WHERE utc_day = $1', ['2099-12-31']);
    await getPool().query('DELETE FROM curbside_ai_status WHERE id = 1');
    clearAdvisorHealthCacheForTests();
  });
  afterAll(async () => {
    await getPool().query('DELETE FROM "user" WHERE id = ANY($1::text[])', [[owner, other]]);
    await getPool().query('DELETE FROM curbside_ai_global_daily WHERE utc_day = $1', ['2099-12-31']);
    await getPool().query('DELETE FROM curbside_ai_status WHERE id = 1');
    await closePool();
  });

  it('makes zero provider calls with disabled, local, preview, missing-token or sample gates', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response());
    for (const config of [{ ...env, AI_DRAFT_ENABLED: 'false' }, { ...env, VERCEL_ENV: 'preview' }, { ...env, VERCEL_ENV: 'development' }, { ...env, VERCEL_OIDC_TOKEN: '' }]) {
      const result = await createAdvisorDraft(owner, real.id, crypto.randomUUID(), { env: config, fetcher, now: testNow });
      expect(result.source).toBe('standard');
    }
    expect((await createAdvisorDraft(owner, sample.id, crypto.randomUUID(), { env, fetcher, now: testNow })).source).toBe('standard');
    expect(fetcher).not.toHaveBeenCalled();
    expect(Number((await getPool().query('SELECT count(*) AS count FROM curbside_ai_request WHERE owner_id = $1', [owner])).rows[0].count)).toBe(0);
  });
  it('uses fresh official request tokens and fails closed if token resolution fails', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('AI_DRAFT_ENABLED', 'true');
    vi.stubEnv('AI_GATEWAY_API_KEY', '');
    vi.stubEnv('VERCEL_OIDC_TOKEN', 'stale-environment-token');
    vi.mocked(getVercelOidcToken).mockResolvedValueOnce('request-token-a').mockResolvedValueOnce('request-token-b').mockRejectedValueOnce(new Error('Missing request context'));
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => response());
    await createAdvisorDraft(owner, real.id, crypto.randomUUID(), { fetcher, now: testNow });
    await createAdvisorDraft(owner, real.id, crypto.randomUUID(), { fetcher, now: testNow });
    const unavailable = await createAdvisorDraft(owner, real.id, crypto.randomUUID(), { fetcher, now: testNow });
    expect(vi.mocked(getVercelOidcToken)).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer request-token-a' });
    expect(fetcher.mock.calls[1]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer request-token-b' });
    expect(unavailable.source).toBe('standard');
  });
  it('returns missing for another owner before any provider call', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(createAdvisorDraft(other, real.id, crypto.randomUUID(), { env, fetcher, now: testNow })).rejects.toBeInstanceOf(AdvisorForecastMissing);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('sends only allowlisted facts once, preserves the source and records health success', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response());
    const before = await getWorkspace(owner);
    const id = crypto.randomUUID();
    const result = await createAdvisorDraft(owner, real.id, id, { env, fetcher, now: testNow });
    expect(result).toMatchObject({ source: 'ai', status: 'success', model: ADVISOR_MODEL });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, options] = fetcher.mock.calls[0]!;
    expect(url).toBe('https://ai-gateway.vercel.sh/v1/chat/completions');
    expect(options).toMatchObject({ method: 'POST', redirect: 'error' });
    const payload = JSON.parse(String(options!.body));
    expect(payload.model).toBe(ADVISOR_MODEL);
    expect(payload.max_tokens).toBe(400);
    for (const secret of ['PRIVATE_', 'person@example.test', '+14155550100', real.id, owner, env.VERCEL_OIDC_TOKEN]) expect(String(options!.body)).not.toContain(secret);
    expect(await getWorkspace(owner)).toEqual(before);
    expect(await getAdvisorHealth(env)).toMatchObject({ configured: true, available: true });
    expect(await getAdvisorHealth(env)).not.toHaveProperty('lastErrorClass');
    const duplicate = await createAdvisorDraft(owner, real.id, id, { env, fetcher, now: testNow });
    expect(duplicate).toEqual(result);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('does not duplicate a concurrent in-flight request or allow request IDs to switch forecasts', async () => {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => { await wait; return response(); });
    const requestId = crypto.randomUUID();
    const first = createAdvisorDraft(owner, real.id, requestId, { env, fetcher, now: testNow });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    const pending = await createAdvisorDraft(owner, real.id, requestId, { env, fetcher, now: testNow });
    expect(pending).toMatchObject({ source: 'standard', status: 'unavailable' });
    release();
    await first;
    // The sample gate deliberately returns fallback before quota/idempotency work, so test repository reuse directly using the same eligible forecast ID with a changed string.
    const { claimAdvisorAttempt } = await import('../server/advisor-repository.js');
    await expect(claimAdvisorAttempt(owner, requestId, 'another-saved-id', '2099-12-31', pending)).rejects.toBeInstanceOf(AdvisorRequestReuse);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('atomically limits racing attempts to five per account and counts failed attempts', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('Payment required', { status: 402 }));
    const results = await Promise.all(Array.from({ length: 7 }, () => createAdvisorDraft(owner, real.id, crypto.randomUUID(), { env, fetcher, now: testNow })));
    expect(fetcher).toHaveBeenCalledTimes(5);
    expect(results.filter((result) => result.status === 'quota')).toHaveLength(2);
    expect(Number((await getPool().query('SELECT attempts FROM curbside_ai_owner_daily WHERE owner_id = $1 AND utc_day = $2', [owner, '2099-12-31'])).rows[0].attempts)).toBe(5);
    expect(await getAdvisorHealth(env)).toMatchObject({ available: false });
    expect(await advisorServiceStatus()).toMatchObject({ lastErrorClass: 'credit_unavailable' });
  });
  it('enforces the global cap under concurrent claims', async () => {
    await getPool().query('INSERT INTO curbside_ai_global_daily(utc_day,attempts) VALUES ($1,99)', ['2099-12-31']);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response());
    const results = await Promise.all(Array.from({ length: 3 }, () => createAdvisorDraft(owner, real.id, crypto.randomUUID(), { env, fetcher, now: testNow })));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(results.filter((result) => result.status === 'quota')).toHaveLength(2);
    expect(Number((await getPool().query('SELECT attempts FROM curbside_ai_global_daily WHERE utc_day = $1', ['2099-12-31'])).rows[0].attempts)).toBe(100);
  });
  it('falls back without retries for timeout, malformed responses and invented numbers', async () => {
    const failures = [
      vi.fn<typeof fetch>().mockRejectedValue(new DOMException('Timed out', 'TimeoutError')),
      vi.fn<typeof fetch>().mockResolvedValue(new Response('{not-json')),
      vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: example } }] }))),
      vi.fn<typeof fetch>().mockResolvedValue(response('Prep ninety portions and earn 500 dollars at the saved location.')),
    ];
    for (const fetcher of failures) {
      const result = await createAdvisorDraft(owner, real.id, crypto.randomUUID(), { env, fetcher, now: testNow });
      expect(result.source).toBe('standard');
      expect(['unavailable', 'invalid_output']).toContain(result.status);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    expect(await getAdvisorHealth(env)).toMatchObject({ available: false });
    expect(await advisorServiceStatus()).toMatchObject({ lastErrorClass: 'invalid_output' });
  });
  it('exports current workspace, immutable archive and drafts only for the owner', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response());
    await createAdvisorDraft(owner, real.id, crypto.randomUUID(), { env, fetcher, now: testNow });
    const archive = await exportAccount(owner);
    expect(archive.exportVersion).toBe(1);
    expect(archive.forecastArchive.some((entry) => entry.forecastId === real.id)).toBe(true);
    expect(archive.advisorDrafts).toHaveLength(1);
    const otherArchive = await exportAccount(other);
    expect(otherArchive.forecastArchive).toEqual([]);
    expect(otherArchive.advisorDrafts).toEqual([]);
    const serialized = JSON.stringify(archive);
    for (const forbidden of ['mock-oidc-token-not-real', 'sessionToken', 'password', 'rateLimit']) expect(serialized).not.toContain(forbidden);
  });
  it('cascades private AI records on account deletion while retaining anonymous global usage', async () => {
    await saveWorkspace(other, state, 0);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response());
    await createAdvisorDraft(other, real.id, crypto.randomUUID(), { env, fetcher, now: testNow });
    await getPool().query('DELETE FROM "user" WHERE id = $1', [other]);
    for (const table of ['curbside_ai_request', 'curbside_ai_owner_daily']) {
      const result = await getPool().query('SELECT count(*) AS count FROM ' + table + ' WHERE owner_id = $1', [other]);
      expect(Number(result.rows[0].count)).toBe(0);
    }
    const global = await getPool().query('SELECT attempts FROM curbside_ai_global_daily WHERE utc_day = $1', ['2099-12-31']);
    expect(Number(global.rows[0].attempts)).toBe(1);
  });
});
