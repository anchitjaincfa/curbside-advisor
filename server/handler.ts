import type { IncomingMessage, ServerResponse } from 'node:http';
import { toNodeHandler, fromNodeHeaders } from 'better-auth/node';
import { z, ZodError } from 'zod';
import { validateWorkspace } from '../shared/schema.js';
import { seedWorkspace } from '../shared/seed.js';
import { accountEnabled, sameOrigin } from './config.js';
import { getAuth } from './auth.js';
import { getWorkspace, saveWorkspace, restoreWorkspace, exportAccount, consumeLimit, RevisionConflict, SnapshotConflict, NoPreviousRevision, RequestLimit, SnapshotLimit } from './repository.js';
import { getWeather, validUSCoordinates } from './weather.js';
import { createAdvisorDraft, getAdvisorHealth, AdvisorForecastMissing } from './advisor.js';
import { AdvisorRequestReuse } from './advisor-repository.js';

const MAX_BODY = 2 * 1024 * 1024;
class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
function json(res: ServerResponse, status: number, value: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(value));
}
function securityHeaders(res: ServerResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
}
async function readRaw(req: IncomingMessage, limit = MAX_BODY): Promise<Buffer> {
  if (Number(req.headers['content-length'] || 0) > limit) { req.resume(); throw new HttpError(413, 'Request body is too large.'); }
  // NODEJS_HELPERS=0 keeps the incoming body raw on Vercel, matching the cloud test server.
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += part.length;
      if (size > limit) { req.resume(); throw new HttpError(413, 'Request body is too large.'); }
      parts.push(part);
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Unable to read the request body.');
  }
  return Buffer.concat(parts);
}
async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) throw new HttpError(415, 'Use application/json.');
  const body = await readRaw(req);
  try { return JSON.parse(body.toString('utf8')); }
  catch { throw new HttpError(400, 'Invalid JSON.'); }
}
async function relay(res: ServerResponse, response: Response) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => { if (key.toLowerCase() !== 'set-cookie') res.setHeader(key, value); });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.end(Buffer.from(await response.arrayBuffer()));
}
const revisionSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const mutationSchema = z.object({
  workspace: z.unknown(),
  revision: revisionSchema,
  replace: z.boolean().optional(),
  confirmation: z.string().optional(),
}).strict();
const recoverySchema = z.object({ revision: revisionSchema }).strict();
const resetSchema = z.object({ revision: revisionSchema, confirmation: z.literal('RESET') }).strict();
const advisorSchema = z.object({ forecastId: z.string().min(1).max(200), requestId: z.uuid() }).strict();
const authHttpPaths = new Set(['/sign-up/email', '/sign-in/email', '/sign-out', '/get-session', '/change-password', '/update-user', '/list-sessions', '/revoke-session', '/revoke-sessions', '/revoke-other-sessions', '/ok', '/error']);
const deletionSchema = z.object({ confirmation: z.literal('DELETE'), password: z.string().min(1).max(128) }).strict();

export async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  securityHeaders(res);
  const pathname = new URL(req.url || '/', 'http://internal.invalid').pathname.replace(/\/$/, '') || '/';
  const method = req.method || 'GET';
  try {
    if (pathname === '/api/health' && method === 'GET') {
      const enabled = accountEnabled(req);
      const aiDraft = enabled ? await getAdvisorHealth() : { configured: false, lastSuccessAt: null, available: false };
      json(res, 200, { ok: true, capabilities: { database: enabled, auth: enabled, weather: enabled, sms: false, ai: aiDraft.available }, aiDraft, demoOnly: !enabled });
      return;
    }
    if (!accountEnabled(req)) throw new HttpError(503, 'Cloud accounts are unavailable on this deployment. The local demo remains available.');
    if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(req)) throw new HttpError(403, 'Request origin is not allowed.');
    if (pathname.startsWith('/api/auth/')) {
      if (Number(req.headers['content-length'] || 0) > 16384) throw new HttpError(413, 'Authentication request is too large.');
      const authPath = pathname.slice('/api/auth'.length);
      if (!authHttpPaths.has(authPath)) {
        throw new HttpError(404, 'This account operation is unavailable here. Use account settings for password-confirmed deletion.');
      }
      // Bound every auth body, including chunked requests, without interpreting its JSON.
      // After the stream ends, the official adapter consumes this exact raw string via its req.body fallback.
      if (method !== 'GET' && method !== 'HEAD') {
        (req as IncomingMessage & { body?: unknown }).body = (await readRaw(req, 16384)).toString('utf8');
      }
      if (process.env.VERCEL !== '1') req.headers['x-real-ip'] = req.socket.remoteAddress || '127.0.0.1';
      await toNodeHandler(getAuth())(req, res);
      return;
    }
    const auth = getAuth();
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session?.user?.id) throw new HttpError(401, 'Sign in to access your cloud workspace.');
    const ownerId = session.user.id;
    if (pathname === '/api/workspace' && method === 'GET') {
      json(res, 200, await getWorkspace(ownerId)); return;
    }
    if (pathname === '/api/workspace' && method === 'PUT') {
      await consumeLimit(ownerId, 'workspace-save', 120, 60);
      const body = mutationSchema.parse(await readJson(req));
      if (body.replace && body.confirmation !== 'REPLACE') throw new HttpError(400, 'Download a backup and confirm replacement first.');
      const workspace = validateWorkspace(body.workspace);
      if ('provenance' in workspace && workspace.provenance === 'demo') throw new HttpError(400, 'Sample workspace cannot replace account records.');
      json(res, 200, await saveWorkspace(ownerId, workspace, body.revision)); return;
    }
    if (pathname === '/api/workspace/restore' && method === 'POST') {
      await consumeLimit(ownerId, 'workspace-recovery', 20, 900);
      const body = recoverySchema.parse(await readJson(req));
      json(res, 200, await restoreWorkspace(ownerId, body.revision)); return;
    }
    if (pathname === '/api/workspace/reset' && method === 'POST') {
      await consumeLimit(ownerId, 'workspace-recovery', 20, 900);
      const body = resetSchema.parse(await readJson(req));
      json(res, 200, await saveWorkspace(ownerId, seedWorkspace(false), body.revision)); return;
    }
    if (pathname === '/api/account/export' && method === 'GET') {
      await consumeLimit(ownerId, 'account-export', 10, 900);
      const full = new URL(req.url || '/', 'http://internal.invalid').searchParams.get('full') === 'true';
      res.setHeader('Content-Disposition', full ? 'attachment; filename="curbside-account-archive.json"' : 'attachment; filename="curbside-workspace.json"');
      json(res, 200, full ? await exportAccount(ownerId) : (await getWorkspace(ownerId)).workspace); return;
    }
    if (pathname === '/api/account' && method === 'DELETE') {
      await consumeLimit(ownerId, 'account-delete', 5, 900);
      const body = deletionSchema.parse(await readJson(req));
      const response = await auth.api.deleteUser({
        headers: fromNodeHeaders(req.headers),
        body: { password: body.password },
        asResponse: true,
      });
      await relay(res, response); return;
    }
    if (pathname === '/api/advisor' && method === 'POST') {
      await consumeLimit(ownerId, 'advisor-request', 30, 900);
      const body = advisorSchema.parse(await readJson(req));
      json(res, 200, await createAdvisorDraft(ownerId, body.forecastId, body.requestId)); return;
    }
    if (pathname === '/api/weather' && method === 'GET') {
      await consumeLimit(ownerId, 'weather', 30, 600);
      const query = new URL(req.url || '/', 'http://internal.invalid').searchParams;
      const lat = Number(query.get('lat')), lon = Number(query.get('lon')), locationId = query.get('locationId') || '';
      if (!query.has('lat') || !query.has('lon') || !validUSCoordinates(lat, lon) || !/^[A-Za-z0-9_-]{1,100}$/.test(locationId)) throw new HttpError(400, 'Provide a location ID and valid US coordinates.');
      const workspace = await getWorkspace(ownerId);
      const location = workspace.workspace.locations.find((item) => item.id === locationId);
      if (!location || Math.abs(location.lat - lat) > 0.0001 || Math.abs(location.lon - lon) > 0.0001) throw new HttpError(404, 'Location not found in your workspace.');
      json(res, 200, await getWeather(locationId, lat, lon)); return;
    }
    throw new HttpError(404, 'Endpoint not found.');
  } catch (error) {
    if (res.headersSent) { res.end(); return; }
    if (error instanceof AdvisorForecastMissing) { json(res, 404, { error: error.message }); return; }
    if (error instanceof AdvisorRequestReuse) { json(res, 409, { error: error.message }); return; }
    if (error instanceof RevisionConflict) {
      json(res, 409, { error: error.message, code: 'REVISION_CONFLICT', revision: error.current.revision, workspace: error.current.workspace }); return;
    }
    if (error instanceof SnapshotLimit) { json(res, 413, { error: error.message, code: 'SNAPSHOT_LIMIT' }); return; }
    if (error instanceof SnapshotConflict) { json(res, 409, { error: error.message, code: 'SNAPSHOT_IMMUTABLE' }); return; }
    if (error instanceof NoPreviousRevision) { json(res, 404, { error: error.message }); return; }
    if (error instanceof RequestLimit) { res.setHeader('Retry-After', String(error.retryAfterSeconds)); json(res, 429, { error: error.message }); return; }
    if (error instanceof ZodError) { json(res, 400, { error: 'Invalid workspace data.', issues: error.issues.slice(0, 20).map((issue) => ({ path: issue.path.join('.'), message: 'Check this field.' })) }); return; }
    if (error instanceof HttpError) { json(res, error.status, { error: error.message }); return; }
    // Library API errors expose a safe status/body; never leak SQL, connection strings or stacks.
    if (error && typeof error === 'object' && 'statusCode' in error) {
      const statusCode = Number((error as { statusCode: unknown }).statusCode);
      if (statusCode >= 400 && statusCode < 500) { json(res, statusCode, { error: 'Account operation failed. Check your current password and sign in again.' }); return; }
    }
    if (pathname === '/api/advisor') {
      console.error('advisor_request_failed');
      json(res, 503, { error: 'The AI draft service is temporarily unavailable. Your calculated plan has not changed; no automatic retry was made.' }); return;
    }
    console.error('api_request_failed');
    json(res, 503, { error: 'The cloud service is temporarily unavailable. Your pending changes have not been saved.' });
  }
}
